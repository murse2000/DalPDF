// 릴리즈 버전을 한 번에 갱신하고 모든 버전 표기가 같은지 검사합니다.
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const write = (file, text) => fs.writeFileSync(path.join(root, file), text);
const notesFile = version => `releases/v${version}.md`;
const pattern = /^\d+\.\d+\.\d+$/;

function readVersions() {
    const pkg = JSON.parse(read('package.json'));
    const lock = JSON.parse(read('package-lock.json'));
    const cargo = read('src-tauri/Cargo.toml').match(/^version = "([^"]+)"/m)?.[1];
    const cargoLock = read('src-tauri/Cargo.lock').match(/\[\[package\]\]\r?\nname = "dalpdf"\r?\nversion = "([^"]+)"/)?.[1];
    const tauri = JSON.parse(read('src-tauri/tauri.conf.json')).version;
    const main = read('src/main.ts').match(/DalPDF · (\d+\.\d+\.\d+)/)?.[1];
    const readme = [...read('README.md').matchAll(/artifacts\/DalPDF-(\d+\.\d+\.\d+)-/g)].map(match => match[1]);
    return { 'package.json': pkg.version, 'package-lock.json': lock.version, 'package-lock.json#packages[]': lock.packages?.['']?.version, 'Cargo.toml': cargo, 'Cargo.lock': cargoLock, 'tauri.conf.json': tauri, 'main.ts': main, 'README.md': readme };
}

function check() {
    const version = JSON.parse(read('package.json')).version;
    const found = readVersions();
    const issues = [];
    for (const [file, value] of Object.entries(found)) {
        if (file === 'README.md') {
            if (!Array.isArray(value) || value.length !== 2 || value.some(item => item !== version)) issues.push(`${file}=${JSON.stringify(value)}`);
        } else if (value !== version) issues.push(`${file}=${value}`);
    }
    if (!fs.existsSync(path.join(root, notesFile(version)))) issues.push(`${notesFile(version)} 없음`);
    if (issues.length) {
        console.error(`버전 ${version} 불일치: ${issues.join(', ')}`);
        process.exit(1);
    }
    console.log(`버전 ${version} 일치 확인: ${Object.keys(found).join(', ')}, ${notesFile(version)}`);
}

function replace(file, expected, replacement) {
    const before = read(file);
    const after = before.replace(expected, replacement);
    if (after === before) throw new Error(`${file}에서 버전 문자열을 찾지 못했습니다.`);
    write(file, after);
}

function bump(target) {
    if (!pattern.test(target)) throw new Error('버전은 x.y.z 형식이어야 합니다.');
    if (!fs.existsSync(path.join(root, notesFile(target)))) throw new Error(`릴리즈 노트 ${notesFile(target)}를 먼저 작성하세요.`);
    const current = JSON.parse(read('package.json')).version;
    if (current === target) throw new Error(`이미 ${target} 버전입니다.`);
    replace('package.json', `"version": "${current}"`, `"version": "${target}"`);
    const lock = JSON.parse(read('package-lock.json'));
    lock.version = target;
    if (lock.packages?.['']) lock.packages[''].version = target;
    write('package-lock.json', JSON.stringify(lock, null, 2) + '\n');
    replace('src-tauri/Cargo.toml', new RegExp(`^version = "${current.replaceAll('.', '\\.')}"$`, 'm'), `version = "${target}"`);
    replace('src-tauri/Cargo.lock', new RegExp(`(\\[\\[package\\]\\]\\r?\\nname = "dalpdf"\\r?\\nversion = ")${current.replaceAll('.', '\\.')}(")`), `$1${target}$2`);
    const tauri = JSON.parse(read('src-tauri/tauri.conf.json'));
    tauri.version = target;
    write('src-tauri/tauri.conf.json', JSON.stringify(tauri, null, 2) + '\n');
    replace('src/main.ts', `DalPDF · ${current}`, `DalPDF · ${target}`);
    replace('README.md', new RegExp(`artifacts/DalPDF-${current.replaceAll('.', '\\.')}-`, 'g'), `artifacts/DalPDF-${target}-`);
    console.log(`${current} -> ${target} 버전 갱신 완료`);
}

if (process.argv[2] === '--check') check();
else if (process.argv[2]) {
    try { bump(process.argv[2]); }
    catch (error) { console.error(error.message); process.exit(1); }
} else {
    console.error('사용법: node scripts/bump-version.mjs <x.y.z> | --check');
    process.exit(1);
}
