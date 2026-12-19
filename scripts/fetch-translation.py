"""빌드 시 번역 엔진과 모델을 내려받아 해시를 검증합니다. 앱에서는 다운로드하지 않습니다."""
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
platform = sys.argv[1] if len(sys.argv) > 1 else ('windows' if sys.platform == 'win32' else 'mac')
assets = {
    'mac': ('llama-b10813-bin-macos-arm64.tar.gz', '4fb93490ec4adddcf7474a192e22e84a649c7a6ee543fa64c21380272cc47de5'),
    'windows': ('llama-b10813-bin-win-cpu-x64.zip', '523fc42384dca95b29a610edfd830d77f509d735abe75ad7678551ce4824cd33'),
    'windows-vulkan': ('llama-b10813-bin-win-vulkan-x64.zip', 'c0fc5ade21e745d61182c4b6e7cc64ce94d417bb5588a6325de5831b7307f429')
}
def digest(path):
    with path.open('rb') as file:
        return hashlib.file_digest(file, 'sha256').hexdigest()
def download(url, path, sha=None):
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists() and (sha is None or digest(path) == sha):
        return
    temporary = path.with_suffix(path.suffix + '.part')
    subprocess.run(['curl', '-fL', '--retry', '3', '-o', str(temporary), url], check=True)
    if sha and digest(temporary) != sha:
        temporary.unlink()
        raise RuntimeError('다운로드 파일의 SHA256이 일치하지 않습니다.')
    temporary.replace(path)
name, sha = assets[platform]
with tempfile.TemporaryDirectory(prefix='dalpdf-translation-') as folder:
    archive = pathlib.Path(folder) / name
    download('https://github.com/ggml-org/llama.cpp/releases/download/b10813/' + name, archive, sha)
    destination = root / platform
    destination.mkdir(parents=True, exist_ok=True)
    if name.endswith('.zip'):
        with zipfile.ZipFile(archive) as file:
            file.extractall(destination)
    else:
        with tarfile.open(archive) as file:
            file.extractall(destination, filter='data')
if platform.startswith('windows'):
    download('https://raw.githubusercontent.com/ggml-org/llama.cpp/b10813/LICENSE', destination / 'LICENSE', '94f29bbed6a22c35b992c5c6ebf0e7c92f13b836b90f36f461c9cf2f0f1d010d')
download('https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/a06e946bb6b655725eafa393f4a9745d460374c9/Qwen3-4B-Instruct-2507-Q3_K_S.gguf', root / 'model/model.gguf', (root.parent / 'model.sha256').read_text().strip())
download('https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507/resolve/main/LICENSE', root / 'model/LICENSE')
print('내장 번역 엔진과 모델 검증 완료:', platform)
if platform == 'windows':
    subprocess.run([sys.executable, __file__, 'windows-vulkan'], check=True)
