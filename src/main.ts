import {prefs,settings,theme,commandPalette} from './preferences';
import './style.css';
import {readerBar,bindMenus} from './shell';
import './minimal.css';
import {library,places,remember,forget,pathKey,pdfPaths,type Place} from './library';
import {choice,exportPdf,decode,writeCopy} from './copies';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { open, save, ask, message } from '@tauri-apps/plugin-dialog';
import { createIcons, icons } from 'lucide';

import {createAssistant} from './assistant';
import {accelerationPanel} from './acceleration';
import {initializeUpdater} from './updater';
import {offerDefaultPdfApp} from './default-app';
import { activePage, wheelZoom, readingLayout } from './geometry';
import { resizePage } from './page-view';
import { bindImageDrag, imageDragPosition } from './object-drag';
import { Thumbnails } from './thumbnails';
import { annotationTools } from './annotations';
import {PageState} from './page-state';
import { printAction, isPrintShortcut } from './printing';
import { layoutTranslation, type TranslationLine } from './translation-layout';
import { textOf, translationText, unitRange, paragraphRanges, rangeBox, type TextChar, type PageText } from './text-selection';
import { errorMessage, toError } from './errors';
import { askPassword } from './password-dialog';
import { RecoveryManager } from './recovery';

type PageSize = { width: number; height: number };
type DocStructure = { bookmarks: number; forms: boolean; signatures: number };
type Doc = { path: string; pages: PageSize[]; undo: boolean; redo: boolean; revision: number; editable: boolean; encrypted: boolean; structure?: DocStructure };
type UiTestApi = { openTab:(path:string|string[])=>Promise<void>; smokeTools:(path:string)=>Promise<string>; mergePDFs: (paths: string[]) => Promise<void>; compareWith: (path: string) => Promise<void> };
declare global { interface Window { __dalpdfTest?: UiTestApi } }
type Obj = { display: [number,number,number,number]; index: number; kind: string; text: string | null; font: string | null; x: number; y: number; width: number; height: number; pixels: [number, number] | null };
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const icon = (name: string) => `<i data-lucide="${name}"></i>`;
const tool = (id: string, name: string, label: string, extra = '') => `<button id="${id}" title="${label}" ${extra}>${icon(name)}<span>${label}</span></button>`;
let doc: Doc | null = null, current = 0, zoom = 1, fit = true, editing = false, dirty = false, busy = false, generation = 0;
let selected: Obj | null = null, objects: Obj[] = [], objectPage = -1, objectRotation = 'None';
let left:number[]=[];
let offsets: number[] = [], widths: number[] = [], heights: number[] = [];
const mounted = new Map<number, HTMLElement>();
let pageState=new PageState();
const cache = new Map<string, string>();
let drawing = false, scheduled = false, redraw = false;
let translationOpen=false, translationJob=0, translating=false, activeTranslationJob=0;
let chosenText='', chosenPage=-1, chosenRange:[number,number]=[0,0], translatedView=false;
type TranslationBlock={chars:TextChar[];text:string};
let translationRevision=0,savedTranslationRevision=0;
let translations=new Map<number,{wholePage:boolean;language:string;blocks:TranslationBlock[]}>();
let recognized=new Map<number,PageText>();
let translationCache=new Map<string,string[]>();
let textCache=new Map<number,PageText>();
let skippedTranslationPages=new Set<number>();
let translationErrors=new Map<number,string>();
const translationFonts:Record<string,string>={gothic:'"DalPDFSans"',serif:'"DalPDFSerif"'};
let translationProgressPrefix='';
let evidence:{page:number;chars:TextChar[]}|null=null;
let translationFont='gothic',translationSize=12,translationAutoSize=true;



