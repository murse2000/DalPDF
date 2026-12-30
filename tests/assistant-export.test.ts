// @vitest-environment jsdom
import {beforeEach,expect,test,vi} from 'vitest';
import {invoke} from '@tauri-apps/api/core';
import {save} from '@tauri-apps/plugin-dialog';
import {exportCard,exportOverview,type OverviewExport} from '../src/assistant-export';
import {createAssistant} from '../src/assistant';
vi.mock('@tauri-apps/api/core',()=>({invoke:vi.fn()}));
vi.mock('@tauri-apps/plugin-dialog',()=>({save:vi.fn(),open:vi.fn()}));
const report:OverviewExport={source_path:'/문서/원본.pdf',page_count:48,processed:1,total:12,complete:false,cards:[{title:'전압',answer:'1.7~3.6 V',citations:[{page:17,quote:'Operating voltage 1.7 to 3.6 V'}]}]};
beforeEach(()=>{vi.clearAllMocks();localStorage.clear();document.body.innerHTML='<main id="workspace"></main>';});
test('화면의 검증된 인용을 원문 페이지와 함께 내보낸다',()=>{
 expect(exportCard({title:'전압',answer:'1.7~3.6 V',citations:[{id:'p17',quote:'Operating voltage'}]},[{id:'p17',page:16,start:0,text:'Operating voltage'}]).citations).toEqual([{page:17,quote:'Operating voltage'}]);
});
test('사용자가 저장을 취소하면 파일을 만들지 않는다',async()=>{
 vi.mocked(save).mockResolvedValue(null);expect(await exportOverview(report,'pdf')).toBe(false);expect(invoke).not.toHaveBeenCalled();
});
test('부분 완료 결과와 근거를 Markdown 저장 명령에 그대로 전달한다',async()=>{
 vi.mocked(save).mockResolvedValue('/문서/핵심.md');await exportOverview(report,'md');
 expect(invoke).toHaveBeenCalledWith('export_overview',{request:{path:'/문서/핵심.md',format:'md',report}});
 expect(save).toHaveBeenCalledWith(expect.objectContaining({defaultPath:'/문서/원본-핵심안내.md'}));
});
test('완료된 카드가 없으면 저장창을 열지 않는다',async()=>{
 await expect(exportOverview({...report,cards:[]},'pdf')).rejects.toThrow('저장할 핵심 안내');expect(save).not.toHaveBeenCalled();
});
test('핵심 안내가 중단돼도 검증된 완료 카드만 부분 결과로 저장하며 문서 변경 때 지운다',async()=>{
 const identity={path:'/원본.pdf',pages:[{},{}],revision:0};
 const host={currentPage:()=>0,others:()=>[],api:vi.fn().mockResolvedValue({total:2,pages:[{page:0,text:'Operating voltage 1.7 to 3.6 V. '.repeat(65)},{page:1,text:'Second section with more evidence. '.repeat(50)}]}),document:()=>identity,selection:()=>({page:0,text:''}),show:vi.fn(),hide:vi.fn(),select:vi.fn(),evidence:vi.fn(),external:vi.fn(),occupied:()=>false,controls:vi.fn(),blocks:()=>[],correct:vi.fn(),toast:vi.fn()};
 const assistant=createAssistant(host);
 expect(document.querySelector<HTMLButtonElement>('#overview-pdf')!.disabled).toBe(true);
 let calls=0;vi.mocked(invoke).mockImplementation(async(command,args)=>{
  if(command==='assist'){
   if(calls++)throw new Error('두 번째 구간 오류');
   const sources=(args as {input:{sources:{id:string;text:string}[]}}).input.sources;
   return {cards:[{title:'전압',answer:'1.7~3.6 V',citations:[{id:sources[0].id,quote:sources[0].text}]}]};
  }
 });
 document.querySelector<HTMLButtonElement>('#overview-start')!.click();
 await vi.waitFor(()=>expect(document.querySelector('#assistant-status')!.textContent).toContain('두 번째 구간 오류'));
 expect(document.querySelector<HTMLButtonElement>('#overview-md')!.disabled).toBe(false);
 vi.mocked(save).mockResolvedValue('/핵심.md');document.querySelector<HTMLButtonElement>('#overview-md')!.click();
 await vi.waitFor(()=>expect(invoke).toHaveBeenCalledWith('export_overview',expect.objectContaining({request:expect.objectContaining({report:expect.objectContaining({complete:false,processed:1,total:2,cards:expect.any(Array)})})})));
 assistant.reset();expect(document.querySelector<HTMLButtonElement>('#overview-md')!.disabled).toBe(true);
});

