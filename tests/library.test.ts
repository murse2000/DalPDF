// @vitest-environment jsdom
import {test,expect,vi} from 'vitest';
import {library,remember,places} from '../src/library';
import {choice} from '../src/copies';

test('탭 전환, 닫기, 최근 12개와 마지막 쪽',()=>{
 document.body.innerHTML='<div class="document-name"></div><div class="header-actions"></div>';
 vi.stubGlobal('requestAnimationFrame',()=>1);
 try{
  const open=vi.fn(),select=library(open);
  select('a.pdf');select('b.pdf');
  document.querySelector<HTMLButtonElement>('[title="a.pdf"]')!.click();
  expect(open).toHaveBeenCalledWith('a.pdf');
  document.querySelector<HTMLButtonElement>('[aria-label="a.pdf 탭 닫기"]')!.click();
  expect(document.querySelector('#doc-tabs')!.children).toHaveLength(1);
  localStorage.clear();for(let i=0;i<15;i++)remember(i+'.pdf',i);
  remember('10.pdf',4);expect(places()).toHaveLength(12);expect(places()[0]).toEqual({path:'10.pdf',page:4});
 }finally{vi.unstubAllGlobals()}
});
test('저장 선택 창에서 Esc는 저장 또는 폐기하지 않는다',async()=>{
 HTMLDialogElement.prototype.showModal=function(){this.open=true};
 const result=choice('저장',['저장','폐기']);
 const dialog=document.querySelector('dialog')!;
 dialog.returnValue='';dialog.dispatchEvent(new Event('close'));
 expect(await result).toBe(-1);
 expect(dialog.isConnected).toBe(false);
});