$('app').innerHTML = `
${readerBar(icon,tool)}
 <div id="workspace" hidden><div id="viewport" tabindex="0" aria-label="PDF 문서"><div id="pages"></div></div><aside id="inspector" hidden><div class="inspector-head"><strong>내용 편집</strong>${tool('close-edit','x','편집 닫기','class="icon-only"')}</div><p class="hint">문서의 텍스트나 이미지를 선택하세요.</p>${tool('add-image','image-plus','이미지 추가')}<div id="object-list"></div><div id="properties"></div></aside><aside id="translation" hidden><div class="inspector-head"><strong>기기 내 번역</strong>${tool('close-translation','x','번역 닫기','class="icon-only"')}</div><p class="hint">문서에서 드래그하거나 문장·문단을 눌러 선택하세요.</p><label>선택 단위<select id="selection-unit"><option value="drag">드래그</option><option value="sentence">문장</option><option value="paragraph">문단</option></select></label><label>번역 언어<select id="translation-language"><option>한국어</option><option>English</option><option>日本語</option><option>简体中文</option></select></label>${tool('translate-selected','text-select','선택 내용 번역','disabled')}${tool('explain-selected','sparkles','선택 내용 쉽게 설명','disabled')}${tool('open-glossary','book-a','번역 용어집·교정')}${tool('translate-page','languages','현재 페이지 번역')}${tool('translate-document','files','문서 전체 번역')}${tool('translate-remaining','play','남은 페이지 이어서 번역','hidden')}${tool('save-translation','download','번역 PDF 저장','disabled')}<details id="translation-typography"><summary>번역문 글꼴·크기</summary><label>글꼴<select id="translation-font"><option value="gothic">Noto Sans KR · 고딕체</option><option value="serif">Noto Serif KR · 명조체</option></select></label><label>글자 크기<select id="translation-size-mode"><option value="auto">문단에 자동 맞춤</option><option value="manual">직접 지정</option></select></label><label>크기 (pt)<input id="translation-font-size" type="number" min="6" max="72" step="1" value="12" disabled></label></details><p id="translation-source-label" class="hint">선택한 내용이 없습니다.</p><details><summary>번역 원문</summary><pre id="translation-source"></pre></details><p id="translation-status" role="status"></p><button id="cancel-translation" hidden>번역 취소</button><details id="translation-errors" hidden><summary>번역하지 못한 페이지</summary><pre id="translation-error-list"></pre></details><pre id="translation-result" aria-label="번역 결과"></pre></aside></div>
 <footer id="statusbar"><span id="status"></span><small id="recovery-status" role="status"></small><span id="page-status"></span></footer>
</main>
<div id="toast" role="status"></div><div id="busy" hidden><div class="spinner"></div><span id="busy-label">처리 중…</span></div><div id="drop" hidden>${icon('file-plus-2')}PDF를 놓아 주세요</div>
<dialog id="split-dialog"><form method="dialog"><h2>PDF 쪼개기</h2><p>새 PDF로 저장할 페이지를 입력하세요.</p><label>페이지 범위<input id="range" placeholder="예: 1-3, 5, 8-10" required></label><small>입력한 순서대로 추출합니다. 원본은 유지됩니다.</small><div class="dialog-actions"><button value="cancel">취소</button><button id="extract" type="button" class="primary">추출하여 저장</button></div></form></dialog>`;
$('app').classList.add('sidebar-collapsed');
bindMenus();
$('welcome-recent').onclick=()=>document.querySelector<HTMLButtonElement>('.header-actions button')?.click();
$('zoom-value').onclick=()=>{fit=false;zoom=1;layout();go(current)};
createIcons({ icons });
accelerationPanel(document.getElementById('translation')!);
const floating=document.createElement('div');floating.id='selection-tools';floating.hidden=true;
floating.innerHTML='<button>복사</button><button>번역</button><button>형광펜</button><button>AI 설명</button>';
$('app').append(floating);
const api = async <T>(request: Record<string, unknown>): Promise<T> => {
 try { return await invoke<T>('pdf', { request }); }
 catch (error) { throw toError(error); }
};
let recoveryRoot:string|null=null;
function newRecovery(){
 const manager=new RecoveryManager(api,1200,text=>{if(manager===recovery){$('recovery-status').textContent=text;if(text.includes('실패'))toast(text)}});
 return manager;
}
let recovery=newRecovery();
const thumbnails=new Thumbnails($('page-list'),page=>api<string>({op:'render',page,width:120}),go,()=>!drawing&&!scheduled&&!busy&&!opening&&!$('app').classList.contains('sidebar-collapsed'),{
 rotate:(page,clockwise)=>mutate({op:'rotate_page',page,clockwise}),
 move:async(from,to)=>{if(await confirmPageRebuild('이동'))await mutate({op:'move_page',from,to});},
 remove:async page=>{if(await confirmPageRebuild('삭제'))await mutate({op:'delete_page',page});},
});
const annotations=annotationTools({
 api,identity:()=>doc,editable:()=>Boolean(doc?.editable),occupied:()=>busy||translating||assistant.running,
 enter:async()=>{assistant.close();closeTranslation();translatedView=false;viewControls();await mode(false);chosenText='';chosenPage=-1;window.getSelection()?.removeAllRanges();layout();},
 mutate:async request=>Boolean(await mutate(request)),
 selection:async()=>{if(translatedView||chosenPage<0||!chosenText.trim()||window.getSelection()?.isCollapsed)return null;const page=chosenPage,data=await pageText(page);return {page,chars:data.chars.slice(...chosenRange)};},toast,
});
const assistant=createAssistant({
 currentPage:()=>current,
 others:()=>[...parked].map(([path,t])=>({path,count:t.count,ocr:(page:number)=>textOf(t.recognized.get(page)?.chars??[])})),
 ocr:page=>textOf(recognized.get(page)?.chars??[]),api,document:()=>doc,selection:()=>({page:chosenPage,text:chosenText}),
 show:async()=>{annotations.reset();if(editing)await mode(false);closeTranslation();layout();go(current);},
 hide:()=>{layout();go(current);},
 select:()=>{translatedView=false;viewControls();void mode(false).then(()=>{translationOpen=true;$('translation').hidden=false;layout();go(current);});},
 evidence:showEvidence,
 external:async(path,page)=>{await pickPDF(path);if(doc&&pathKey(doc.path)===pathKey(path))go(page);},
 askPassword:(path,incorrect)=>askPassword(path.split(/[\\/]/).pop()!,incorrect),
 occupied:()=>translating||busy,controls:translationControls,
 blocks:()=>[...translations].flatMap(([page,t])=>t.blocks.map((b,index)=>({page,index,source:textOf(b.chars),text:b.text,language:t.language}))),
 correct:changes=>{if(changes.length)translationRevision++;for(const c of changes){const block=translations.get(c.page)?.blocks[c.index];if(block)block.text=c.after;}setTranslationView(true);$('translation-result').textContent=translations.get(current)?.blocks.map(b=>b.text).join('\n\n')??'';},
 toast,
});
const checkForUpdates=initializeUpdater({isBusy:()=>busy||opening||translating||assistant.running,hasUnsaved:()=>dirty||translationRevision!==savedTranslationRevision||[...parked.values()].some(t=>t.dirty||t.translationRevision!==t.savedTranslationRevision),setInstalling:value=>{busy=value;$('app').inert=value;},notify:message=>toast(message)});
const appVersion='DalPDF · 0.8.0';
const menuUpdate=$<HTMLButtonElement>('check-update'),welcomeUpdate=$<HTMLButtonElement>('welcome-update');
menuUpdate.title=appVersion;
const updateLabel='v'+appVersion.split(' · ')[1]+' · 업데이트 확인';
welcomeUpdate.textContent=updateLabel;
menuUpdate.onclick=welcomeUpdate.onclick=async()=>{
 menuUpdate.disabled=welcomeUpdate.disabled=true;welcomeUpdate.textContent='업데이트 확인 중…';
 try{await checkForUpdates(true)}
 finally{menuUpdate.disabled=welcomeUpdate.disabled=false;welcomeUpdate.textContent=updateLabel}
};
window.setTimeout(()=>void (prefs.updates?checkForUpdates():Promise.resolve()).then(()=>offerDefaultPdfApp({isBusy:()=>busy||opening||translating||assistant.running,notify:toast})),5000);
window.setInterval(()=>{if(prefs.updates)void checkForUpdates()},6*60*60*1000);
$('assistant-panel').onclick=()=>void assistant.show();
$('explain-selected').onmousedown=e=>e.preventDefault();
$('explain-selected').onclick=()=>void assistant.explain();
$('open-glossary').onclick=()=>void assistant.show('glossary');
async function showEvidence(page:number,quote:string){
 const identity=doc;const data=await pageText(page);if(doc!==identity)return;
 let value='';const indices:number[]=[];
 for(const [i,c] of data.chars.entries())for(const char of c.text){
  if(/\s/u.test(char)){if(value.endsWith(' '))continue;value+=' ';}else value+=char;
  for(let n=0;n<char.length;n++)indices.push(i);
 }
 const needle=quote.replace(/\s+/gu,' ').trim(),start=value.indexOf(needle);
 evidence=start<0?null:{page,chars:data.chars.slice(indices[start],indices[start+needle.length-1]+1)};
 translatedView=false;viewControls();layout();go(page);
 if(start<0)toast('해당 페이지로 이동했습니다. 인용문은 도우미 패널에서 확인하세요.');
}
function evidenceLayer(page:number,el:HTMLElement){
 if(evidence?.page!==page||translatedView)return;
 const layer=document.createElement('div');layer.className='evidence-overlay';layer.setAttribute('aria-label','답변 근거 강조');
 for(const c of evidence.chars){if(!c.text.trim())continue;const mark=document.createElement('span');mark.style.cssText=`left:${c.box[0]*100}%;top:${c.box[1]*100}%;width:${c.box[2]*100}%;height:${c.box[3]*100}%`;layer.append(mark);}
 el.append(layer);
}
let toastTimer:number|undefined;
function toast(text: string) { window.clearTimeout(toastTimer); $('toast').textContent = text; $('toast').classList.add('visible'); toastTimer=window.setTimeout(() => $('toast').classList.remove('visible'), 5000); }
async function task<T>(label: string, work: () => Promise<T>): Promise<T | undefined> {
 if (busy||opening) return;
 busy = true; $('busy').hidden = false; $('busy-label').textContent = label;
 try { return await work(); } catch (e) { toast(errorMessage(e)); return undefined; }
 finally { busy = false; $('busy').hidden = true; thumbnails.schedule(); }
}
async function discard(){
 if(translationRevision!==savedTranslationRevision&&!await ask('저장하지 않은 번역을 버릴까요?'))return false;
 if(!dirty)return true;
 const action=await choice('변경 사항을 저장할까요?',['저장','저장 안 함']);
 if(action===0)return savePDF();
 return action===1;
}
function structureLabels(structure = doc?.structure): string[] {
 const labels: string[] = [];
 if (!structure) return labels;
 if (structure.signatures > 0) labels.push(`디지털 서명 ${structure.signatures}개`);
 if (structure.forms) labels.push('양식');
 if (structure.bookmarks > 0) labels.push(`책갈피 ${structure.bookmarks}개`);
 return labels;
}
// 페이지 변경으로 대상 링크나 서명 유효성이 달라질 수 있습니다.
async function confirmPageRebuild(action: string): Promise<boolean> {
 const labels = structureLabels();
 if (!labels.length) return true;
 return await ask(`이 문서에는 문서 구조(${labels.join(', ')})가 있습니다. 페이지를 ${action}하면 디지털 서명이 무효가 되거나 양식·책갈피의 연결이 달라질 수 있습니다. 계속할까요?`, { title:'DalPDF', kind:'warning' });
}
const selectTab=library(path=>void pickPDF(path),path=>void closeTab(path),place=>void pickPDF(place.path,place));
const closed:string[]=[];
function captureTab(){
 return {count:doc?.pages.length??0,current,zoom,fit,dirty,pageState,translations,recognized,translationCache,textCache,skippedTranslationPages,translationErrors,
  translationRevision,savedTranslationRevision,translatedView,recovery,top:$('viewport').scrollTop,left:$('viewport').scrollLeft,
  status:$('recovery-status').textContent,translationSize,translationAutoSize,translationFont};
}
const parked=new Map<string,ReturnType<typeof captureTab>>();
function refreshTabs(remove?:string){
 selectTab(doc?.path??'',remove,path=>path===doc?.path?dirty:!!parked.get(path)?.dirty);
}
async function closeTab(path:string){
 if(opening||busy||translating||assistant.running)return false;
 if(doc?.path!==path)await pickPDF(path);
 if(!doc||doc.path!==path||!await discard())return false;
 const closing=doc.path;
 busy=true;$('busy').hidden=false;generation++;
 try{
  await recovery.clear();
  await api({op:'close_tab',path:closing});
 }finally{busy=false;$('busy').hidden=true}
 closed.push(closing);if(closed.length>12)closed.shift();
 doc=null;dirty=false;generation++;refreshTabs(closing);
 const next=parked.keys().next().value;
 if(next)await pickPDF(next);
 else{
  resetTranslation();cache.clear();mounted.clear();$('pages').replaceChildren();
  $('workspace').hidden=true;$('toolbar').hidden=true;$('welcome').hidden=false;
  if(!$('app').classList.contains('sidebar-collapsed'))$('sidebar-toggle').click();$('status').textContent='';$('recovery-status').textContent='';
  getCurrentWindow().setTitle('DalPDF').catch(()=>{});
 }
 return true;
}
let opening=false;
let openingQueue=Promise.resolve();
async function showOpenedDocument(result:Doc,restored?:RecoveryManager,movedFrom?:Place){
 clearHits();const tab=parked.get(result.path);parked.delete(result.path);
 if(doc){textCache.clear();parked.set(doc.path,captureTab());}
 const last=movedFrom?.page??places().find(p=>pathKey(p.path)===pathKey(result.path))?.page??0;
 translations=tab?.translations??new Map();recognized=tab?.recognized??new Map();translationCache=tab?.translationCache??new Map();
 textCache=tab?.textCache??new Map();translationErrors=tab?.translationErrors??new Map();skippedTranslationPages=tab?.skippedTranslationPages??new Set();
 recovery=restored??tab?.recovery??newRecovery();
 if(!restored&&!tab)recovery.setDir(recoveryRoot?recoveryRoot+'/tab-'+crypto.randomUUID():null);
 $('recovery-status').textContent=tab?.status??'';
 floating.hidden=true;assistant.close();assistant.reset();annotations.resetDocument();evidence=null;chosenText='';chosenPage=-1;
 translationOpen=false;$('translation').hidden=true;
 translationRevision=tab?.translationRevision??0;savedTranslationRevision=tab?.savedTranslationRevision??0;
 translatedView=tab?.translatedView??false;
 translationSize=tab?.translationSize??12;translationAutoSize=tab?.translationAutoSize??true;translationFont=tab?.translationFont??'gothic';
 $<HTMLSelectElement>('translation-font').value=translationFont;$<HTMLInputElement>('translation-font-size').value=String(translationSize);
 $<HTMLSelectElement>('translation-size-mode').value=translationAutoSize?'auto':'manual';
 for(const id of ['translation-source','translation-result','translation-status'])$(id).textContent='';
 pageState=tab?.pageState??new PageState();doc=result;current=tab?.current??Math.min(last,result.pages.length-1);
 if(movedFrom)remember(result.path,current,movedFrom);
 $('translation-source-label').textContent='선택한 내용이 없습니다.';
 $('translation-result').textContent=translations.get(current)?.blocks.map(b=>b.text).join('\n\n')??'';
 zoom=tab?.zoom??(prefs.zoom||1);fit=tab?.fit??!prefs.zoom;dirty=tab?.dirty??false;
 editing=false;selected=null;objectPage=-1;objectRotation='None';cache.clear();
 $('welcome').hidden=true;$('workspace').hidden=false;$('toolbar').hidden=false;$('inspector').hidden=true;
 viewControls();translationControls();update();layout();
 $('viewport').scrollTop=tab?.top??Math.max(0,offsets[current]-20);$('viewport').scrollLeft=tab?.left??(prefs.mode==='horizontal'?left[current]-widths[current]/2-36:$('viewport').scrollLeft);
 schedule();
}
const pdfFilters=[{name:'PDF',extensions:['pdf']}];
function pickPDF(input?:string|string[],recent?:Place):Promise<void>{
 // A second drop or OS open event can arrive while the password dialog is up.
 openingQueue=openingQueue.then(()=>openBatch(input,recent)).catch(error=>toast(errorMessage(error)));
 return openingQueue;
}
async function openBatch(input?:string|string[],recent?:Place){
 if(busy||translating||assistant.running){toast('현재 작업을 마친 뒤 다시 열어 주세요.');return}
 opening=true;$('app').setAttribute('aria-busy','true');
 try{
  const selected=input??await open({filters:pdfFilters,multiple:true});
  if(!selected)return;
  const files=typeof selected==='string'?[selected]:pdfPaths(selected);
  let skipped=0,failed=0,firstError='';
  for(const [index,path] of files.entries()){
   if(doc&&dirty&&pathKey(doc.path)!==pathKey(path)){
    try{await recovery.flush()}catch{
     recovery.schedule();toast('복구본을 기록하지 못했습니다. 저장 후 다시 시도하세요.');return;
    }
   }
   $('busy-label').textContent=files.length>1?'PDF를 여는 중… '+(index+1)+' / '+files.length:'PDF를 여는 중…';
   try{
    if(!await openOne(path))skipped++;
   }catch(error){
    if(recent&&toError(error).code==='file_not_found'){
     await locateRecent(recent);return;
    }
    failed++;
    firstError||=errorMessage(error);
   }
  }
  if(files.length===1&&failed)toast(firstError);
  else if(files.length>1&&(failed||skipped)){
   const summary=[(files.length-failed-skipped)+'개 열림'];
   if(skipped)summary.push(skipped+'개 취소');
   if(failed)summary.push(failed+'개 실패');
   toast(summary.join(' · ')+(firstError?'\n'+firstError:''));
  }
 }finally{
  opening=false;$('app').removeAttribute('aria-busy');schedule();thumbnails.schedule();
 }
}
async function openOne(path:string,movedFrom?:Place):Promise<boolean>{
 const id=pathKey(path);
 if(doc&&pathKey(doc.path)===id){
  if(movedFrom)remember(doc.path,current,movedFrom);
  return true;
 }
 const existing=[...parked.keys()].find(other=>pathKey(other)===id);
 let password:string|undefined;
 generation++;
 for(;;){
  let result:Doc;
  busy=true;$('busy').hidden=false;
  try{
   result=await api<Doc>(existing?{op:'switch_tab',path:existing}:{op:'open',path,password});
  }catch(error){
   const {code}=toError(error);
   if(code!=='password_required'&&code!=='password_incorrect')throw error;
   busy=false;$('busy').hidden=true;
   const entered=await askPassword(path.split(/[\\/]/).pop()!,code==='password_incorrect');
   if(entered===null)return false;
   password=entered;
   continue;
  }finally{busy=false;$('busy').hidden=true}
  await showOpenedDocument(result,undefined,movedFrom);
  return true;
 }
}
async function locateRecent(place:Place){
 const body=document.createElement('p');
 body.className='missing-path';
 body.textContent=place.path+'\n\n파일을 옮겼다면 새 위치에서 같은 PDF를 선택하세요. 마지막으로 읽은 쪽과 고정 상태를 이어갑니다.';
 const action=await choice('파일을 찾을 수 없습니다',['새 위치 선택','목록에서 제거'],body);
 if(action===1){forget(place.path);return}
 if(action!==0)return;
 const replacement=await open({title:'이동한 PDF 선택',filters:pdfFilters,multiple:false});
 if(typeof replacement==='string')await openOne(replacement,place);
}
function update() {
 if (!doc) return;
 refreshTabs();
 $('filename').textContent = doc.path.split(/[\\/]/).pop()! + (dirty ? ' •' : '');
 const structure = structureLabels();
 $('filemeta').textContent = `${doc.pages.length.toLocaleString()}페이지 · ${doc.editable ? '원본 개체 편집 가능' : '읽기 전용'}${doc.encrypted ? ' · 암호 유지' : ''}${structure.length ? ` · ${structure.join(' · ')}` : ''}`;
 getCurrentWindow().setTitle(`${dirty ? '• ' : ''}${doc.path.split(/[\\/]/).pop()} — DalPDF`).catch(()=>{});
 for (const id of ['save','print','split','merge','jump','work-tools']) ($<HTMLButtonElement>(id)).disabled = false;
 $<HTMLButtonElement>('add-blank-page').disabled = !doc.editable;
 $<HTMLButtonElement>('edit').disabled = !doc.editable;
 $<HTMLButtonElement>('highlight').disabled=!doc.editable;$<HTMLButtonElement>('add-note').disabled=!doc.editable;
 $<HTMLButtonElement>('undo').disabled = !doc.undo; $<HTMLButtonElement>('redo').disabled = !doc.redo;
 $('count').textContent = `/ ${doc.pages.length}`; $<HTMLInputElement>('jump').max = String(doc.pages.length);
 $('edit').classList.toggle('active',editing); $('read').classList.toggle('active',!editing);
 $('mode-label').textContent = editing ? '개체 선택 · 원본 편집' : '연속 스크롤';
 $('status').textContent = dirty ? '저장하지 않은 변경 사항' : '';
 pageStatus();
}
function pageStatus() {
 if (!doc) return;
 if(document.activeElement!==$('jump'))$<HTMLInputElement>('jump').value=String(current+1);
 $<HTMLButtonElement>('previous-page').disabled=current===0;$<HTMLButtonElement>('next-page').disabled=current===doc.pages.length-1;
 $('page-status').textContent='';
 if(widths[current])$('zoom-value').textContent=`${Math.round(widths[current]/doc.pages[current].width*100)}%`;
 remember(doc.path,current);thumbnails.update(doc,current);
}
function layout(preserve=false) {
 floating.hidden=true;
 if (!doc) return;
 generation++;
 if(!preserve){mounted.clear();$('pages').replaceChildren();}
 const dimensions=readingLayout(doc.pages,$('viewport').clientWidth/(1-Number($('viewport').dataset.margin??0)/50),fit?null:zoom,prefs.mode,current);left=dimensions.left;
 ({offsets, widths, heights} = dimensions);
 $('zoom-value').textContent=`${Math.round(widths[current]/doc.pages[current].width*100)}%`;
 $('pages').style.height=`${dimensions.height}px`; $('pages').style.width=`${dimensions.width}px`;
 if(fit)$('viewport').scrollLeft=prefs.mode==='horizontal'?left[current]-widths[current]/2-36:(dimensions.width-$('viewport').clientWidth)/2;
 if(preserve)for(const [n,el] of mounted){el.style.left=left[n]+'px';resizePage(el,offsets[n],widths[n],heights[n]);}
 schedule();
}
function visibleRange() {
 if(prefs.mode==='single')return {first:current,last:current};
 if(prefs.mode==='horizontal'){
  const x=$('viewport').scrollLeft,w=$('viewport').clientWidth;
  let first=left.findIndex((v,i)=>v+widths[i]/2>x);if(first<0)first=left.length-1;
  let last=first;while(last+1<left.length&&left[last+1]-widths[last+1]/2<x+w)last++;
  return {first,last};
 }
 const top=$('viewport').scrollTop, bottom=top+$('viewport').clientHeight;
 let low=0,high=offsets.length;
 while(low<high) {const mid=(low+high)>>1;if(offsets[mid]+(prefs.mode==='spread'?Math.max(heights[mid],heights[mid^1]??0):heights[mid])<top)low=mid+1;else high=mid;}
 const first=Math.min(low,offsets.length-1); let last=first;
 while(last+1<offsets.length && offsets[last+1]<bottom)last++;
 return {first,last};
}
function schedule() { if(!scheduled){scheduled=true;requestAnimationFrame(()=>{scheduled=false;void draw();});} }
async function draw() {
 if (!doc||opening) return;
 if (drawing) { redraw=true; return; }
 drawing=true;const gen=generation;
 try {
  const {first,last}=visibleRange();
  let active=prefs.mode==='horizontal'?activePage(left.map((x,i)=>x-widths[i]/2),widths,$('viewport').scrollLeft,$('viewport').clientWidth,first,last):activePage(offsets,heights,$('viewport').scrollTop,$('viewport').clientHeight,first,last);
  if(prefs.mode==='spread'&&Math.floor(active/2)===Math.floor(current/2))active=current;
  if(current!==active){current=active;pageStatus();if(editing)void loadObjects();}
  const pad=prefs.mode==='single'?0:1,from=Math.max(0,first-pad),to=Math.min(doc.pages.length-1,last+pad);
  for(const [n,el] of mounted) if(n<from||n>to){el.remove();mounted.delete(n);}
  const order=Array.from({length:to-from+1},(_,i)=>i+from).sort((a,b)=>Number(a<first||a>last)-Number(b<first||b>last)||Math.abs(a-current)-Math.abs(b-current));
  for(const n of order){
   if(gen!==generation||redraw)break;
   let el=mounted.get(n);
   if(!el){el=document.createElement('div');el.className='pdf-page';el.dataset.page=String(n);el.style.cssText=`left:${left[n]}px;top:${offsets[n]}px;width:${widths[n]}px;height:${heights[n]}px`;el.innerHTML=`<span class="page-loading">${n+1}</span>`;mounted.set(n,el);$('pages').append(el);}
   const width=Math.min(2600,Math.max(1,Math.floor(Math.sqrt(5000000*widths[n]/heights[n]))),Math.round(widths[n]*Math.min(devicePixelRatio,2)));
   const key=`${doc.revision}:${n}:${width}`;
   if(el.dataset.key===key)continue;
   const data=cache.get(key)??await api<string>({op:'render',page:n,width});
   if(gen!==generation)break;
   cache.set(key,data);while(cache.size>8 || (cache.size>1 && [...cache.values()].reduce((n,s)=>n+s.length*2,0)>64*1024*1024))cache.delete(cache.keys().next().value!);
   const img=document.createElement('img');img.alt=`${n+1}페이지`;img.draggable=false;img.src=data;
   const surface=document.createElement('div');surface.className='page-render';surface.append(img);el.append(surface);
   try{
    await img.decode();
    if(gen!==generation)break;
    if(translatedView&&translations.has(n))await translatedLayer(n,surface,img,width,gen);
    else if(!editing&&annotations.mode!=='note')await textLayer(n,surface,gen);
    if(!editing&&!translatedView)await annotations.layer(n,surface,()=>gen===generation);
    await img.decode();
    if(gen!==generation)break;
    el.replaceChildren(...surface.childNodes);el.dataset.key=key;
   }finally{surface.remove();}
   if(editing&&n===objectPage)overlay();
   evidenceLayer(n,el);paintHits(n,el);
   if(scrollHit===hits[hit]&&scrollHit?.page===n){el.querySelector('.target-hit')?.scrollIntoView({block:'center',inline:'nearest'});scrollHit=undefined}
   const range=visibleRange();if(n<range.first-1||n>range.last+1){schedule();break;}
  }
 }catch(e){if(gen===generation)toast(errorMessage(e));}finally{drawing=false;if(gen!==generation||redraw){redraw=false;schedule();}else thumbnails.schedule();}
}
function go(n:number){if(!doc)return;scrollHit=undefined;current=Math.max(0,Math.min(doc.pages.length-1,n));if(prefs.mode==='single')layout();
 if(prefs.mode==='horizontal')$('viewport').scrollLeft=left[current]-widths[current]/2-36;
 $('viewport').scrollTop=offsets[current]-20;pageStatus();schedule();if(editing)void loadObjects();}
