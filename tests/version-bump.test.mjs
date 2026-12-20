import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';

const script = path.resolve('scripts/bump-version.mjs');

test('저장소 버전과 릴리즈 문서·README 자산 이름이 일치한다', () => {
    execFileSync(process.execPath, [script, '--check'], {stdio: 'pipe'});
});

test('버전 범프는 버전 파일과 README 자산 이름을 갱신하고 노트가 없으면 거부한다', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dalpdf-version-'));
    try {
        fs.mkdirSync(path.join(dir, 'src-tauri'), {recursive: true});
        fs.mkdirSync(path.join(dir, 'src'), {recursive: true});
        fs.mkdirSync(path.join(dir, 'releases'), {recursive: true});
        fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({name: 'dalpdf', version: '0.1.0'}, null, 2) + '\n');
        fs.writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify({name: 'dalpdf', version: '0.1.0', packages: {'': {name: 'dalpdf', version: '0.1.0'}}}, null, 2) + '\n');
        fs.writeFileSync(path.join(dir, 'src-tauri/Cargo.toml'), '[package]\nname = "dalpdf"\nversion = "0.1.0"\n');
        fs.writeFileSync(path.join(dir, 'src-tauri/Cargo.lock'), '[[package]]\nname = "other"\nversion = "9.9.9"\n\n[[package]]\nname = "dalpdf"\nversion = "0.1.0"\n');
        fs.writeFileSync(path.join(dir, 'src-tauri/tauri.conf.json'), JSON.stringify({version: '0.1.0'}, null, 2) + '\n');
        fs.writeFileSync(path.join(dir, 'src/main.ts'), '<span id="page-status">DalPDF · 0.1.0</span>\n');
        fs.writeFileSync(path.join(dir, 'README.md'), '- `artifacts/DalPDF-0.1.0-arm64.dmg`\n- `artifacts/DalPDF-0.1.0-x64-setup.exe`\n');
        assert.throws(() => execFileSync(process.execPath, [script, '0.2.0'], {cwd: dir, stdio: 'pipe'}));
        fs.writeFileSync(path.join(dir, 'releases/v0.2.0.md'), '# DalPDF 0.2.0\n');
        execFileSync(process.execPath, [script, '0.2.0'], {cwd: dir, stdio: 'pipe'});
        assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'package.json'))).version, '0.2.0');
        const lock = JSON.parse(fs.readFileSync(path.join(dir, 'package-lock.json')));
        assert.equal(lock.version, '0.2.0');
        assert.equal(lock.packages[''].version, '0.2.0');
        assert.match(fs.readFileSync(path.join(dir, 'src-tauri/Cargo.toml'), 'utf8'), /^version = "0\.2\.0"$/m);
        const cargoLock = fs.readFileSync(path.join(dir, 'src-tauri/Cargo.lock'), 'utf8');
        assert.match(cargoLock, /name = "dalpdf"\nversion = "0\.2\.0"/);
        assert.match(cargoLock, /name = "other"\nversion = "9\.9\.9"/);
        assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'src-tauri/tauri.conf.json'))).version, '0.2.0');
        assert.match(fs.readFileSync(path.join(dir, 'src/main.ts'), 'utf8'), /DalPDF · 0\.2\.0/);
        const readme = fs.readFileSync(path.join(dir, 'README.md'), 'utf8');
        assert.ok(readme.includes('DalPDF-0.2.0-arm64.dmg'));
        assert.ok(readme.includes('DalPDF-0.2.0-x64-setup.exe'));
        execFileSync(process.execPath, [script, '--check'], {cwd: dir, stdio: 'pipe'});
    } finally {
        fs.rmSync(dir, {recursive: true, force: true});
    }
});
