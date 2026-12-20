// 공개 릴리즈의 메타데이터·체크섬·업데이트 피드·minisign 서명을 검증합니다.
// 사용: node scripts/verify-release.mjs [--version x.y.z] [--artifacts <dir>] [--download-light]
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {fileURLToPath} from 'node:url';

const DEFAULT_REPO = 'murse2000/DalPDF';
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const root = fileURLToPath(new URL('..', import.meta.url));

export function checksumFiles(version) {
    return [
        `DalPDF-${version}-arm64.dmg`,
        `DalPDF-${version}-arm64.app.tar.gz`,
        `DalPDF-${version}-arm64.app.tar.gz.sig`,
        `DalPDF-${version}-x64-setup.exe`,
        `DalPDF-${version}-x64-setup.exe.sig`,
        `DalPDF-${version}-arm64-light.app.tar.gz`,
        `DalPDF-${version}-arm64-light.app.tar.gz.sig`,
        `DalPDF-${version}-x64-light-setup.exe`,
        `DalPDF-${version}-x64-light-setup.exe.sig`,
        'latest.json',
    ];
}

export function expectedReleaseAssets(version) {
    return [...checksumFiles(version), 'SHA256SUMS.txt'];
}

export function releasePackages(version) {
    return [
        {platform: 'darwin-aarch64', name: `DalPDF-${version}-arm64.app.tar.gz`, light: false},
        {platform: 'windows-x86_64', name: `DalPDF-${version}-x64-setup.exe`, light: false},
        {platform: 'darwin-aarch64', name: `DalPDF-${version}-arm64-light.app.tar.gz`, light: true},
        {platform: 'windows-x86_64', name: `DalPDF-${version}-x64-light-setup.exe`, light: true},
    ];
}

function normalizeText(value) {
    return String(value ?? '').replace(/\r\n/g, '\n').trim();
}

function minisignLines(base64, label) {
    let text;
    try {
        text = Buffer.from(String(base64).trim(), 'base64').toString('utf8');
    } catch {
        throw new Error(`${label}: base64를 해석하지 못했습니다.`);
    }
    const lines = text.replace(/\r\n/g, '\n').trim().split('\n');
    return lines;
}

export function parsePublicKey(publicKeyBase64) {
    const lines = minisignLines(publicKeyBase64, '공개키');
    if (lines.length < 2) throw new Error('minisign 공개키 형식이 아닙니다.');
    const bin = Buffer.from(lines[1].trim(), 'base64');
    if (bin.length !== 42) throw new Error('minisign 공개키 길이가 올바르지 않습니다.');
    const alg = bin.subarray(0, 2).toString('latin1');
    if (alg !== 'Ed' && alg !== 'ED') throw new Error(`지원하지 않는 minisign 공개키 알고리즘: ${alg}`);
    return {alg, keyId: bin.subarray(2, 10), key: bin.subarray(10, 42)};
}

export function parseSignature(signatureBase64) {
    const lines = minisignLines(signatureBase64, '서명');
    if (lines.length < 4) throw new Error('minisign 서명 형식이 아닙니다.');
    const bin1 = Buffer.from(lines[1].trim(), 'base64');
    if (bin1.length !== 74) throw new Error('minisign 서명 길이가 올바르지 않습니다.');
    if (!lines[2].startsWith('trusted comment: ')) throw new Error('minisign trusted comment가 없습니다.');
    const global = Buffer.from(lines[3].trim(), 'base64');
    if (global.length !== 64) throw new Error('minisign 전역 서명 길이가 올바르지 않습니다.');
    const alg = bin1.subarray(0, 2).toString('latin1');
    if (alg !== 'Ed' && alg !== 'ED') throw new Error(`지원하지 않는 minisign 서명 알고리즘: ${alg}`);
    return {
        alg,
        keyId: bin1.subarray(2, 10),
        signature: bin1.subarray(10, 74),
        trusted: lines[2].slice('trusted comment: '.length),
        global,
    };
}

function verifyEd25519(message, key, signature) {
    const publicKey = crypto.createPublicKey({
        key: Buffer.concat([ED25519_SPKI_PREFIX, key]),
        format: 'der',
        type: 'spki',
    });
    return crypto.verify(null, message, publicKey, signature);
}

function verifyParsedSignature(messageForData, signature, publicKey) {
    if (!signature.keyId.equals(publicKey.keyId)) return false;
    if (!verifyEd25519(messageForData, publicKey.key, signature.signature)) return false;
    const globalMessage = Buffer.concat([signature.signature, Buffer.from(signature.trusted, 'utf8')]);
    return verifyEd25519(globalMessage, publicKey.key, signature.global);
}