function escapeHTML(s:string){const d=document.createElement('div');d.textContent=s;return d.innerHTML;}
async function loadObjects() {
 if(!doc||!editing)return;
 const n=current,currentDoc=doc;
 try{
  const result=await api<{objects:Obj[];rotation:string}>({op:'objects',page:n});
  // 개체 좌표는 화면 배율과 무관하므로 문서·페이지·편집 모드가 바뀐 응답만 버립니다.
  if(n!==current||currentDoc!==doc||!editing)return;
  objects=result.objects;objectPage=n;objectRotation=result.rotation;selected=null;
  $('properties').replaceChildren();
  $('object-list').innerHTML=`<div class="side-label">${n+1}페이지 · ${objects.length}개 개체</div>`;
  for(const o of objects){const b=document.createElement('button');b.className='object-item';b.textContent=o.kind==='text'?o.text||'텍스트':o.kind==='image'?'이미지':'그룹 개체 (읽기 전용)';b.title=o.font??o.kind;b.disabled=o.kind==='group';b.onclick=()=>select(o);$('object-list').append(b);}
  if(!objects.length)$('object-list').innerHTML+='<p class="hint">직접 편집할 텍스트·이미지 개체가 없습니다. 스캔 문서의 글자는 이미지에 포함되어 있습니다.</p>';
  overlay();
 }catch(e){toast(errorMessage(e));}
}
function overlay(){
 for(const el of mounted.values())el.querySelector('.object-overlay')?.remove();
 const el=mounted.get(objectPage);if(!el||!editing||!doc)return;
 const layer=document.createElement('div');layer.className='object-overlay';
 for(const o of objects){if(o.kind==='group')continue;const b=document.createElement('button');b.className=`object-box ${selected?.index===o.index?'selected':''}`;b.title=o.kind==='text'?o.text??'텍스트':'이미지';b.style.cssText=`left:${100*o.display[0]}%;top:${100*o.display[1]}%;width:${100*o.display[2]}%;height:${100*o.display[3]}%`;b.onclick=()=>select(o);
  if(o.kind==='image'){
   const page=objectPage,gen=generation,rotation=objectRotation,size=doc.pages[page];
   bindImageDrag(b,el,()=>{
    if(busy||gen!==generation||!editing)return false;
    select(o,false);for(const button of layer.children)button.classList.toggle('selected',button===b);return true;
   },(dx,dy)=>{
    if(gen!==generation||!editing)return;
    const position=imageDragPosition(o.x,o.y,dx*size.width,dy*size.height,rotation);
    void mutate({op:'transform',page,index:o.index,...position,width:o.width,height:o.height});
   });
  }
  layer.append(b);}
 el.append(layer);
}
function select(o:Obj,refreshOverlay=true){
 let fontPath: string | null = null;
 selected=o;if(refreshOverlay)overlay();
 $('properties').innerHTML=`<div class="side-label">${o.kind==='text'?'텍스트':'이미지'} 편집</div>${o.kind==='text'?`<label>내용<textarea id="text-value" rows="5">${escapeHTML(o.text??'')}</textarea></label><small class="hint">${escapeHTML(o.font??'원본 글꼴')} · 원본 글꼴 유지</small>${tool('font-file','type','대체 글꼴 선택 (TTF)')}${tool('apply-text','check','텍스트 적용')}`:`${tool('replace-image','image','이미지 교체')}${tool('rotate-image','rotate-cw','이미지 90° 회전')}`}
 <div class="property-grid">${[['x','X',o.x],['y','Y',o.y],['width','너비',o.width],['height','높이',o.height]].map(([id,label,value])=>`<label>${label} (pt)<input id="obj-${id}" type="number" step="0.1" value="${Number(value).toFixed(1)}"></label>`).join('')}</div>${o.kind==='image'?'<label><input type="checkbox" id="keep-ratio" checked> 가로세로 비율 유지</label>':''}${tool('apply-bounds','move','위치·크기 적용')}
 ${o.kind==='image'&&o.pixels?`<details><summary>이미지 자르기</summary><small>원본 ${o.pixels[0]} × ${o.pixels[1]} px</small><div class="property-grid">${[['left',0],['top',0],['width',o.pixels[0]],['height',o.pixels[1]]].map(([k,v])=>`<label>${({left:"왼쪽",top:"위쪽",width:"너비",height:"높이"} as Record<string,string>)[k]} (px)<input id="crop-${k}" type="number" min="0" value="${v}"></label>`).join('')}</div>${tool('crop-image','crop','자르기 적용')}</details>`:''}
 ${tool('delete-object','trash-2','개체 삭제','class="danger"')}`;
 createIcons({icons});
 if(o.kind==='image'&&o.width>0&&o.height>0){
  const w=$<HTMLInputElement>('obj-width'),h=$<HTMLInputElement>('obj-height');
  w.oninput=()=>{if($<HTMLInputElement>('keep-ratio').checked)h.value=(Number(w.value)*o.height/o.width).toFixed(1)};
  h.oninput=()=>{if($<HTMLInputElement>('keep-ratio').checked)w.value=(Number(h.value)*o.width/o.height).toFixed(1)};
 }
 const number=(id:string)=>Number($<HTMLInputElement>(id).value);
 $('apply-text')?.addEventListener('click',()=>mutate({op:'text',page:objectPage,index:o.index,text:$<HTMLTextAreaElement>('text-value').value,font_path:fontPath}));
 $('font-file')?.addEventListener('click',async()=>{const path=await open({filters:[{name:'TrueType 글꼴',extensions:['ttf']}],multiple:false});if(typeof path==='string'){fontPath=path;$('font-file').textContent=path.split(/[\\/]/).pop()!;}});
 $('replace-image')?.addEventListener('click',()=>chooseImage(o.index));
 $('rotate-image')?.addEventListener('click',()=>mutate({op:'rotate_image',page:objectPage,index:o.index}));
 $('crop-image')?.addEventListener('click',()=>mutate({op:'crop_image',page:objectPage,index:o.index,left:number('crop-left'),top:number('crop-top'),width:number('crop-width'),height:number('crop-height')}));
 $('apply-bounds').onclick=()=>mutate({op:'transform',page:objectPage,index:o.index,x:number('obj-x'),y:number('obj-y'),width:number('obj-width'),height:number('obj-height')});
 $('delete-object').onclick=()=>mutate({op:'delete',page:objectPage,index:o.index});
}
async function applyEditedDocument(updated:Doc,request:Record<string,unknown>){
 pageState.change(request,doc!.pages.length,updated.pages.length,[translations,recognized,translationErrors,skippedTranslationPages]);
 textCache.clear();assistant.reset();evidence=null;chosenText='';chosenPage=-1;
 if(!translations.size){translatedView=false;translationRevision=savedTranslationRevision=0;}
 else if(!String(request.op).includes('annotation')&&!['add_note','add_highlight'].includes(String(request.op)))translationRevision++;
 clearHits();doc=updated;dirty=true;cache.clear();viewControls();translationControls();
 $('translation-result').textContent=translations.get(current)?.blocks.map(b=>b.text).join('\n')??'';
 recovery.schedule();
 current=Math.max(0,Math.min(current,doc.pages.length-1));
 update();const scroll=$('viewport').scrollTop;layout();$('viewport').scrollTop=scroll;await draw();if(editing)await loadObjects();
}
async function mutate(request:Record<string,unknown>){
 if(!['move_page','delete_page','insert_blank_page'].includes(String(request.op))&&doc?.structure?.signatures&&!dirty&&!await ask('편집 시 디지털 서명이 무효가 될 수 있습니다. 계속할까요?'))return;
 return await task('PDF 내용을 적용하는 중…',async()=>{
  const updated=await api<Doc>(request);await applyEditedDocument(updated,request);return true;
 });
}
async function mergePDFs(paths:string[]){
 if(busy)return;
 if(doc?.structure?.signatures&&!await ask('병합 시 디지털 서명이 무효가 될 수 있습니다. 계속할까요?'))return;
 try{
  const passwords=new Map<string,string>();
  for(;;){
   let updated:Doc|undefined, failure:unknown;
   busy=true;$('busy').hidden=false;$('busy-label').textContent='PDF를 합치는 중…';
   try{ updated=await api<Doc>({op:'merge',paths,passwords:paths.map(path=>passwords.get(path)??null)}); }
   catch(e){ failure=e; }
   finally{ busy=false;$('busy').hidden=true; }
   if(updated){ await applyEditedDocument(updated,{op:'merge'}); return; }
   const error=toError(failure);
   if(error.code==='password_required'||error.code==='password_incorrect'){
    if(!error.path){ toast(error.message); return; }
    const entered=await askPassword(error.path.split(/[\\/]/).pop()!,error.code==='password_incorrect');
    if(entered===null)return;
    passwords.set(error.path,entered);
    continue;
   }
   toast(errorMessage(error));return;
  }
 } finally { thumbnails.schedule(); }
}
async function chooseImage(index?:number){const path=await open({filters:[{name:'이미지',extensions:['png','jpg','jpeg','webp']}],multiple:false});if(typeof path==='string')await mutate({op:'image',page:current,index:index??null,path});}
async function mode(value:boolean){annotations.reset();if(value){assistant.close();closeTranslation();translatedView=false;viewControls();}editing=value;selected=null;$('inspector').hidden=!value;update();layout();go(current);if(value)await loadObjects();}
async function savePDF(asCopy=false){
 if(!doc||busy)return false;
 if(doc.structure?.signatures)asCopy=true;
 const path=asCopy?await save({defaultPath:doc.path.replace(/\.pdf$/i,'-편집.pdf'),filters:[{name:'PDF',extensions:['pdf']}]}):doc.path;
 if(!path)return false;
 if(parked.has(path)){toast('다른 탭에서 사용 중인 파일입니다.');return false;}
 if(doc.structure?.signatures&&path.toLowerCase()===doc.path.toLowerCase()){toast('서명 원본과 다른 이름으로 저장하세요.');return false;}
 return !!await task('PDF를 저장하고 확인하는 중…',async()=>{
  const previous=doc!.path;
  doc=await api<Doc>(prefs.keep===5&&!prefs.days&&!prefs.mib?{op:'save',path}:{op:'save_managed',path,keep:prefs.keep,days:prefs.days,mib:prefs.mib});
  dirty=false;refreshTabs(previous===path?undefined:previous);await recovery.clear();$('recovery-status').textContent='';
  update();layout();await draw();toast(doc.encrypted?'원래 암호를 유지해 저장했습니다.':'저장했습니다.');return true;
 });
}
$('sidebar-toggle').onclick=()=>{
 const hidden=$('app').classList.toggle('sidebar-collapsed');
 const button=$('sidebar-toggle');
 const label=hidden?'사이드바 펼치기':'사이드바 숨기기';
 button.setAttribute('aria-expanded',String(!hidden));button.title=label;button.ariaLabel=label;
 button.innerHTML=icon(hidden?'panel-left-open':'panel-left-close')+`<span>${label}</span>`;
 createIcons({icons});if(!hidden)thumbnails.schedule();
};
$('open').onclick=()=>pickPDF();$('welcome-open').onclick=()=>pickPDF();$('read').onclick=()=>mode(false);$('edit').onclick=()=>mode(true);$('close-edit').onclick=()=>mode(false);
const printDocument=printAction({
 available:()=>Boolean(doc),occupied:()=>busy||translating||assistant.running,
 lock:value=>{busy=value;$('app').inert=value;$('busy').hidden=!value;if(value)$('busy-label').textContent='인쇄 대화상자를 준비하는 중…';else thumbnails.schedule();},
 request:async()=>({current_page:current,translation:translatedView?await translationPayload():null}),
 print:request=>invoke<boolean>('print_document',{request}),notify:toast,
});
$('print').onclick=printDocument;
$('save').onclick=()=>savePDF(true);$('undo').onclick=()=>mutate({op:'undo'});$('redo').onclick=()=>mutate({op:'redo'});
$('add-image').onclick=()=>chooseImage();
$('split').onclick=()=>{$<HTMLInputElement>('range').value=String(current+1);$<HTMLDialogElement>('split-dialog').showModal();};
$('extract').onclick=async()=>{if(!doc)return;const pages=$<HTMLInputElement>('range').value;const path=await save({defaultPath:'추출.pdf',filters:[{name:'PDF',extensions:['pdf']}]});if(path){$<HTMLDialogElement>('split-dialog').close();await task('페이지를 추출하는 중…',async()=>{if(!await exportPdf({op:'extract',pages,path},!!doc?.encrypted))return;toast('선택한 페이지를 새 PDF로 저장했습니다.');});}};
$('merge').onclick=async()=>{const paths=await open({multiple:true,filters:[{name:'PDF',extensions:['pdf']}]});if(Array.isArray(paths)&&paths.length)await mergePDFs(paths);};
$('add-blank-page').onclick=async()=>{if(doc?.editable&&await confirmPageRebuild('추가'))void mutate({op:'insert_blank_page',index:current+1});};
$('jump-form').onsubmit=e=>{e.preventDefault();const value=Number($<HTMLInputElement>('jump').value);if(Number.isInteger(value)&&value>0){go(value-1);$<HTMLInputElement>('jump').value=String(current+1);}};
$('previous-page').onclick=()=>go(current-1);$('next-page').onclick=()=>go(current+1);
function scale(delta:number){if(!doc)return;const viewport=$('viewport');zoomAt(Math.max(.25,Math.min(3,widths[current]/doc.pages[current].width+delta)),viewport.clientWidth/2,viewport.clientHeight/2);}
$('zoom-in').onclick=()=>scale(.15);$('zoom-out').onclick=()=>scale(-.15);$('fit').onclick=()=>{fit=true;layout(true);go(current);};
$('viewport').onscroll=()=>{floating.hidden=true;schedule()};
function zoomAt(next:number,x:number,y:number){
 if(!doc)return;
 const viewport=$('viewport'),pages=$('pages'),documentY=viewport.scrollTop+y;
 let page=offsets.findIndex((top,n)=>top+heights[n]>=documentY);
 if(page<0)page=offsets.length-1;
 if(prefs.mode!=='continuous')page=current;
 const previous=widths[page]/doc.pages[page].width;
 if(next===previous)return;
 // 마우스 아래의 PDF 좌표를 확대 전후 같은 화면 위치에 유지합니다.
 const anchorX=(viewport.scrollLeft+x-left[page])/previous;
 const anchorY=(documentY-offsets[page])/previous;
 fit=false;zoom=next;layout(true);
 viewport.scrollLeft=left[page]+anchorX*next-x;
 viewport.scrollTop=offsets[page]+anchorY*next-y;
 schedule();
}
$('viewport').addEventListener('wheel',e=>{
 if(!e.ctrlKey||!doc){
  if(doc&&prefs.mode==='horizontal'&&Math.abs(e.deltaY)>Math.abs(e.deltaX)&&$('viewport').scrollHeight<=$('viewport').clientHeight){e.preventDefault();$('viewport').scrollLeft+=e.deltaY}
  return;
 }
 e.preventDefault();
 if(busy||!e.deltaY)return;
 const viewport=$('viewport'),rect=viewport.getBoundingClientRect();
 zoomAt(wheelZoom(widths[current]/doc.pages[current].width,e.deltaY,e.deltaMode,viewport.clientHeight),e.clientX-rect.left,e.clientY-rect.top);
},{passive:false});
new ResizeObserver(()=>{
 if(!doc||!heights[current])return;
 const relative=($('viewport').scrollTop-offsets[current])/heights[current];
 layout(true);$('viewport').scrollTop=offsets[current]+relative*heights[current];schedule();
}).observe($('viewport'));
window.addEventListener('keydown',e=>{if(document.querySelector('dialog[open]'))return;if(isPrintShortcut(e)){e.preventDefault();void printDocument();return;}if(busy||opening){if(e.metaKey||e.ctrlKey)e.preventDefault();return;}if(e.metaKey||e.ctrlKey){if(e.key==='Tab'){
 const tabs=[...document.querySelectorAll<HTMLButtonElement>('#doc-tabs button[aria-current]')];
 if(tabs.length>1){e.preventDefault();const i=tabs.findIndex(b=>b.ariaCurrent==='true');tabs[(i+tabs.length+(e.shiftKey?-1:1))%tabs.length].click();}
 }if(e.key==='o'){e.preventDefault();void pickPDF();}if(e.key.toLowerCase()==='s'){e.preventDefault();void savePDF(e.shiftKey);}if(e.key==='f'&&doc){e.preventDefault();if($('find-menu').hidden)$('find').click();$<HTMLInputElement>('search').select();}if(e.key==='z'&&doc&&!(e.target instanceof HTMLInputElement||e.target instanceof HTMLTextAreaElement)){e.preventDefault();void mutate({op:e.shiftKey?'redo':'undo'});}}});
