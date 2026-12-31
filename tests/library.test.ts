// @vitest-environment jsdom
import {test,expect,vi} from 'vitest';
import {library,remember,places,pdfPaths} from '../src/library';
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

test('Windows 경로 별칭을 한 번만 열고 대소문자를 구별하는 경로와 원래 순서는 유지한다',()=>{
 const paths=['C:\\자료\\문서.PDF','c:/자료/문서.pdf','ignore.txt','/docs/a.pdf','/docs/A.pdf'];
 expect(pdfPaths(paths)).toEqual([paths[0],paths[3],paths[4]]);
 localStorage.clear();
 remember(paths[0],1);remember(paths[1],2);
 expect(places()).toEqual([{path:paths[1],page:2}]);
});

function recentDialog(){
 document.body.innerHTML='<div class="document-name"></div><div class="header-actions"></div>';
 HTMLDialogElement.prototype.showModal=function(){this.open=true};
 HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new Event('close'))};
 const open=vi.fn();
 library(open);
 document.querySelector<HTMLButtonElement>('.header-actions button')!.click();
 const dialog=document.querySelector<HTMLDialogElement>('.recent-dialog')!;
 const search=dialog.querySelector('input')!;
 const filter=(value:string)=>{search.value=value;search.dispatchEvent(new Event('input'))};
 const click=(selector:string)=>dialog.querySelector<HTMLButtonElement>(selector)!.click();
 return {dialog,open,search,filter,click};
}

test('동일한 파일명을 폴더명으로 검색하고 Enter로 첫 결과를 연다',()=>{
 localStorage.clear();
 remember('C:\\Work\\보고서.pdf',8);remember('C:\\자료\\보고서.pdf',2);
 const {dialog,open,filter,search}=recentDialog();
 expect(document.activeElement).toBe(search);
 filter('없음');expect(dialog.querySelector('[role=status]')!.textContent).toContain('일치하는 문서가 없습니다');
 filter('WORK/보고');
 expect(dialog.querySelectorAll('li')).toHaveLength(1);
 expect(dialog.querySelector('.recent-page')!.textContent).toBe('9쪽');
 search.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true}));
 expect(open).not.toHaveBeenCalled();
 search.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}));
 expect(open).toHaveBeenCalledWith('C:\\Work\\보고서.pdf');
 expect(dialog.isConnected).toBe(false);
});

test('고정한 문서는 12개 제한과 기록 지우기 이후에도 마지막 위치를 유지한다',()=>{
 localStorage.clear();
 remember('keep.pdf',0);
 const {click,dialog}=recentDialog();
 click('.recent-pin');
 expect(dialog.querySelector('.recent-pin')!.getAttribute('aria-pressed')).toBe('true');
 remember('keep.pdf',4);
 for(let i=0;i<15;i++)remember(i+'.pdf',i);
 expect(places()).toHaveLength(13);
 expect(places()[0]).toEqual({path:'keep.pdf',page:4,pinned:true});
 click('.close-recent');
 const next=recentDialog();
 next.click('.clear-recent');
 expect(places()).toEqual([{path:'keep.pdf',page:4,pinned:true}]);
 next.click('.recent-pin');
 expect(places()).toEqual([{path:'keep.pdf',page:4}]);
 next.click('.recent-remove');
 expect(places()).toEqual([]);
 expect(next.dialog.querySelector('p')!.hidden).toBe(false);
});

test('잘못된 기록을 거르고 경로는 HTML로 해석하지 않는다',()=>{
 localStorage.setItem('dalpdf.recent.1',JSON.stringify([null,{path:'bad.pdf',page:-2},{path:'<img src=x>.pdf',page:0}]));
 const {dialog}=recentDialog();
 expect(dialog.querySelector('img')).toBeNull();
 expect(dialog.querySelector('strong')!.textContent).toBe('<img src=x>.pdf');
 expect(places()).toHaveLength(1);
});