export function signatureMatchesKey(signatureBase64, publicKeyBase64) {
    const publicKey = parsePublicKey(publicKeyBase64);
    const signature = parseSignature(signatureBase64);
    if (!signature.keyId.equals(publicKey.keyId)) throw new Error('서명 키 ID가 공개키와 다릅니다.');
    return true;
}

export function verifyMinisign(data, signatureBase64, publicKeyBase64) {
    const publicKey = parsePublicKey(publicKeyBase64);
    const signature = parseSignature(signatureBase64);
    if (!signature.keyId.equals(publicKey.keyId)) return false;
    const message = signature.alg === 'ED' ? crypto.createHash('blake2b512').update(data).digest() : data;
    return verifyParsedSignature(message, signature, publicKey);
}

export async function verifyMinisignFile(file, signatureBase64, publicKeyBase64) {
    const publicKey = parsePublicKey(publicKeyBase64);
    const signature = parseSignature(signatureBase64);
    if (!signature.keyId.equals(publicKey.keyId)) throw new Error('서명 키 ID가 공개키와 다릅니다.');
    let message;
    if (signature.alg === 'ED') {
        message = await new Promise((resolve, reject) => {
            const hash = crypto.createHash('blake2b512');
            const stream = fs.createReadStream(file);
            stream.on('data', chunk => hash.update(chunk));
            stream.on('error', reject);
            stream.on('end', () => resolve(hash.digest()));
        });
    } else {
        message = fs.readFileSync(file);
    }
    return verifyParsedSignature(message, signature, publicKey);
}

export function sha256Hex(data) {
    return crypto.createHash('sha256').update(data).digest('hex');
}

export function sha256File(file) {
    return new Promise((resolve, reject) => {
        const hash = crypto.createHash('sha256');
        const stream = fs.createReadStream(file);
        stream.on('data', chunk => hash.update(chunk));
        stream.on('error', reject);
        stream.on('end', () => resolve(hash.digest('hex')));
    });
}

export function parseSha256Sums(text) {
    const entries = new Map();
    for (const [index, raw] of String(text).replace(/\r\n/g, '\n').split('\n').entries()) {
        const line = raw.trim();
        if (!line) continue;
        const match = line.match(/^([0-9a-f]{64})  (.+)$/);
        if (!match) throw new Error(`SHA256SUMS ${index + 1}행 형식이 올바르지 않습니다.`);
        if (entries.has(match[2])) throw new Error(`SHA256SUMS에 중복 항목이 있습니다: ${match[2]}`);
        entries.set(match[2], match[1]);
    }
    return entries;
}

export function validateRelease({release, version, notes}) {
    const issues = [];
    if (release.tag_name !== `v${version}`) issues.push(`태그가 v${version}이 아닙니다: ${release.tag_name}`);
    if (release.draft) issues.push('릴리즈가 아직 초안입니다.');
    if (release.prerelease) issues.push('릴리즈가 사전 공개로 표시되어 있습니다.');
    if (normalizeText(release.body) !== normalizeText(notes)) issues.push('릴리즈 노트가 저장소 파일과 다릅니다.');
    const expected = new Set(expectedReleaseAssets(version));
    const assets = new Map((release.assets ?? []).map(asset => [asset.name, asset]));
    for (const name of expected) {
        const asset = assets.get(name);
        if (!asset) {
            issues.push(`자산 누락: ${name}`);
            continue;
        }
        if (!(asset.size > 0)) issues.push(`빈 자산: ${name}`);
        if (asset.state && asset.state !== 'uploaded') issues.push(`업로드 미완료: ${name} (${asset.state})`);
        if (!/^sha256:[0-9a-f]{64}$/.test(asset.digest ?? '')) issues.push(`자산 SHA256 digest 없음: ${name}`);
    }
    for (const name of assets.keys()) if (!expected.has(name)) issues.push(`예상하지 않은 자산: ${name}`);
    return issues;
}

export function assetDigests(release) {
    const digests = new Map();
    for (const asset of release.assets ?? []) {
        if (typeof asset.digest === 'string' && asset.digest.startsWith('sha256:')) {
            digests.set(asset.name, asset.digest.slice('sha256:'.length).toLowerCase());
        }
    }
    return digests;
}