getCurrentWindow().onDragDropEvent(e=>{if(e.payload.type==='over'||e.payload.type==='enter')$('drop').hidden=false;else $('drop').hidden=true;if(e.payload.type==='drop')void pickPDF(e.payload.paths);});
function sessionTabs(){
 return [...document.querySelectorAll<HTMLButtonElement>('#doc-tabs [aria-current]')].map(b=>b.title);
}
function rememberTabs(){
 try{
  if(!prefs.restore)localStorage.removeItem('dalpdf.tabs');
  else localStorage.setItem('dalpdf.tabs',JSON.stringify({paths:sessionTabs(),active:doc?.path}));
 }catch{/* storage unavailable */}
}
async function saveGroup(exit:boolean){
 if(!doc||busy||translating||assistant.running||opening)return false;
 const initial=doc.path,body=document.createElement('div');body.className='preferences';
 const rows:{path:string,translation:boolean,box:HTMLInputElement}[]=[];
 function add(path:string,translation:boolean){
  const box=document.createElement('input'),label=document.createElement('label');
  box.type='checkbox';box.checked=true;label.title=path;
  label.append(box,document.createTextNode((translation?'번역 · ':'PDF · ')+path));body.append(label);
  rows.push({path,translation,box});
 }
 for(const path of sessionTabs()){
  const state=path===initial?captureTab():parked.get(path);
  if(!state)continue;
  if(state.translationRevision!==state.savedTranslationRevision)add(path,true);
  if(state.dirty)add(path,false);
 }
 if(rows.length){
  if(exit)body.append('선택하지 않은 변경 사항은 폐기됩니다.');
  if(await choice('저장할 문서 선택',[exit?'선택 저장 후 종료':'선택 저장'],body)!==0)return false;
  for(const row of rows){
   if(!row.box.checked)continue;
   if(doc.path!==row.path)await pickPDF(row.path);
   if(doc.path!==row.path)return false;
   if(row.translation){await saveTranslatedPDF();if(savedTranslationRevision!==translationRevision)return false}
   else if(!await savePDF())return false;
  }
  if(parked.has(initial))await pickPDF(initial);
 }else if(!exit)toast('모든 문서가 저장되어 있습니다.');
 return true;
}
$('save-all').onclick=()=>void saveGroup(false);
getCurrentWindow().onCloseRequested(async e=>{
 if(busy||opening){e.preventDefault();return;}
 if(!doc){rememberTabs();return;}
 e.preventDefault();
 if(document.querySelector('dialog[open]')||!await saveGroup(true))return;
 rememberTabs();
 busy=true;
 try{for(const t of [...parked.values(),captureTab()])await t.recovery.clear()}finally{busy=false}
 await getCurrentWindow().destroy();
});
window.addEventListener('unhandledrejection',e=>{e.preventDefault();void message(errorMessage(e.reason),{title:'DalPDF',kind:'error'});});

