import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const lock = JSON.parse(fs.readFileSync('src-tauri/translation.lock.json', 'utf8'));

test('번역 엔진 버전과 자산 해시는 한 곳에서 관리하고 문서와 일치한다', () => {
    const release = lock.release;
    assert.match(release, /^b\d+$/);
    for (const [platform, spec] of Object.entries(lock.platforms)) {
        assert.ok(spec.asset.includes(`-${release}-`), `${platform} 자산 이름에 릴리즈가 없습니다.`);
        assert.match(spec.sha256, /^[0-9a-f]{64}$/);
    }
    assert.ok(lock.license.url.includes(`/llama.cpp/${release}/LICENSE`));
    assert.match(lock.license.sha256, /^[0-9a-f]{64}$/);
    const notices = fs.readFileSync('licenses/TRANSLATION-NOTICES.txt', 'utf8');
    assert.ok(notices.includes(`llama.cpp ${release}`));
    assert.ok(notices.includes(`releases/tag/${release}`));
    assert.ok(fs.readFileSync('README.md', 'utf8').includes(`llama.cpp ${release}`));
    const packaging = JSON.parse(fs.readFileSync('tests/windows-gpu-packaging.json', 'utf8'));
    assert.equal(packaging.release, release);
    assert.equal(packaging.archive_sha256, lock.platforms['windows-vulkan'].sha256);
});

test('빌드 스크립트와 macOS 경로는 lock 파일에서 엔진 버전을 읽는다', () => {
    const script = fs.readFileSync('scripts/fetch-translation.py', 'utf8');
    assert.ok(script.includes('translation.lock.json'));
    assert.ok(!script.includes(lock.release), 'fetch-translation.py에 엔진 릴리즈가 하드코딩되어 있습니다.');
    const acceleration = fs.readFileSync('src-tauri/src/acceleration.rs', 'utf8');
    assert.ok(acceleration.includes('../translation.lock.json'));
    assert.ok(!acceleration.includes(lock.release), 'acceleration.rs에 엔진 릴리즈가 하드코딩되어 있습니다.');
});
