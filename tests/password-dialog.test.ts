// @vitest-environment jsdom
import {beforeEach,expect,test} from 'vitest';
import {askPassword} from '../src/password-dialog';

beforeEach(()=>{
 document.body.replaceChildren();
 HTMLDialogElement.prototype.showModal=function(){this.open=true;};
 HTMLDialogElement.prototype.close=function(value?:string){
  this.open=false;
  if(value!==undefined)this.returnValue=value;
  this.dispatchEvent(new Event('close'));
 };
});

test('암호 입력을 확인하면 입력값을 반환하고 입력창을 비운다',async()=>{
 const pending=askPassword('secret.pdf',false);
 const dialog=document.getElementById('password-dialog') as HTMLDialogElement;
 expect(dialog.open).toBe(true);
 expect(document.getElementById('password-filename')?.textContent).toBe('secret.pdf');
 expect(document.getElementById('password-error')?.hidden).toBe(true);
 const input=document.getElementById('password-input') as HTMLInputElement;
 input.value='dalpdf-open';
 dialog.returnValue='ok';
 dialog.close();
 await expect(pending).resolves.toBe('dalpdf-open');
 expect(input.value).toBe('');
});

test('틀린 암호 안내와 접근성 상태를 표시하고 취소하면 null을 반환한다',async()=>{
 const pending=askPassword('secret.pdf',true);
 expect(document.getElementById('password-error')?.textContent).toBe('암호가 올바르지 않습니다. 다시 입력해 주세요.');
 expect(document.getElementById('password-error')?.hidden).toBe(false);
 expect(document.getElementById('password-input')?.getAttribute('aria-invalid')).toBe('true');
 document.getElementById('password-cancel')!.click();
 await expect(pending).resolves.toBeNull();
});
