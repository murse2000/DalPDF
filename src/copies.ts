import {invoke} from '@tauri-apps/api/core';
import {save} from '@tauri-apps/plugin-dialog';

export function choice(title:string, actions:string[], body?:HTMLElement):Promise<number>{
 const dialog=document.createElement('dialog'),h=document.createElement('h2');
 dialog.className='work-dialog';dialog.ariaLabel=title;h.textContent=title;dialog.append(h);
 if(body)dialog.append(body);
 const row=document.createElement('div');row.className='dialog-actions';
 [...actions,'취소'].forEach((text,i)=>{
  const b=document.createElement('button');b.textContent=text;
  b.onclick=()=>dialog.close(String(i));if(!i)b.className='primary';row.append(b);
 });
 dialog.append(row); document.body.append(dialog);
 return new Promise(resolve=>{
  dialog.onclose=()=>{dialog.remove();resolve(dialog.returnValue===''?-1:Number(dialog.returnValue))};
  dialog.showModal();
 });
}

export async function protection(encrypted:boolean){
 if(!encrypted)return '';
 const input=document.createElement('input');input.type='password';input.autocomplete='off';input.placeholder='새 PDF 암호';input.maxLength=30;
 const again=input.cloneNode() as HTMLInputElement;again.placeholder='새 암호 확인';
 const body=document.createElement('div');body.append(input,again);
 const action=await choice('암호 문서 내보내기',['새 암호로 보호','암호 없이 공개'],body);
 if(action===1)return await choice('누구나 열 수 있는 PDF로 저장할까요?',['암호 없이 저장'])===0?'':null;
 if(action!==0)return null;
 if(!input.value||input.value!==again.value)throw Error('새 암호를 두 번 동일하게 입력하세요.');
 return input.value;
}
export async function protect(bytes:Uint8Array,password:string){
 const {PDF}=await import('@libpdf/core');
 const pdf=await PDF.load(bytes);
 pdf.setProtection({userPassword:password,algorithm:'AES-256'});
 return pdf.save();
}
export function encode(bytes:Uint8Array){
 const parts:string[]=[];
 for(let i=0;i<bytes.length;i+=32768)parts.push(String.fromCharCode(...bytes.subarray(i,i+32768)));
 return btoa(parts.join(''));
}
export const decode=(data:string)=>Uint8Array.from(atob(data),c=>c.charCodeAt(0));
export async function writeCopy(path:string,bytes:Uint8Array,password='',redaction?:[number,number[]]){
 const data=encode(password?await protect(bytes,password):bytes);
 await invoke('pdf',{request:{op:'write_copy',path,data,redaction,password:password||null}});
}
export async function exportPdf(operation:Record<string,unknown>,encrypted:boolean){
 const password=await protection(encrypted);
 if(password===null)return false;
 if(!password)await invoke('pdf',{request:operation});
 else {
  const data=await invoke<string>('pdf',{request:{op:'protected_source',operation}});
  await writeCopy(String(operation.path),decode(data),password);
 }
 return true;
}
export async function destination(name:string,ext='pdf'){
 return save({defaultPath:name+'.'+ext,filters:[{name:ext.toUpperCase(),extensions:[ext]}]});
}
