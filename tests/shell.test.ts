// @vitest-environment jsdom
import {expect,test} from 'vitest';
import {readerBar,bindMenus} from '../src/shell';

test('시작 화면은 열기·최근 문서와 별도 업데이트 확인을 제공하고 읽기 도구는 필요할 때 펼친다',()=>{
 document.body.innerHTML=readerBar(()=>'',(id,name,label,attrs)=>`<button id="${id}" ${attrs??''}>${label}</button>`)+'</main>';
 bindMenus();
 const el=(id:string)=>document.getElementById(id)!;
 expect(document.querySelectorAll('#welcome .start-actions button')).toHaveLength(2);
 expect(el('welcome').contains(el('welcome-update'))).toBe(true);
 expect(el('toolbar').hidden).toBe(true);
 el('toolbar').hidden=false;
 el('actions').click();
 expect(el('actions-menu').hidden).toBe(false);
 el('find').click();
 expect(el('actions-menu').hidden).toBe(true);
 expect(document.activeElement).toBe(el('search'));
 document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));
 expect(el('find-menu').hidden).toBe(true);
 expect(document.activeElement).toBe(el('find'));
 el('actions').click();
 el('translate-panel').click();
 expect(el('actions-menu').hidden).toBe(true);
 el('file').click();
 document.body.dispatchEvent(new Event('pointerdown',{bubbles:true}));
 expect(el('file-menu').hidden).toBe(true);
});