async function openPending(){
 const paths=await invoke<string[]>('pending_files');
 if(paths.length)await pickPDF(paths);
 return paths.length>0;
}
async function restoreRecovery(recovery:RecoveryManager){
 if(!recovery.available)return false;
 const info=await recovery.status();if(!info)return false;
 const name=info.original_path.split(/[\\/]/).pop()||info.original_path;
 const saved=new Date(info.saved_at*1000).toLocaleString('ko-KR');
 if(!await ask(`저장하지 않은 편집본이 있습니다.\n${name} (${info.pages}페이지, ${saved})\n복구할까요?`,{title:'DalPDF 복구',kind:'warning'})){await recovery.clear();return false;}
 let password:string|undefined;
 for(;;){
  busy=true;$('busy').hidden=false;$('busy-label').textContent='편집본을 복구하는 중…';
  let result:Doc|undefined,failure:unknown;
  try{result=await recovery.open(password) as Doc;}catch(error){failure=error;}finally{busy=false;$('busy').hidden=true;}
  if(result){await showOpenedDocument(result,recovery);dirty=true;update();$('status').textContent='복구한 편집본입니다. 저장하지 않은 변경 사항이 있습니다.';toast('저장하지 않은 편집본을 복구했습니다. 저장해 주세요.');return true;}
  const error=toError(failure);
  if(error.code!=='password_required'&&error.code!=='password_incorrect'){await recovery.clear();toast(errorMessage(error));return false;}
  const entered=await askPassword(name,error.code==='password_incorrect');
  if(entered===null){toast('복구본을 유지했습니다.');return true;}
  password=entered;
 }
}
const recoveryReady=invoke<string|null>('recovery_dir').then(dir=>{recoveryRoot=dir;recovery.setDir(dir)}).catch(()=>{});
void recoveryReady.then(async()=>{const root=recovery;
 await restoreRecovery(root);
 if(recoveryRoot){
  const dirs=await api<string[]>({op:'recovery_folders',dir:recoveryRoot}).catch(()=>[]);
  for(const dir of dirs){const manager=newRecovery();manager.setDir(dir);await restoreRecovery(manager);}
 }
 await listen('open-document',()=>{void openPending().catch(error=>toast(errorMessage(error)))});
 const requested=await openPending();
 if(prefs.restore&&!doc&&!requested){
  const session=JSON.parse(localStorage.getItem('dalpdf.tabs')??'null');
  if(Array.isArray(session?.paths))await pickPDF(session.paths);
  if(parked.has(session?.active))await pickPDF(session.active);
 }}).catch(error=>toast(errorMessage(error)));
