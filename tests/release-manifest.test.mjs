import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';

test('전체/경량 파일 모두 서명된 피드와 체크섬에 포함된다', () => {
    const directory=fs.mkdtempSync(path.join(os.tmpdir(),'dalpdf-release-'));
    const version=JSON.parse(fs.readFileSync('package.json')).version;
    const assets=[`DalPDF-${version}-arm64.dmg`, ...['arm64.app.tar.gz','arm64-light.app.tar.gz','x64-setup.exe','x64-light-setup.exe'].flatMap(suffix=>[`DalPDF-${version}-${suffix}`,`DalPDF-${version}-${suffix}.sig`])];
    try {
        for(const name of assets) fs.writeFileSync(path.join(directory,name),'fixture');
        execFileSync(process.execPath,['scripts/release-manifest.mjs',directory]);
        const manifest=JSON.parse(fs.readFileSync(path.join(directory,'latest.json')));
        assert.equal(manifest.lightweight.model_sha256,fs.readFileSync('src-tauri/model.sha256','utf8').trim());
        assert.match(manifest.platforms['windows-x86_64'].url,/x64-setup.exe$/);
        assert.match(manifest.lightweight.platforms['windows-x86_64'].url,/x64-light-setup.exe$/);
        assert.match(manifest.lightweight.platforms['darwin-aarch64'].url,/arm64-light.app.tar.gz$/);
        const hashes=fs.readFileSync(path.join(directory,'SHA256SUMS.txt'),'utf8');
        for(const name of [...assets,'latest.json']) assert.ok(hashes.includes(`  ${name}\n`));
        const hook=fs.readFileSync('src-tauri/installer-light-hooks.nsh','utf8');
        assert.ok(hook.includes('!define /file DALPDF_MODEL_SHA256'));
        assert.ok(hook.includes('model.sha256'));
        assert.ok(hook.includes('${DALPDF_MODEL_SHA256}.gguf'));
    } finally { fs.rmSync(directory,{recursive:true,force:true}); }
});

import {pending,resume} from '../scripts/resume-release.mjs';
test('배포 재시도는 검증된 파일을 건너뛰고 누락 파일만 업로드한다',async()=>{
 const expected=new Map([['a','aa'],['b','bb']]);
 const assets=[{name:'a',state:'uploaded',digest:'sha256:aa'}];
 let calls=0;
 await resume(expected,()=>assets,name=>{
  assert.equal(name,'b');if(!calls++)throw Error('network');
  assets.push({name,state:'uploaded',digest:'sha256:bb'});
 },async()=>{});
 assert.equal(calls,2);assert.deepEqual(pending(expected,assets),[]);
 assert.throws(()=>pending(expected,[{...assets[0],digest:'sha256:other'}]));
 assert.throws(()=>pending(expected,[{...assets[0],name:'other'}]));
});
test('전송 횟수 소진 후 누락된 파일이 있으면 공개하지 않는다',async()=>{
 let calls=0;
 await assert.rejects(resume(new Map([['a','aa']]),()=>[],()=>{calls++},async()=>{}),/미완료/);
 assert.equal(calls,3);
});
