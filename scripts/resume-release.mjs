import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';

export function pending(expected,assets){
 const missing=new Map(expected);
 for(const asset of assets){
  if(!missing.has(asset.name)||asset.state!=='uploaded'||asset.digest!=='sha256:'+missing.get(asset.name))
   throw Error('기존 릴리즈 파일 확인 필요 · '+asset.name);
  missing.delete(asset.name);
 }
 return [...missing.keys()];
}

export async function resume(expected,inspect,upload,wait=delay){
 for(let attempt=0;attempt<3;attempt++){
  const missing=pending(expected,await inspect());
  if(!missing.length)return;
  for(const name of missing){
   try{await upload(name)}catch{console.warn('업로드 상태를 다시 확인합니다.',name)}
  }
  if(attempt<2)await wait(12000);
 }
 if(pending(expected,await inspect()).length)throw Error('릴리즈 파일 업로드 미완료');
}

async function main(){
 const tag=process.env.GITHUB_REF_NAME;
 const gh=(...args)=>execFileSync('gh',args,{encoding:'utf8'});
 const file='SHA256SUMS.txt',checks=readFileSync('artifacts/'+file,'utf8');
 const expected=new Map(checks.trim().split('\n').map(line=>{
  const [,hash,name]=/^([a-f0-9]{64})  ([A-Za-z0-9._-]+)$/.exec(line);
  return [name,hash];
 }));
 if(expected.size!==10)throw Error('배포 파일 수 불일치');
 expected.set(file,createHash('sha256').update(checks).digest('hex'));
 const id=gh('release','view',tag,'--json','databaseId','--jq','.databaseId').trim();
 const inspect=()=>{
  const release=JSON.parse(gh('api','repos/'+process.env.GITHUB_REPOSITORY+'/releases/'+id));
  if(!release.draft||release.tag_name!==tag)throw Error('릴리즈 초안 상태가 변경되었습니다.');
  return release.assets;
 };
 await resume(expected,inspect,name=>gh('release','upload',tag,'artifacts/'+name));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await main();