// ui-smoke 테스트 빌드에서만 WebView2 자동화용 테스트 API를 노출합니다.
void invoke<boolean>('ui_test_enabled').then(enabled=>{
 if(enabled)window.__dalpdfTest={
  openTab:pickPDF,
  smokeTools:async path=>{
   const {recognize}=await import('./recognition');
   const {flatten,mark,canvasFor}=await import('./output');
   const canvas=document.createElement('canvas');canvas.width=900;canvas.height=240;
   const c=canvas.getContext('2d')!;c.fillStyle='white';c.fillRect(0,0,900,240);c.fillStyle='black';c.font='bold 90px Arial';c.fillText('HELLO WORLD',45,150);
   const source={current:0,pages:[{width:450,height:120}],render:async()=>canvas.toDataURL(),text:async()=>({chars:[]}),bytes:async()=>new Uint8Array()};
   const map=await recognize(source,'eng',[0],()=>{});
   const redacted=await flatten(source,144,1,{x:0,y:0,w:.5,h:1},url=>canvas.dataset.mask=url);
   const masked=await canvasFor(canvas.dataset.mask!);
   if(!redacted.length||masked.getContext('2d')!.getImageData(5,5,1,1).data[0]!==0)throw Error('영역 삭제 실패');
   const ttf=new Uint8Array(await (await fetch('/fonts/sans.ttf')).arrayBuffer());
   const bytes=await mark(await flatten(source,144,.9),{ocr:map},0,ttf);
   const stamp=decode(canvas.toDataURL().split(',')[1]);
   const stamped=await mark(redacted,{stamp,rect:{x:.1,y:.1,w:.5,h:.3},watermark:'검토용',number:true},0,ttf);
   if(!stamped.length)throw Error('도장 삽입 실패');
   await writeCopy(path+'.mask.pdf',redacted,'sample-test',[0,[0,0,.5,1]]);
   let rejected=false;
   try{await writeCopy(path+'.invalid.pdf',redacted,'',[0,[.5,0,.5,1]])}catch{rejected=true}
   if(!rejected)throw Error('가려지지 않은 영역을 허용했습니다.');
   await writeCopy(path,bytes,'sample-test');
   const saved=await api<{pages:{text:string}[]}>({op:'document_text',path,password:'sample-test',start:0,count:1});
   if(!saved.pages[0].text.replace(/\s/g,'').includes('HELLO'))throw Error('OCR 텍스트 재열기 실패');
   c.fillStyle='white';c.fillRect(0,0,900,240);c.fillStyle='black';await document.fonts.load('80px DalPDFSans');c.font='80px DalPDFSans';c.fillText('대한민국 문서',45,150);
   const korean=await recognize(source,'kor+eng',[0],()=>{});
   return textOf(map.get(0)?.chars??[])+textOf(korean.get(0)?.chars??[]);
  },
  mergePDFs:async paths=>{await mergePDFs(paths);},
  compareWith:path=>assistant.compareWith(path),
 };
}).catch(()=>{});

function resetTranslation(){
 recognized.clear();translationCache.clear();assistant.reset();evidence=null;
 translationJob++; if(translating)void invoke('cancel_translation');
 translationRevision=0;savedTranslationRevision=0;textCache.clear();translations.clear();skippedTranslationPages.clear();translationErrors.clear();translatedView=false;viewControls();chosenText='';chosenPage=-1;
 $('translation-source').textContent='';$('translation-result').textContent='';
 $('translation-source-label').textContent='선택한 내용이 없습니다.';
 $('translation-status').textContent='';
 translationControls();
}
function translationControls(){
 const occupied=translating||assistant.running;
 $<HTMLButtonElement>('translate-selected').disabled=occupied||!chosenText.trim();
 $<HTMLButtonElement>('explain-selected').disabled=occupied||!chosenText.trim();
 $<HTMLButtonElement>('assistant-panel').disabled=translating;
 $<HTMLButtonElement>('open-glossary').disabled=translating;
 $<HTMLButtonElement>('translate-page').disabled=occupied;
 $<HTMLButtonElement>('translate-document').disabled=occupied;
 $<HTMLButtonElement>('translate-remaining').disabled=occupied;
 $('translate-remaining').hidden=!doc||translations.size===0||doc.pages.every((_,page)=>skippedTranslationPages.has(page)||(translations.get(page)?.wholePage&&translations.get(page)?.language===$<HTMLSelectElement>('translation-language').value));
 $<HTMLButtonElement>('save-translation').disabled=translating||translations.size===0;
 $<HTMLSelectElement>('translation-language').disabled=translating;
 $('cancel-translation').hidden=!translating;
 $('translation-errors').hidden=translationErrors.size===0;
 $('translation-error-list').textContent=[...translationErrors].map(([page,error])=>`${page+1}페이지: ${error}`).join('\n\n');
}
function closeTranslation(){
 if(translating){translationJob++;void invoke('cancel_translation');}translationOpen=false;$('translation').hidden=true;

}
async function pageText(page:number){
 const cached=recognized.get(page)??textCache.get(page);if(cached)return cached;
 const identity=doc,revision=doc?.revision;
 const data=await api<PageText>({op:'page_text',page});
 if(doc!==identity||doc?.revision!==revision)throw new Error('문서가 변경되었습니다. 다시 선택해 주세요.');
 textCache.set(page,data);while(textCache.size>8)textCache.delete(textCache.keys().next().value!);
 return data;
}
async function textLayer(page:number,el:HTMLElement,gen:number){
 try{
  const data=await pageText(page);
  if(gen!==generation||!el.isConnected)return;
  const layer=document.createElement('div');layer.className='text-layer';layer.dataset.page=String(page);
  data.chars.forEach((c,i)=>{
   const span=document.createElement('span');span.textContent=c.text;span.dataset.char=String(i);
   span.style.cssText=`left:${c.box[0]*100}%;top:${c.box[1]*100}%;width:${Math.max(c.box[2]*100,.05)}%;height:${c.box[3]*100}%;font-size:${c.box[3]*heights[page]}px`;
   layer.append(span);
  });
  layer.onclick=e=>{
   const unit=!translationOpen||annotations.mode==='highlight'?'drag':$<HTMLSelectElement>('selection-unit').value;
   const span=(e.target as HTMLElement).closest<HTMLElement>('[data-char]');
   if(unit==='drag'||!span)return;
   const [start,end]=unitRange(data.chars,Number(span.dataset.char),unit as 'sentence'|'paragraph');
   const range=document.createRange();range.setStartBefore(layer.children[start]);range.setEndAfter(layer.children[end-1]);
   const selection=window.getSelection();selection?.removeAllRanges();selection?.addRange(range);
   rememberSelection(page,textOf(data.chars.slice(start,end)),[start,end]);
  };
  el.append(layer);
 }catch(e){if(gen===generation&&translationOpen)$('translation-status').textContent=errorMessage(e);}
}
function rememberSelection(page:number,text:string,range:[number,number]){
 chosenText=text;chosenPage=page;chosenRange=range;
 if(!translating){$('translation-source-label').textContent=`${page+1}페이지 · ${text.trim().length.toLocaleString()}자 선택`;}
 translationControls();
}
document.addEventListener('selectionchange',()=>{
 floating.hidden=true;
 if(editing||translatedView||busy)return;
 const selection=window.getSelection();if(!selection||selection.isCollapsed)return;
 const node=selection.anchorNode;const el=node instanceof Element?node:node?.parentElement;
 const layer=el?.closest<HTMLElement>('.text-layer');
 const focus=selection.focusNode instanceof Element?selection.focusNode:selection.focusNode?.parentElement;
 if(layer&&focus?.closest('.text-layer')===layer){
  const page=Number(layer.dataset.page),data=recognized.get(page)??textCache.get(page);
  const spans=Array.from(layer.children).filter(span=>selection.containsNode(span,true)) as HTMLElement[];
  if(data&&spans.length){rememberSelection(page,textOf(data.chars.slice(Number(spans[0].dataset.char),Number(spans.at(-1)!.dataset.char)+1)),[Number(spans[0].dataset.char),Number(spans.at(-1)!.dataset.char)+1]);
   if(chosenText.trim())showFloating(selection);
  }
 }
 else if(layer){chosenText='';translationControls();$('translation-source-label').textContent='한 페이지 안에서 번역할 내용을 선택해 주세요.';}
});
$('translate-panel').onclick=async()=>{
 if(translationOpen){closeTranslation();return;}
 assistant.close();await mode(false);translationOpen=true;$('translation').hidden=false;
 $('translation-status').textContent='';layout();go(current);
};
$('close-translation').onclick=closeTranslation;
$('translate-selected').onmousedown=e=>e.preventDefault();
$('translate-selected').onclick=()=>startTranslation(false);
$('translate-page').onclick=()=>startTranslation(true);
$('translate-document').onclick=()=>startTranslation('all');
$('translate-remaining').onclick=()=>startTranslation('remaining');
$('translation-language').onchange=translationControls;
$('save-translation').onclick=saveTranslatedPDF;
$('cancel-translation').onclick=async()=>{
 translationJob++;$('translation-status').textContent='번역을 취소하는 중…';
 await invoke('cancel_translation');
};
async function startTranslation(scope:boolean|'all'|'remaining'){
 if(!doc||translating||busy)return;
 if(assistant.running){toast('진행 중인 AI 작업을 먼저 완료하거나 취소해 주세요.');return;}
 translating=true;translationControls();
 const job=++translationJob,selectionRange=chosenRange;activeTranslationJob=job;
 const language=$<HTMLSelectElement>('translation-language').value;
 const entire=scope==='all'||scope==='remaining';
 const pages=entire?doc.pages.map((_,i)=>i).filter(page=>scope!=='remaining'||(!skippedTranslationPages.has(page)&&(!translations.get(page)?.wholePage||translations.get(page)?.language!==language))):[scope?current:chosenPage];
 let completed=0,skipped=0;const failed:number[]=[];
 $('translation-result').textContent='';
 try{
  for(const page of pages){
   translationProgressPrefix=entire?`${page+1} / ${doc.pages.length}페이지 · `:'';
   try{
   $('translation-status').textContent=translationProgressPrefix+'내장 번역 모델 준비 중…';
   const data=await pageText(page);
   if(job!==translationJob)return;
   const ranges=scope?paragraphRanges(data.chars):paragraphRanges(data.chars.slice(...selectionRange)).map(([a,b])=>[a+selectionRange[0],b+selectionRange[0]] as [number,number]);
   const blocks=ranges.map(([start,end])=>({chars:data.chars.slice(start,end),text:''}));
   const sources=blocks.map(b=>translationText(b.chars));
   const source=sources.join('\n\n');
   if(!source.trim()){
    if(entire){skipped++;skippedTranslationPages.add(page);continue;}
    throw new Error('추출할 텍스트가 없습니다. 문서 도구에서 OCR을 먼저 실행하세요.');
   }
   $('translation-source').textContent=source;
   $('translation-source-label').textContent=`${page+1}페이지 ${scope?'전체':'선택 내용'} → ${language}`;
   const glossary=assistant.glossary(language),key=JSON.stringify([sources,language,glossary]);
   const started=performance.now(),cached=translationCache.get(key);
   const result=cached??await invoke<string[]>('translate',{texts:sources,target:language,job,glossary});
   if(!cached)measured(started,sources.join('').length);
   if(job===translationJob){translationCache.set(key,result);if(translationCache.size>80)translationCache.delete(translationCache.keys().next().value!);}
   if(job!==translationJob)return;
   if(result.length!==blocks.length)throw new Error('번역 결과의 문단 수가 일치하지 않습니다.');
   blocks.forEach((b,i)=>b.text=result[i]);translationRevision++;translations.set(page,{wholePage:!!scope,language,blocks});translationErrors.delete(page);completed++;
   $('translation-result').textContent=result.join('\n\n');
   setTranslationView(true);
   }catch(e){
    if(job!==translationJob)return;
    if(!entire)throw e;
    translationErrors.set(page,errorMessage(e));failed.push(page+1);$('translation-status').textContent=`${page+1}페이지 번역 실패 · 다음 페이지를 계속합니다. ${errorMessage(e)}`;
   }
  }
  $('translation-status').textContent=`번역 처리 완료 · ${completed}페이지${skipped?` · 텍스트 없는 ${skipped}페이지는 원문 유지`:''}${failed.length?` · 실패 ${failed.join(', ')}페이지는 기존 내용 유지. 남은 페이지 이어서 번역으로 다시 시도하세요.`:''}`;
 }catch(e){if(job===translationJob)$('translation-status').textContent=translationProgressPrefix+errorMessage(e);}
 finally{if(activeTranslationJob===job){translating=false;translationControls();if(job!==translationJob)$('translation-status').textContent=translations.size?'번역을 취소했습니다. 완료된 페이지는 유지됩니다.':'번역을 취소했습니다.';}}
}
void listen<{job:number,done:number,total:number,text?:string}>('translation-progress',({payload:p})=>{
 if(p.job!==translationJob||!translating)return;
 $('translation-status').textContent=`${translationProgressPrefix}번역 중 · ${p.done} / ${p.total} 구간`;
 if(p.text)$('translation-result').textContent=p.text;
});

