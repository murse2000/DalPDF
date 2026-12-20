import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
    checksumFiles,
    expectedReleaseAssets,
    parseSha256Sums,
    parseSignature,
    signatureMatchesKey,
    validateChecksums,
    validateLatestManifest,
    validateRelease,
    verifyMinisign,
    verifyMinisignFile,
} from '../scripts/verify-release.mjs';

function makeMinisignFixture(data, alg = 'ED') {
    const {publicKey, privateKey} = crypto.generateKeyPairSync('ed25519');
    const rawPublic = publicKey.export({format: 'der', type: 'spki'}).subarray(-32);
    const keyId = Buffer.from('0011223344556677', 'hex');
    const publicText = [
        'untrusted comment: minisign public key: 7766554433221100',
        Buffer.concat([Buffer.from('ED'), keyId, rawPublic]).toString('base64'),
        '',
    ].join('\n');
    const message = alg === 'ED' ? crypto.createHash('blake2b512').update(data).digest() : data;
    const signature = crypto.sign(null, message, privateKey);
    const trusted = `timestamp:1797748150\tfile:fixture`;
    const global = crypto.sign(null, Buffer.concat([signature, Buffer.from(trusted, 'utf8')]), privateKey);
    const signatureText = [
        'untrusted comment: signature from tauri secret key',
        Buffer.concat([Buffer.from(alg), keyId, signature]).toString('base64'),
        `trusted comment: ${trusted}`,
        global.toString('base64'),
        '',
    ].join('\n');
    return {
        publicKeyBase64: Buffer.from(publicText, 'utf8').toString('base64'),
        signatureBase64: Buffer.from(signatureText, 'utf8').toString('base64'),
    };
}

test('minisign 공개키 서명을 검증하고 변조된 내용은 거부한다', async () => {
    for (const alg of ['ED', 'Ed']) {
        const data = Buffer.from(`검증용 PDF 본문 ${alg}`);
        const {publicKeyBase64, signatureBase64} = makeMinisignFixture(data, alg);
        assert.equal(parseSignature(signatureBase64).alg, alg);
        assert.equal(signatureMatchesKey(signatureBase64, publicKeyBase64), true);
        assert.equal(verifyMinisign(data, signatureBase64, publicKeyBase64), true);
        assert.equal(verifyMinisign(Buffer.from(`${data}tampered`), signatureBase64, publicKeyBase64), false);
        const file = path.join(os.tmpdir(), `dalpdf-verify-${process.pid}-${alg}.bin`);
        fs.writeFileSync(file, data);
        try {
            assert.equal(await verifyMinisignFile(file, signatureBase64, publicKeyBase64), true);
            fs.writeFileSync(file, Buffer.concat([Buffer.from('x'), data.subarray(1)]));
            assert.equal(await verifyMinisignFile(file, signatureBase64, publicKeyBase64), false);
        } finally {
            fs.rmSync(file, {force: true});
        }
    }
});

test('서명 형식 오류와 다른 공개키를 거부한다', () => {
    const data = Buffer.from('fixture');
    const first = makeMinisignFixture(data);
    const second = makeMinisignFixture(data);
    assert.equal(verifyMinisign(data, first.signatureBase64, second.publicKeyBase64), false);
    assert.throws(() => parseSignature('not-a-signature'), /형식|길이|trusted comment/);
    assert.throws(() => signatureMatchesKey(first.signatureBase64, 'AAAA'), /형식|길이|알고리즘/);
});

test('SHA256SUMS를 해석하고 중복·형식 오류를 거부한다', () => {
    const name = 'DalPDF-0.1.6-x64-setup.exe';
    const hash = 'a'.repeat(64);
    const parsed = parseSha256Sums(`${hash}  ${name}\n`);
    assert.equal(parsed.get(name), hash);
    assert.throws(() => parseSha256Sums(`${hash}  ${name}\n${hash}  ${name}\n`), /중복/);
    assert.throws(() => parseSha256Sums(`not-a-hash  ${name}\n`), /형식/);
});