test('두 문서에서 같은 쪽 번호를 구별하고 인용한 문서를 연다',async()=>{
 const identity={path:'A.pdf',pages:[{}],revision:0},external=vi.fn();
 const api=vi.fn().mockImplementation(async r=>({total:1,pages:[{page:0,text:r.op==='tab_read'?'Device B supports 5 V.':'Device A supports 3 V.'}]}));
 createAssistant({api,currentPage:()=>0,others:()=>[{path:'B.pdf',count:1,ocr:()=>''}],document:()=>identity,selection:()=>({page:0,text:''}),show:vi.fn(),hide:vi.fn(),select:vi.fn(),evidence:vi.fn(),external,occupied:()=>false,controls:vi.fn(),blocks:()=>[],correct:vi.fn(),toast:vi.fn()});
 vi.mocked(invoke).mockImplementation(async(_,args:any)=>args.kind==='keywords'?{keywords:['Device']}:{answer:'5 V',citations:[{id:'d0p1s0',quote:'Device B supports 5 V.'}]});
 document.querySelector<HTMLInputElement>('#all-tabs')!.checked=true;
 document.querySelector<HTMLTextAreaElement>('#question-input')!.value='Device B';
 document.querySelector('#question-form')!.dispatchEvent(new Event('submit'));
 await vi.waitFor(()=>expect(document.querySelector('#question-results')?.textContent).toContain('B.pdf'));
 document.querySelector<HTMLButtonElement>('#question-results button')!.click();
 expect(external).toHaveBeenCalledWith('B.pdf',0);
});
test('현재 쪽 요약의 인용 쪽 번호를 원본 전체 쪽 수 기준으로 저장한다',async()=>{
 const identity={path:'A.pdf',pages:[{},{},{}],revision:0};
 const api=vi.fn().mockResolvedValue({total:3,pages:[{page:2,text:'Operating voltage 5 V.'}]});
 createAssistant({api,currentPage:()=>2,others:()=>[],document:()=>identity,selection:()=>({page:2,text:''}),show:vi.fn(),hide:vi.fn(),select:vi.fn(),evidence:vi.fn(),external:vi.fn(),occupied:()=>false,controls:vi.fn(),blocks:()=>[],correct:vi.fn(),toast:vi.fn()});
 vi.mocked(invoke).mockResolvedValue({cards:[{title:'전압',answer:'5 V',citations:[{id:'p3s0',quote:'Operating voltage 5 V.'}]}]});
 document.querySelector<HTMLSelectElement>('#overview-scope')!.value='current';
 document.querySelector<HTMLButtonElement>('#overview-start')!.click();
 await vi.waitFor(()=>expect(document.querySelector('#overview-results')?.textContent).toContain('5 V'));
 expect(api).toHaveBeenCalledWith(expect.objectContaining({start:2,count:1}));
 vi.mocked(save).mockResolvedValue('/한쪽.md');document.querySelector<HTMLButtonElement>('#overview-md')!.click();
 await vi.waitFor(()=>expect(invoke).toHaveBeenCalledWith('export_overview',expect.objectContaining({request:expect.objectContaining({report:expect.objectContaining({page_count:3,selected_page:3})})})));
});