function viewControls(){
 $('translation-views').hidden=translations.size===0;
 $('show-original').setAttribute('aria-pressed',String(!translatedView));
 $('show-translated').setAttribute('aria-pressed',String(translatedView));
}
function setTranslationView(value:boolean){
 annotations.reset();
 translatedView=value;viewControls();
 const top=$('viewport').scrollTop;layout();$('viewport').scrollTop=top;schedule();
}
$('show-original').onclick=()=>setTranslationView(false);
$('show-translated').onclick=()=>setTranslationView(true);
async function translatedLayer(page:number,el:HTMLElement,img:HTMLImageElement,width:number,gen:number){
 const translated=translations.get(page);if(!translated||!doc)return;
 const key=`background:${doc.revision}:${page}:${width}`;
 const data=cache.get(key)??await api<string>({op:'translation_background',page,width});
 if(gen!==generation||!translatedView||!el.isConnected)return;
 cache.set(key,data);while(cache.size>8 || (cache.size>1 && [...cache.values()].reduce((n,s)=>n+s.length*2,0)>64*1024*1024))cache.delete(cache.keys().next().value!);
 const background=new Image();background.src=data;await background.decode();
 if(gen!==generation)return;
 if(translated.wholePage)img.src=data;
 else{
  await img.decode();if(gen!==generation)return;
  const canvas=document.createElement('canvas');canvas.width=img.naturalWidth;canvas.height=img.naturalHeight;
  const ctx=canvas.getContext('2d')!;ctx.drawImage(img,0,0);
  for(const b of translated.blocks)for(const c of b.chars){
   if(!c.text.trim())continue;
   const x=Math.max(0,Math.floor(c.box[0]*canvas.width)-1),y=Math.max(0,Math.floor(c.box[1]*canvas.height)-1);
   const w=Math.min(canvas.width-x,Math.ceil(c.box[2]*canvas.width)+2),h=Math.min(canvas.height-y,Math.ceil(c.box[3]*canvas.height)+2);
   if(w>0&&h>0)ctx.drawImage(background,x,y,w,h,x,y,w,h);
  }
  img.src=canvas.toDataURL('image/png');
 }
 await document.fonts.load(`12px ${translationFonts[translationFont]}`);if(gen!==generation)return;
 img.alt=`${page+1}페이지 번역문`;
 for(const [index,b] of translated.blocks.entries()){
  const box=rangeBox(b.chars);if(!box[2]||!box[3])continue;
  const text=document.createElement('div');text.className='translated-block';text.dataset.block=String(index);text.textContent=b.text;text.title=b.text;
  text.style.cssText=`color:${b.chars.find(c=>c.text.trim())?.color??"#111"};left:${box[0]*100}%;top:${box[1]*100}%;width:${box[2]*100}%;height:${box[3]*100}%`;
  if(recognized.has(page))text.style.background='white';
  el.append(text);
  styleTranslationBlock(text,b,page);
 }
}

function styleTranslationBlock(text:HTMLElement,block:TranslationBlock,page:number){
 if(!doc)return;
 const layout=layoutTranslation(block.chars,block.text,doc.pages[page],translationFonts[translationFont],translationAutoSize?null:translationSize);
 const box=rangeBox(block.chars),scale=widths[page]/doc.pages[page].width;
 text.style.fontFamily=translationFonts[translationFont];text.style.fontSize=`${layout.size*scale}px`;
 text.classList.toggle('manual-size',!translationAutoSize);text.tabIndex=translationAutoSize?-1:0;
 text.replaceChildren();
 for(const line of layout.lines){
  const span=document.createElement('span');span.className='translated-line';span.textContent=line.text+'\n';
  span.style.cssText=`top:${(line.y-box[1]*doc.pages[page].height-layout.ascent)*scale}px;line-height:${layout.lineHeight*scale}px`;
  text.append(span);
 }
}
async function updateTranslationTypography(){
 if(translations.size)translationRevision++;
 translationFont=$<HTMLSelectElement>('translation-font').value;
 translationAutoSize=$<HTMLSelectElement>('translation-size-mode').value==='auto';
 const input=$<HTMLInputElement>('translation-font-size');input.disabled=translationAutoSize;
 await document.fonts.load(`12px ${translationFonts[translationFont]}`);
 if(input.validity.valid&&input.value!=='')translationSize=Number(input.value);
 else input.value=String(translationSize);
 for(const [page,el] of mounted){
  const translated=translations.get(page);if(!translated)continue;
  for(const text of el.querySelectorAll<HTMLElement>('.translated-block')){
   const block=translated.blocks[Number(text.dataset.block)];
   styleTranslationBlock(text,block,page);
  }
 }
 const result=$('translation-result');result.style.fontFamily=translationFonts[translationFont];
 result.style.fontSize=translationAutoSize?'':`${translationSize}pt`;
}
$('translation-font').onchange=updateTranslationTypography;
$('translation-size-mode').onchange=updateTranslationTypography;
$('translation-font-size').onchange=updateTranslationTypography;

async function translationPayload(){
 if(!doc)throw new Error('문서를 먼저 열어 주세요.');
 const currentDoc=doc,font=translationFont,size=translationAutoSize?null:translationSize;
 await document.fonts.load(`12px ${translationFonts[font]}`);
 if(doc!==currentDoc)throw new Error('문서가 변경되었습니다. 다시 시도해 주세요.');
 const pages:{page:number;whole_page:boolean;scanned:boolean;masks:number[][];lines:(TranslationLine&{size:number;color:number[]})[]}[]=[];
 for(const [page,translated] of translations){
  const lines=[];
  for(const block of translated.blocks){
   const layout=layoutTranslation(block.chars,block.text,currentDoc.pages[page],translationFonts[font],size);
   if(layout.overflow)throw new Error(`${page+1}페이지 번역문이 영역을 넘습니다. 글자 크기를 줄이거나 자동 맞춤을 선택하세요.`);
   const color=(block.chars.find(c=>c.text.trim())?.color??'rgb(0,0,0)').match(/\d+/g)!.map(Number);
   lines.push(...layout.lines.filter(l=>l.text.trim()).map(l=>({...l,size:layout.size,color})));
  }
  pages.push({page,scanned:recognized.has(page),whole_page:translated.wholePage&&!recognized.has(page),masks:translated.blocks.flatMap(b=>b.chars.filter(c=>c.text.trim()).map(c=>c.box)),lines});
 }
 return {font,pages};
}
async function saveTranslatedPDF(){
 if(!doc||translating||busy||translations.size===0)return;
 const currentDoc=doc,exportRevision=translationRevision;
 let payload:Awaited<ReturnType<typeof translationPayload>>;
 try{payload=await translationPayload();}catch(error){toast(errorMessage(error));return;}
 if(doc!==currentDoc||translating)return;
 const path=await save({defaultPath:doc.path.replace(/\.pdf$/i,'-번역.pdf'),filters:[{name:'PDF',extensions:['pdf']}]});
 if(!path||doc!==currentDoc)return;
 await task(`번역 PDF 저장 중 · ${payload.pages.length}페이지의 번역문을 포함합니다…`,async()=>{
  if(!await exportPdf({op:'save_translation',path,...payload},!!doc?.encrypted))return;savedTranslationRevision=exportRevision;toast('번역 PDF를 저장했습니다. 원본 파일은 유지됩니다.');
 });
}

async function compareTranslation(){
 if(!translations.size)throw Error('먼저 페이지를 번역하세요.');
 const body=document.createElement('div');body.className='parallel-text';
 const edits:{field:HTMLTextAreaElement;block:TranslationBlock}[]=[];
 for(const [page,entry] of [...translations].sort(([a],[b])=>a-b)){
  for(const block of entry.blocks){
   const source=document.createElement('p'),field=document.createElement('textarea');
   source.textContent=(page+1)+'쪽 · '+translationText(block.chars);
   field.value=block.text;field.ariaLabel=(page+1)+'쪽 번역문';field.rows=Math.max(3,Math.ceil(block.text.length/30));
   edits.push({field,block});body.append(source,field);
  }
 }
 if(await choice('원문과 번역문 비교',['수정 반영'],body)!==0)return;
 if(edits.some(e=>!e.field.value.trim()))throw Error('빈 번역문이 있습니다.');
 for(const {block,field} of edits)block.text=field.value;
 translationRevision++;$('translation-result').textContent=translations.get(current)?.blocks.map(b=>b.text).join('\n\n')??'';
 setTranslationView(true);
}
$('work-tools').onclick=async()=>{
 if(!doc||busy||translating||assistant.running)return;
 const identity=doc;
 await task('문서 도구 실행 중…',async()=>{
  const {tools}=await import('./tools');

  await tools({
   pages:identity.pages,current,structured:!!structureLabels().length,encrypted:identity.encrypted,
   render:(page,width)=>api<string>({op:'render',page,width}),
   bytes:async()=>decode(await api<string>({op:'copy_source'})),
   text:pageText,recognized,compare:compareTranslation,
   refresh:()=>{clearHits();assistant.reset();layout();go(current)},
   status:text=>{$('busy-label').textContent=text;toast(text)}
  });
 });
};