test('릴리즈 메타데이터에서 초안·사전 공개·자산 누락·digest 누락을 검출한다', () => {
    const version = '0.1.6';
    const notes = '# 릴리즈 노트\n';
    const digest = `sha256:${'b'.repeat(64)}`;
    const release = {
        tag_name: `v${version}`,
        draft: false,
        prerelease: false,
        body: notes,
        assets: expectedReleaseAssets(version).map(name => ({name, size: 10, state: 'uploaded', digest})),
    };
    assert.deepEqual(validateRelease({release, version, notes}), []);
    assert.ok(validateRelease({release: {...release, draft: true}, version, notes}).some(message => message.includes('초안')));
    assert.ok(validateRelease({release: {...release, prerelease: true}, version, notes}).some(message => message.includes('사전 공개')));
    assert.ok(validateRelease({release: {...release, body: '다른 노트'}, version, notes}).some(message => message.includes('노트')));
    assert.ok(validateRelease({release: {...release, assets: release.assets.slice(1)}, version, notes}).some(message => message.includes('누락')));
    assert.ok(validateRelease({release: {...release, assets: release.assets.map(asset => ({...asset, digest: undefined}))}, version, notes}).some(message => message.includes('digest')));
    assert.ok(validateRelease({release: {...release, assets: [...release.assets, {name: 'extra.bin', size: 1, state: 'uploaded', digest}]}, version, notes}).some(message => message.includes('예상하지 않은')));
});

test('latest.json의 버전·노트·모델·플랫폼 URL·서명을 검증한다', () => {
    const version = '0.1.6';
    const notes = '# v0.1.6\n- 변경 사항\n';
    const modelSha = 'c'.repeat(64);
    const fixture = makeMinisignFixture(Buffer.from('fixture'));
    const base = `https://github.com/murse2000/DalPDF/releases/download/v${version}`;
    const manifest = {
        version,
        notes,
        pub_date: new Date().toISOString(),
        platforms: {
            'darwin-aarch64': {url: `${base}/DalPDF-${version}-arm64.app.tar.gz`, signature: fixture.signatureBase64},
            'windows-x86_64': {url: `${base}/DalPDF-${version}-x64-setup.exe`, signature: fixture.signatureBase64},
        },
        lightweight: {
            model_sha256: modelSha,
            platforms: {
                'darwin-aarch64': {url: `${base}/DalPDF-${version}-arm64-light.app.tar.gz`, signature: fixture.signatureBase64},
                'windows-x86_64': {url: `${base}/DalPDF-${version}-x64-light-setup.exe`, signature: fixture.signatureBase64},
            },
        },
    };
    const input = {version, notes, modelSha, publicKeyBase64: fixture.publicKeyBase64};
    assert.deepEqual(validateLatestManifest({manifest, ...input}), []);
    assert.ok(validateLatestManifest({manifest: {...manifest, version: '9.9.9'}, ...input}).some(message => message.includes('버전')));
    assert.ok(validateLatestManifest({manifest: {...manifest, notes: '다른 노트'}, ...input}).some(message => message.includes('노트')));
    assert.ok(validateLatestManifest({manifest: {...manifest, lightweight: {...manifest.lightweight, model_sha256: '0'.repeat(64)}}, ...input}).some(message => message.includes('모델')));
    assert.ok(validateLatestManifest({manifest: {...manifest, platforms: {'darwin-aarch64': {...manifest.platforms['darwin-aarch64'], url: 'https://example.com/a'}, 'windows-x86_64': manifest.platforms['windows-x86_64']}}, ...input}).some(message => message.includes('URL')));
    assert.ok(validateLatestManifest({manifest: {...manifest, platforms: {'darwin-aarch64': {...manifest.platforms['darwin-aarch64'], signature: 'AA=='}, 'windows-x86_64': manifest.platforms['windows-x86_64']}}, ...input}).some(message => message.includes('darwin')));
});

test('SHA256SUMS 10개 항목과 GitHub 자산 digest를 대조한다', () => {
    const version = '0.1.6';
    const digests = new Map(checksumFiles(version).map((name, index) => [name, (index + 1).toString(16).padStart(64, '0')]));
    const sumsText = [...digests].map(([name, hash]) => `${hash}  ${name}`).join('\n') + '\n';
    assert.deepEqual(validateChecksums({sumsText, version, digests}), []);
    const tampered = sumsText.replace(/([0-9a-f]{64})  (DalPDF-0\.1\.6-x64-setup\.exe)/, (_, _hash, name) => `${'f'.repeat(64)}  ${name}`);
    assert.ok(validateChecksums({sumsText: tampered, version, digests}).some(message => message.includes('불일치')));
    assert.ok(validateChecksums({sumsText: sumsText.split('\n').slice(1).join('\n'), version, digests}).some(message => message.includes('누락')));
});
