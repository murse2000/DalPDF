"""빌드용 번역 엔진·모델을 내려받아 고정 리비전과 SHA256으로 검증합니다. 없는 파일은 내려받지 않습니다."""
import hashlib
import json
import pathlib
import subprocess
import sys
import tarfile
import tempfile
import zipfile

sys.stdout.reconfigure(encoding='utf-8')

root = pathlib.Path(__file__).resolve().parents[1] / 'src-tauri' / 'translation'
lock = json.loads((root.parent / 'translation.lock.json').read_text(encoding='utf-8'))
release = lock['release']
platform = sys.argv[1] if len(sys.argv) > 1 else ('windows' if sys.platform == 'win32' else 'mac')
# 검증된 미러 자산을 먼저 시도하고, 없으면 업스트림 llama.cpp 릴리즈로 폴백합니다.
mirror = f'https://github.com/murse2000/DalPDF/releases/download/engine-{release}'
upstream = f'https://github.com/ggml-org/llama.cpp/releases/download/{release}'


def digest(path):
    with path.open('rb') as file:
        return hashlib.file_digest(file, 'sha256').hexdigest()


def download(urls, path, sha=None):
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists() and (sha is None or digest(path) == sha):
        return
    temporary = path.with_suffix(path.suffix + '.part')
    for url in urls:
        try:
            temporary.unlink(missing_ok=True)
            subprocess.run(['curl', '-fL', '--retry', '3', '-o', str(temporary), url], check=True)
            if sha and digest(temporary) != sha:
                print(f'SHA256 mismatch, trying next source: {url}', file=sys.stderr)
                continue
            temporary.replace(path)
            return
        except subprocess.CalledProcessError:
            print(f'Download failed, trying next source: {url}', file=sys.stderr)
    temporary.unlink(missing_ok=True)
    raise RuntimeError(f'Could not download {path.name} with the verified SHA256.')


platforms = lock['platforms']
if platform not in platforms:
    raise RuntimeError(f'Unsupported translation platform: {platform}')
spec = platforms[platform]
asset = spec['asset']
with tempfile.TemporaryDirectory(prefix='dalpdf-translation-') as folder:
    archive = pathlib.Path(folder) / asset
    download([f'{mirror}/{asset}', f'{upstream}/{asset}'], archive, spec['sha256'])
    destination = root / platform
    destination.mkdir(parents=True, exist_ok=True)
    if asset.endswith('.zip'):
        with zipfile.ZipFile(archive) as file:
            file.extractall(destination)
    else:
        with tarfile.open(archive) as file:
            file.extractall(destination, filter='data')
if platform.startswith('windows'):
    license_spec = lock['license']
    download([f'{mirror}/LICENSE', license_spec['url']], destination / 'LICENSE', license_spec['sha256'])

download(
    ['https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/a06e946bb6b655725eafa393f4a9745d460374c9/Qwen3-4B-Instruct-2507-Q3_K_S.gguf'],
    root / 'model/model.gguf',
    (root.parent / 'model.sha256').read_text(encoding='utf-8').strip(),
)
download(['https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507/resolve/main/LICENSE'], root / 'model/LICENSE')
print('Built-in translation engine and model verified:', platform)
if platform == 'windows':
    subprocess.run([sys.executable, __file__, 'windows-vulkan'], check=True)