theme();
window.matchMedia?.('(prefers-color-scheme: light)').addEventListener?.('change',theme);
$<HTMLSelectElement>('translation-language').value=prefs.language;
$('preferences').onclick=async()=>{
 if(busy||translating||assistant.running)return;
 const oldZoom=prefs.zoom;
 if(!await settings())return;
 rememberTabs();if(oldZoom!==prefs.zoom){fit=!prefs.zoom;zoom=prefs.zoom||1}
 $<HTMLSelectElement>('translation-language').value=prefs.language;
 translationControls();layout();go(current);
};
$('commands').onclick=commandPalette;
$('close-tab').onclick=()=>{if(doc)void closeTab(doc.path)};
$('reopen').onclick=()=>{const path=closed.pop();if(path)void pickPDF(path);else toast('닫은 문서가 없습니다.')};
async function focusReader(){
 const enabled=!document.body.classList.contains('focus-reader');
 await getCurrentWindow().setFullscreen(enabled);
 document.body.classList.toggle('focus-reader',enabled);
 $('focus-mode').setAttribute('aria-pressed',String(enabled));
}
$('focus-mode').onclick=()=>void focusReader();
let idleTimer:number|undefined;
document.addEventListener('pointermove',e=>{
 if(!document.body.classList.contains('focus-reader'))return;
 if(e.clientY<=54){
  document.body.classList.add('reveal');
  clearTimeout(idleTimer);idleTimer=window.setTimeout(()=>document.body.classList.remove('reveal'),1500);
 }
});
window.addEventListener('keydown',e=>{
 if(document.querySelector('dialog[open]')||busy||opening)return;
 const key=e.key.toLowerCase(),mod=e.ctrlKey||e.metaKey;
 if(mod&&key==='t'&&e.shiftKey){e.preventDefault();$('reopen').click();return}
 if(!doc)return;
 if(key==='f11'||(key==='escape'&&document.body.classList.contains('focus-reader'))){e.preventDefault();void focusReader()}
 if(mod&&key==='k'){e.preventDefault();commandPalette()}
 if(mod&&key==='w'){e.preventDefault();void closeTab(doc.path)}
 if(!mod&&!(e.target instanceof HTMLInputElement||e.target instanceof HTMLTextAreaElement||e.target instanceof HTMLSelectElement)){
  if(key==='pagedown'||key==='pageup'){e.preventDefault();go(current+(key==='pagedown'?1:-1)*(prefs.mode==='spread'?2:1))}
 }
});
function showFloating(selection:Selection){
 if(!selection.rangeCount)return;
 const rect=selection.getRangeAt(0).getBoundingClientRect?.();if(!rect)return;
 floating.hidden=false;
 floating.style.left=Math.max(8,Math.min(innerWidth-floating.offsetWidth-8,rect.left+(rect.width-floating.offsetWidth)/2))+'px';
 floating.style.top=Math.max(6,Math.min(innerHeight-48,rect.top>98?rect.top-46:rect.bottom+6))+'px';
 floating.querySelectorAll('button')[2].disabled=!doc?.editable;
}
floating.onmousedown=e=>e.preventDefault();
floating.onclick=async e=>{
 const index=[...floating.children].indexOf(e.target as Element);
 floating.hidden=true;
 if(index===0){await navigator.clipboard.writeText(chosenText);toast('복사했습니다.')}
 if(index===1){
  assistant.close();translationOpen=true;$('translation').hidden=false;
  await startTranslation(false);
 }
 if(index===2)$('highlight').click();
 if(index===3)await assistant.explain();
};

import {matches,button,panel,paired,pan,paper} from './explore';
let scrollHit:ReturnType<typeof matches>[number]|undefined;
let hits:ReturnType<typeof matches>=[],hit=-1,lastQuery='';
function clearHits(){
 hits=[];scrollHit=undefined;lastQuery='';hit=-1;$('hit-list').replaceChildren();
}
function paintHits(page:number,el:HTMLElement){
 for(const node of el.querySelectorAll('.found'))node.classList.remove('found','target-hit');
 const nodes=el.querySelectorAll<HTMLElement>('[data-char]');
 for(const item of hits)if(item.page===page)for(let j=item.start;j<item.end;j++){
  nodes[j]?.classList.add('found');if(item===hits[hit])nodes[j]?.classList.add('target-hit');
 }
}
function jumpHit(index:number){
 if(!hits.length)return;
 hit=(index+hits.length)%hits.length;const item=hits[hit];
 if(translatedView||editing||annotations.mode==='note'){$('read').click();translatedView=false;layout()}
 go(item.page);
 const list=$('hit-list');list.replaceChildren(document.createTextNode((hit+1)+' / '+hits.length));
 const start=Math.max(0,hit-2);
 for(const [i,h] of hits.slice(start,start+6).entries()){
  const b=button((h.page+1)+'쪽 · '+h.context,()=>jumpHit(start+i));b.ariaCurrent=String(h===item);list.append(b);
 }
 for(const [page,el] of mounted)paintHits(page,el);
 const target=mounted.get(item.page)?.querySelector('.target-hit');
 scrollHit=target?undefined:item;
 target?.scrollIntoView({block:'center',inline:'nearest'});
}
async function searchHits(direction:number){
 if(!doc||busy)return;
 const q=$<HTMLInputElement>('search').value.trim();if(!q)return;
 if(q===lastQuery&&hits.length){jumpHit(hit+direction);return}
 clearHits();
 const identity=doc;
 const all=await task('검색 결과를 찾는 중…',async()=>{
  const result:typeof hits=[];
  for(let start=0;start<identity.pages.length;start+=8){
   const {pages}=await api<{pages:{page:number,text:string}[]}>({op:'document_text',path:null,password:null,start,count:8});
   for(const {page,text} of pages){
    if(!recognized.has(page)&&!text.toLowerCase().includes(q.toLowerCase()))continue;
    for(const item of matches((await pageText(page)).chars,q,page))result.push(item);
   }
  }
  return result;
 });
 if(!all||identity!==doc)return;
 hits=all;lastQuery=q;
 if(!hits.length){for(const [p,el] of mounted)paintHits(p,el);$('hit-list').textContent='검색 결과가 없습니다.';return}
 const i=hits.findIndex(h=>h.page>=current);jumpHit((i<0?0:i)+(direction<0?-1:0));
}
$('search-form').onsubmit=e=>{e.preventDefault();void searchHits(1)};
$('prior-hit').onclick=()=>void searchHits(-1);
$('pair').onclick=()=>{
 if(doc)paired([doc.path,...parked.keys()],current,(path,page)=>api<string>({op:'tab_read',path,page,width:1300}));
};
pan($('viewport'),()=>{if(doc&&!editing)$('fit').click()});
$('paper').onclick=async()=>{if(await paper($('viewport'))){fit=true;layout();go(current)}};
$('browse').onclick=async()=>{
 if(!doc)return;
 const identity=doc,{body,d}=panel('문서 탐색'),list=document.createElement('div');
 const key='dalpdf.bookmarks.'+doc.path;
 let marks:number[]=JSON.parse(localStorage.getItem(key)??'[]');
 let seq=0;
 function entry(page:number,title:string,depth=0,y=0){
  const b=button(title,()=>{if(identity===doc){d.close();go(page);$('viewport').scrollTop=offsets[page]+heights[page]*y-60}});
  b.disabled=page==null||page>=identity.pages.length;b.style.paddingLeft=10+depth*14+'px';list.append(b);
 }
 function saved(){
  seq++;list.replaceChildren();
  const marked=marks.includes(current);
  list.append(button(marked?'현재 북마크 지우기':'현재 페이지 추가',()=>{
   marks=marked?marks.filter(p=>p!==current):[...marks,current].sort((a,b)=>a-b);
   localStorage.setItem(key,JSON.stringify(marks));saved();
  }));
  for(const p of marks)entry(p,(p+1)+'쪽');
 }
 async function outline(){
  const id=++seq;list.replaceChildren();
  const items=await api<{page:number,title:string,depth:number}[]>({op:'outline'});
  if(id!==seq)return;
  for(const item of items)entry(item.page,item.title||'제목 없음',item.depth);
  if(!items.length)list.textContent='내장 목차가 없습니다.';
 }
 async function notes(){
  const id=++seq;list.textContent='주석 검색 중…';
  for(let page=0;page<identity.pages.length;page++){
   const data=await api<{annotations:{kind:string,text:string,display:number[]}[]}>({op:'annotations',page});
   if(id!==seq||!d.open||identity!==doc)return;
   if(!page)list.replaceChildren();
   for(const a of data.annotations)entry(page,(page+1)+'쪽 · '+(a.kind==='note'?'메모':'형광펜')+' '+a.text,0,a.display[1]);
  }
  if(!list.children.length)list.textContent='주석이 없습니다.';
 }
 body.append(button('목차',outline),button('개인 북마크',saved),button('주석',notes),list);await outline();
};

import {measured} from './acceleration';
import {region} from './regions';
import {canvasFor} from './output';
import {recognize} from './recognition';
$('parallel').onclick=()=>{
 if(!translations.size){toast('먼저 번역할 페이지를 선택해 번역하세요.');return}
 const {body,d}=panel('원문 · 번역');d.classList.add('wide');body.className='sync-text';
 for(const [page,t] of [...translations].sort(([a],[b])=>a-b)){
  const jump=button((page+1)+'쪽 · '+t.language,()=>{d.close();go(page)});body.append(jump);
  for(const b of t.blocks){
   const row=document.createElement('article');
   for(const value of [translationText(b.chars),b.text]){
    const p=document.createElement('p');p.textContent=value;row.append(p);
   }
   body.append(row);
  }
 }
};
$('area-ai').onclick=async()=>{
 if(!doc||assistant.running||translating)return;
 const page=current,identity=doc,language=$<HTMLSelectElement>('translation-language').value;
 const select=document.createElement('select');select.ariaLabel='인식 언어';
 for(const [v,l] of [['kor+eng','한국어 + 영어'],['eng','영어'],['chi_sim+eng','중국어'],['jpn+eng','일본어']])select.add(new Option(l,v));
 if(await choice('영역 번역 → '+language,['영역 지정'],select)!==0)return;
 const result=await task('영역 인식 및 번역 중…',async()=>{
  await pageText(page);
  const url=await api<string>({op:'render',page,width:2100});
  const r=await region(url,false,'번역할 영역을 드래그하세요');if(!r||identity!==doc)return;
  const canvas=await canvasFor(url),crop=document.createElement('canvas');
  crop.width=canvas.width*r.w;crop.height=canvas.height*r.h;
  crop.getContext('2d')!.drawImage(canvas,-canvas.width*r.x,-canvas.height*r.y);
  const map=await recognize({pages:identity.pages,current:page,render:async()=>crop.toDataURL(),bytes:async()=>new Uint8Array(),text:async()=>({chars:[]})},select.value,[page],()=>{},true);
  const source=textOf(map.get(page)?.chars??[]).trim();if(!source)throw Error('글자를 찾지 못했습니다.');
  const started=performance.now();
  const answer=await invoke<string[]>('translate',{texts:[source],target:language,job:++translationJob,glossary:assistant.glossary(language)});
  measured(started,source.length);return [source,answer.join(' ')];
 });
 if(result){const {body}=panel('영역 번역');body.style.whiteSpace='pre-wrap';body.textContent=result.join('\n\n')}
};