export function validateLatestManifest({manifest, version, notes, modelSha, publicKeyBase64, repo = DEFAULT_REPO}) {
    const issues = [];
    if (manifest.version !== version) issues.push(`latest.json 버전이 ${version}이 아닙니다: ${manifest.version}`);
    if (normalizeText(manifest.notes) !== normalizeText(notes)) issues.push('latest.json 노트가 저장소 릴리즈 노트와 다릅니다.');
    if (manifest.lightweight?.model_sha256 !== modelSha) issues.push('latest.json 모델 SHA256이 model.sha256과 다릅니다.');
    const base = `https://github.com/${repo}/releases/download/v${version}`;
    const expectedEntries = [
        ['platforms', 'darwin-aarch64', `${base}/DalPDF-${version}-arm64.app.tar.gz`],
        ['platforms', 'windows-x86_64', `${base}/DalPDF-${version}-x64-setup.exe`],
        ['lightweight', 'darwin-aarch64', `${base}/DalPDF-${version}-arm64-light.app.tar.gz`],
        ['lightweight', 'windows-x86_64', `${base}/DalPDF-${version}-x64-light-setup.exe`],
    ];
    for (const [group, platform, expectedUrl] of expectedEntries) {
        const entry = group === 'lightweight' ? manifest.lightweight?.platforms?.[platform] : manifest.platforms?.[platform];
        const prefix = group === 'lightweight' ? `경량 ${platform}` : platform;
        if (!entry?.url || !entry?.signature) {
            issues.push(`${prefix}: URL 또는 서명이 없습니다.`);
            continue;
        }
        if (entry.url !== expectedUrl) issues.push(`${prefix}: URL이 올바르지 않습니다: ${entry.url}`);
        try {
            signatureMatchesKey(entry.signature, publicKeyBase64);
        } catch (error) {
            issues.push(`${prefix}: ${error.message}`);
        }
    }
    return issues;
}

export function validateChecksums({sumsText, version, digests}) {
    const issues = [];
    let sums;
    try {
        sums = parseSha256Sums(sumsText);
    } catch (error) {
        return [error.message];
    }
    const expected = checksumFiles(version);
    for (const name of expected) {
        const recorded = sums.get(name);
        if (!recorded) {
            issues.push(`SHA256SUMS 누락: ${name}`);
            continue;
        }
        if (digests && digests.get(name) !== recorded) {
            issues.push(`SHA256SUMS와 GitHub 자산 digest 불일치: ${name}`);
        }
    }
    for (const name of sums.keys()) if (!expected.includes(name)) issues.push(`SHA256SUMS에 예상하지 않은 항목: ${name}`);
    return issues;
}

function parseArgs(argv) {
    const options = {downloadLight: false, downloadAll: false};
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--download-light') options.downloadLight = true;
        else if (arg === '--download-all') options.downloadAll = true;
        else if (arg === '--version' || arg === '--artifacts' || arg === '--repo') {
            const value = argv[++i];
            if (!value) throw new Error(`${arg} 값이 필요합니다.`);
            if (arg === '--version') options.version = value;
            if (arg === '--artifacts') options.artifacts = path.resolve(value);
            if (arg === '--repo') options.repo = value;
        } else if (arg === '--help' || arg === '-h') {
            options.help = true;
        } else {
            throw new Error(`알 수 없는 옵션: ${arg}`);
        }
    }
    return options;
}

function usage() {
    return [
        '사용: node scripts/verify-release.mjs [옵션]',
        '  --version <x.y.z>      검증할 버전 (기본: src-tauri/tauri.conf.json)',
        '  --repo <owner/name>    GitHub 저장소 (기본: murse2000/DalPDF)',
        '  --artifacts <dir>      릴리즈 작업의 로컬 산출물 디렉터리 (모든 자산과 서명 본문 검증)',
        '  --download-light       경량 패키지 2개를 내려받아 서명 검증',
        '  --download-all         전체·경량 패키지 4개를 내려받아 서명 검증',
        '인증: GITHUB_TOKEN 또는 GH_TOKEN 환경변수 (없으면 비인증 GitHub API)',
    ].join('\n');
}

async function fetchWithRetry(url, {as = 'text', token = null, timeout = 30000} = {}) {
    let lastError;
    for (let attempt = 0; attempt < 3; attempt++) {
        try {
            const headers = {'User-Agent': 'dalpdf-release-verify'};
            if (token) headers.Authorization = `Bearer ${token}`;
            const response = await fetch(url, {headers, redirect: 'follow', signal: AbortSignal.timeout(timeout)});
            if (!response.ok) {
                const detail = (await response.text().catch(() => '')).slice(0, 200);
                throw new Error(`HTTP ${response.status}: ${url} ${detail}`);
            }
            return as === 'json' ? await response.json() : await response.text();
        } catch (error) {
            lastError = error;
            if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 1500 * (attempt + 1)));
        }
    }
    throw lastError;
}

