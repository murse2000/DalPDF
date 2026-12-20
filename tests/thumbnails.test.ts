// @vitest-environment jsdom
import {afterEach,expect,test,vi} from 'vitest';
import {Thumbnails} from '../src/thumbnails';

afterEach(()=>vi.useRealTimers());
const pages=(count=20,editable?:boolean)=>({pages:Array.from({length:count},()=>({width:595,height:842})),editable});
function setup(list:HTMLElement,render:(page:number)=>Promise<string>,go=(_page:number)=>{},ready=()=>true){
 const actions={rotate:vi.fn(),move:vi.fn(),remove:vi.fn()};
 const thumbnails=new Thumbnails(list,render,go,ready,actions);
 return {thumbnails,actions};
}

test('전체 페이지 관리 목록을 만들고 현재 주변 다섯 페이지만 미리보기로 렌더링한다',async()=>{
 vi.useFakeTimers();
 const list=document.createElement('div'),render=vi.fn(async(page:number)=>`data:image/png;base64,${page}`),go=vi.fn();
 const {thumbnails}=setup(list,render,go);
 thumbnails.update(pages(),9);await vi.advanceTimersByTimeAsync(600);
 expect(list.querySelectorAll('.page-item')).toHaveLength(20);
 expect(render.mock.calls.map(call=>call[0])).toEqual([9,8,10,7,11]);
 expect([...list.querySelectorAll('img')].filter(img=>img.getAttribute('src'))).toHaveLength(5);
 list.querySelector<HTMLButtonElement>('.page-item[data-page="9"] .page-thumbnail')!.click();
 expect(go).toHaveBeenCalledWith(9);
});

test('페이지 관리 버튼은 회전·이동·삭제를 요청하고 불가능한 동작과 읽기 전용 문서를 막는다',async()=>{
 vi.useFakeTimers();
 const list=document.createElement('div');
 const {thumbnails,actions}=setup(list,vi.fn(async()=>'data:image/png;base64,AA=='));
 thumbnails.update(pages(3),0);await vi.advanceTimersByTimeAsync(100);
 const button=(page:number,action:string)=>list.querySelector<HTMLButtonElement>(`.page-item[data-page="${page}"] [data-action="${action}"]`)!;
 expect(button(0,'move-up').disabled).toBe(true);
 expect(button(2,'move-down').disabled).toBe(true);
 button(1,'rotate-right').click();expect(actions.rotate).toHaveBeenCalledWith(1,true);
 button(1,'rotate-left').click();expect(actions.rotate).toHaveBeenCalledWith(1,false);
 button(0,'move-down').click();expect(actions.move).toHaveBeenCalledWith(0,1);
 button(2,'delete').click();expect(actions.remove).toHaveBeenCalledWith(2);

 thumbnails.update(pages(1),0);await vi.advanceTimersByTimeAsync(100);
 expect(button(0,'delete').disabled).toBe(true);
 thumbnails.update(pages(3,false),0);await vi.advanceTimersByTimeAsync(100);
 expect(button(1,'rotate-right').disabled).toBe(true);
 expect(button(1,'delete').disabled).toBe(true);
});

test('본문 렌더링 중에는 기다리고 같은 문서의 준비된 썸네일을 재사용한다',async()=>{
 vi.useFakeTimers();let idle=false;
 const list=document.createElement('div'),render=vi.fn(async()=> 'data:image/png;base64,AA==');
 const {thumbnails}=setup(list,render,()=>{},()=>idle),doc=pages();
 thumbnails.update(doc,0);await vi.advanceTimersByTimeAsync(600);expect(render).not.toHaveBeenCalled();
 idle=true;thumbnails.schedule();await vi.advanceTimersByTimeAsync(600);expect(render).toHaveBeenCalledTimes(3);
 thumbnails.update(doc,1);await vi.advanceTimersByTimeAsync(600);expect(render).toHaveBeenCalledTimes(4);
 expect(list.querySelectorAll('.page-item[aria-current="page"]')).toHaveLength(1);
 expect(list.querySelector('.page-item[aria-current="page"]')?.getAttribute('data-page')).toBe('1');
});

test('문서를 바꾸면 이전 문서에서 늦게 도착한 썸네일을 버린다',async()=>{
 vi.useFakeTimers();let resolve!:(image:string)=>void;
 const list=document.createElement('div');
 const render=vi.fn().mockImplementationOnce(()=>new Promise<string>(done=>{resolve=done;})).mockResolvedValue('data:image/png;base64,new');
 const {thumbnails}=setup(list,render);
 thumbnails.update(pages(),0);await vi.advanceTimersByTimeAsync(80);
 thumbnails.update(pages(),4);resolve('data:image/png;base64,old');await vi.advanceTimersByTimeAsync(600);
 expect([...list.querySelectorAll('img')].filter(img=>img.getAttribute('src')).every(image=>image.getAttribute('src')?.endsWith(',new'))).toBe(true);
});