async function download(url, file) {
    const response = await fetch(url, {
        headers: {'User-Agent': 'dalpdf-release-verify'},
        redirect: 'follow',
        signal: AbortSignal.timeout(30 * 60 * 1000),
    });
    if (!response.ok || !response.body) throw new Error(`다운로드 실패 HTTP ${response.status}: ${url}`);
    const temporary = `${file}.part`;
    await pipeline(Readable.fromWeb(response.body), fs.createWriteStream(temporary));
    fs.renameSync(temporary, file);
}

async function main() {
    const options = parseArgs(process.argv.slice(2));
    if (options.help) {
        console.log(usage());
        return;
    }
    const version = options.version ?? JSON.parse(fs.readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8')).version;
    const repo = options.repo ?? DEFAULT_REPO;
    const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || null;
    const notes = fs.readFileSync(path.join(root, `releases/v${version}.md`), 'utf8');
    const modelSha = fs.readFileSync(path.join(root, 'src-tauri/model.sha256'), 'utf8').trim();
    const config = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8'));
    const publicKey = config.plugins.updater.pubkey;
    const issues = [];
    const notesInSync = (message) => issues.push(message);

    const [release, latestRelease] = await Promise.all([
        fetchWithRetry(`https://api.github.com/repos/${repo}/releases/tags/v${version}`, {as: 'json', token}),
        fetchWithRetry(`https://api.github.com/repos/${repo}/releases/latest`, {as: 'json', token}),
    ]);
    issues.push(...validateRelease({release, version, notes}).map(message => `릴리스: ${message}`));
    if (latestRelease.tag_name !== `v${version}`) notesInSync(`최신 릴리스: v${version}이 아닙니다 (${latestRelease.tag_name}).`);
    if (latestRelease.draft || latestRelease.prerelease) notesInSync('최신 릴리스가 초안 또는 사전 공개입니다.');

    const digests = assetDigests(release);
    const [initialLatestText, sumsText] = await Promise.all([
        fetchWithRetry(`https://github.com/${repo}/releases/latest/download/latest.json`),
        fetchWithRetry(`https://github.com/${repo}/releases/download/v${version}/SHA256SUMS.txt`),
    ]);
    // 릴리즈 공개 직후 latest 리다이렉트가 이전 버전을 잠시 가리킬 수 있어 새 버전이 나올 때까지 재시도합니다.
    let latestText = initialLatestText;
    let manifest;
    for (let attempt = 0; attempt < 5; attempt++) {
        try {
            manifest = JSON.parse(latestText);
        } catch {
            manifest = undefined;
        }
        if (manifest?.version === version) break;
        if (attempt < 4) {
            await new Promise(resolve => setTimeout(resolve, 2000 * (attempt + 1)));
            latestText = await fetchWithRetry(`https://github.com/${repo}/releases/latest/download/latest.json`);
        }
    }
    for (const [name, text] of [['latest.json', latestText], ['SHA256SUMS.txt', sumsText]]) {
        const expected = digests.get(name);
        if (expected && sha256Hex(Buffer.from(text, 'utf8')) !== expected) issues.push(`공개 ${name} 내용이 GitHub 자산 digest와 다릅니다.`);
    }

    if (!manifest) issues.push('latest.json을 JSON으로 해석하지 못했습니다.');
    if (manifest) {
        issues.push(...validateLatestManifest({manifest, version, notes, modelSha, publicKeyBase64: publicKey, repo}).map(message => `latest.json: ${message}`));
    }
    issues.push(...validateChecksums({sumsText, version, digests}).map(message => `체크섬: ${message}`));

    // .sig 자산 내용과 latest.json 서명을 맞추고 공개키 키 ID를 확인합니다.
    const signatureTexts = new Map();
    const sigNames = [
        `DalPDF-${version}-arm64.app.tar.gz.sig`,
        `DalPDF-${version}-x64-setup.exe.sig`,
        `DalPDF-${version}-arm64-light.app.tar.gz.sig`,
        `DalPDF-${version}-x64-light-setup.exe.sig`,
    ];
    for (const name of sigNames) {
        const url = `https://github.com/${repo}/releases/download/v${version}/${name}`;
        try {
            const text = await fetchWithRetry(url);
            signatureTexts.set(name, text);
            const expected = digests.get(name);
            if (expected && sha256Hex(Buffer.from(text, 'utf8')) !== expected) issues.push(`서명 자산이 GitHub digest와 다릅니다: ${name}`);
            signatureMatchesKey(text, publicKey);
        } catch (error) {
            issues.push(`서명 자산 확인 실패: ${name}: ${error.message}`);
        }
    }
    if (manifest) {
        for (const [group, platform, sigName] of [
            ['platforms', 'darwin-aarch64', `DalPDF-${version}-arm64.app.tar.gz.sig`],
            ['platforms', 'windows-x86_64', `DalPDF-${version}-x64-setup.exe.sig`],
            ['lightweight', 'darwin-aarch64', `DalPDF-${version}-arm64-light.app.tar.gz.sig`],
            ['lightweight', 'windows-x86_64', `DalPDF-${version}-x64-light-setup.exe.sig`],
        ]) {
            const sig = signatureTexts.get(sigName);
            const embedded = manifest[group]?.platforms?.[platform]?.signature;
            if (sig && embedded && sig.trim() !== String(embedded).trim()) issues.push(`latest.json 서명이 자산 파일과 다릅니다: ${platform}`);
        }
    }

    // 로컬 산출물이 있으면 모든 파일의 해시와 패키지 서명을 검증합니다.
    const verifiedPackages = new Set();
    if (options.artifacts) {
        for (const name of expectedReleaseAssets(version)) {
            const file = path.join(options.artifacts, name);
            if (!fs.existsSync(file)) {
                issues.push(`로컬 산출물 누락: ${file}`);
                continue;
            }
            const actual = await sha256File(file);
            if (digests.get(name) !== actual) issues.push(`로컬 파일 SHA256 불일치: ${name}`);
        }
    }
    const packagesToVerify = [];
    if (options.artifacts) {
        for (const pkg of releasePackages(version)) {
            const file = path.join(options.artifacts, pkg.name);
            if (fs.existsSync(file)) packagesToVerify.push({...pkg, file});
        }
    }
    if (options.downloadAll || options.downloadLight) {
        const downloadDir = path.join(os.tmpdir(), `dalpdf-release-verify-${version}`);
        fs.mkdirSync(downloadDir, {recursive: true});
        for (const pkg of releasePackages(version)) {
            if (!options.downloadAll && !pkg.light) continue;
            if (packagesToVerify.some(item => item.name === pkg.name)) continue;
            const file = path.join(downloadDir, pkg.name);
            await download(`https://github.com/${repo}/releases/download/v${version}/${pkg.name}`, file);
            const actual = await sha256File(file);
            if (digests.get(pkg.name) !== actual) issues.push(`다운로드 파일 SHA256 불일치: ${pkg.name}`);
            packagesToVerify.push({...pkg, file});
        }
    }
    for (const pkg of packagesToVerify) {
        const sigName = `${pkg.name}.sig`;
        let signature = signatureTexts.get(sigName);
        if (!signature) signature = await fetchWithRetry(`https://github.com/${repo}/releases/download/v${version}/${sigName}`);
        const ok = await verifyMinisignFile(pkg.file, signature, publicKey);
        if (!ok) issues.push(`minisign 서명 검증 실패: ${pkg.name}`);
        else verifiedPackages.add(pkg.name);
    }

    const summary = [
        `릴리스: v${version} (${repo}, draft=${release.draft}, prerelease=${release.prerelease}, 자산 ${release.assets?.length ?? 0}개)`,
        `최신 릴리스: ${latestRelease.tag_name}`,
        `latest.json: 버전·노트·모델 SHA256·플랫폼 URL·서명 ${issues.some(item => item.startsWith('latest.json')) ? '불일치' : '일치'}`,
        `SHA256SUMS.txt: ${checksumFiles(version).length}개 항목 확인`,
        `서명: 자산 4개 키 ID 일치, 본문 검증 ${verifiedPackages.size}/${releasePackages(version).length}개`,
        ...(verifiedPackages.size ? [`본문 서명 통과: ${[...verifiedPackages].join(', ')}`] : []),
        options.artifacts ? `로컬 산출물: ${options.artifacts}` : null,
        !options.artifacts && !options.downloadAll && !options.downloadLight ? '참고: 패키지 본문 서명은 --artifacts 또는 --download-light로 검증합니다.' : null,
    ].filter(Boolean);
    if (issues.length) {
        console.error(`v${version} 릴리스 검증 실패 (${issues.length}건):`);
        for (const issue of issues) console.error(`- ${issue}`);
        process.exitCode = 1;
        return;
    }
    console.log(summary.join('\n'));
    console.log(`v${version} 릴리스 검증 통과`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
    main().catch(error => {
        console.error(`릴리스 검증 오류: ${error.message}`);
        process.exitCode = 1;
    });
}
