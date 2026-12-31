import {createIcons,icons} from 'lucide';

export type Place={path:string,page:number,pinned?:boolean};
const key='dalpdf.recent.1';
export function pathKey(path:string){
 // Windows drive and UNC paths can arrive with different slash styles and casing.
 return /^(?:[A-Za-z]:[\\/]|[\\/]{2})/.test(path)?path.replaceAll('/','\\').toLowerCase():path;
}
export function pdfPaths(input:string|string[]){
 const paths=new Map<string,string>();
 for(const path of typeof input==='string'?[input]:input){
  if(typeof path!=='string'||!path.toLowerCase().endsWith('.pdf'))continue;
  const id=pathKey(path);
  if(!paths.has(id))paths.set(id,path);
 }
 return [...paths.values()];
}
function recentList(entries:Place[]){
 let unpinned=0;
 const seen=new Set<string>();
 return entries.filter(p=>{
  if(typeof p?.path!=='string'||!p.path||!Number.isInteger(p.page)||p.page<0)return false;
  if(p.pinned!==undefined&&typeof p.pinned!=='boolean')return false;
  const id=pathKey(p.path);
  if(seen.has(id))return false;
  seen.add(id);
  return p.pinned===true||++unpinned<=12;
 }).sort((a,b)=>Number(b.pinned===true)-Number(a.pinned===true));
}
export function places():Place[]{
 try{return recentList(JSON.parse(localStorage.getItem(key)||'[]'))}catch{return []}
}
function savePlaces(entries:Place[]){
 try{
  if(entries.length)localStorage.setItem(key,JSON.stringify(recentList(entries)));
  else localStorage.removeItem(key);
 }catch{/* storage disabled */}
}
export function forget(path:string){
 savePlaces(places().filter(p=>pathKey(p.path)!==pathKey(path)));
}
export function remember(path:string,page:number,movedFrom?:Place){
 const id=pathKey(path),all=places();
 const pinned=movedFrom?.pinned||all.find(p=>pathKey(p.path)===id)?.pinned;
 const previous=movedFrom&&pathKey(movedFrom.path);
 savePlaces([{path,page,...(pinned?{pinned:true}:{})},...all.filter(p=>{
  const other=pathKey(p.path);
  return other!==id&&other!==previous;
 })]);
}
function showRecent(open:(p:Place)=>void){
 const dialog=document.createElement('dialog');
 dialog.className='work-dialog recent-dialog';dialog.setAttribute('aria-labelledby','recent-heading');
 dialog.innerHTML='<h2 id="recent-heading">최근 문서</h2>'+
  '<input type="search" placeholder="파일명 또는 폴더 검색" aria-label="파일명 또는 폴더 검색" autofocus>'+
  '<ul aria-label="최근 문서 목록"></ul><p role="status"></p>'+
  '<div class="dialog-actions"><button class="clear-recent">기록 지우기</button><button class="close-recent">닫기</button></div>';
 const search=dialog.querySelector('input')!,list=dialog.querySelector('ul')!;
 const status=dialog.querySelector('p')!,clear=dialog.querySelector<HTMLButtonElement>('.clear-recent')!;
 function render(focusPin?:string){
  const all=places(),query=search.value.trim().toLowerCase().replaceAll('\\','/');
  const results=all.filter(p=>p.path.toLowerCase().replaceAll('\\','/').includes(query));
  clear.textContent=all.some(p=>p.pinned)?'고정 제외 기록 지우기':'기록 지우기';
  clear.disabled=!all.some(p=>!p.pinned);
  status.hidden=!!results.length;
  status.textContent=results.length?'':all.length?'일치하는 문서가 없습니다.':'PDF를 열면 여기에 표시됩니다.';
  list.replaceChildren();
  for(const place of results){
   const {path,page,pinned}=place,name=path.split(/[\\/]/).pop()!;
   const row=document.createElement('li');
   row.innerHTML='<button class="recent-open"><span><strong></strong><small></small></span><span class="recent-page"></span></button>'+
    '<button class="recent-pin"><i data-lucide="pin" aria-hidden="true"></i></button>'+
    '<button class="recent-remove"><i data-lucide="x" aria-hidden="true"></i></button>';
   const [select,pin,remove]=row.querySelectorAll('button');
   select.title=path;select.querySelector('strong')!.textContent=name;
   select.querySelector('small')!.textContent=path.slice(0,-name.length)||'현재 폴더';
   select.querySelector('.recent-page')!.textContent=(page+1)+'쪽';
   select.onclick=()=>{dialog.close();open(place)};
   pin.title=pinned?'고정 해제':'상단에 고정';
   pin.ariaLabel=name+' '+pin.title;pin.setAttribute('aria-pressed',String(!!pinned));
   pin.onclick=()=>{
    const items=places().filter(p=>pathKey(p.path)!==pathKey(path));
    savePlaces([pinned?{path,page}:{path,page,pinned:true},...items]);
    render(path);
   };
   remove.title='목록에서 제거';remove.ariaLabel=name+' '+remove.title;
   remove.onclick=()=>{forget(path);render();search.focus()};
   list.append(row);
   if(path===focusPin)pin.focus();
  }
  createIcons({icons,root:list});
 }
 search.oninput=()=>render();
 search.onkeydown=e=>{
  if(e.isComposing)return;
  const first=list.querySelector<HTMLButtonElement>('.recent-open');
  if(e.key==='Enter'){e.preventDefault();first?.click()}
  if(e.key==='ArrowDown'){e.preventDefault();first?.focus()}
 };
 clear.onclick=()=>{savePlaces(places().filter(p=>p.pinned));render();search.focus()};
 dialog.querySelector<HTMLButtonElement>('.close-recent')!.onclick=()=>dialog.close();
 dialog.onclose=()=>dialog.remove();
 document.body.append(dialog);render();dialog.showModal();search.focus();
}
export function library(open:(path:string)=>void,onClose?:(path:string)=>void,openRecent?:(place:Place)=>void){
 const tabs=document.createElement('nav'),recent=document.createElement('button'),paths=new Set<string>();
 tabs.id='doc-tabs';tabs.ariaLabel='열린 문서';recent.textContent='최근 문서';
 document.querySelector('.document-name')!.append(tabs);
 document.querySelector('.header-actions')!.prepend(recent);
 recent.onclick=()=>showRecent(openRecent??(place=>open(place.path)));
 return function select(path:string,remove?:string,dirty?:(file:string)=>boolean){
  if(remove)paths.delete(remove);
  if(path)paths.add(path);tabs.replaceChildren();tabs.hidden=paths.size<2;
  for(const file of paths){
   const b=document.createElement('button');b.textContent=file.split(/[\\/]/).pop()!;b.title=file;
   if(dirty?.(file))b.textContent+=' •';
   b.onpointerdown=e=>{
    if(e.button===0)b.setPointerCapture(e.pointerId);
   };
   b.onpointerup=e=>{
    if(e.button!==0||!b.hasPointerCapture(e.pointerId))return;
    const target=document.elementFromPoint(e.clientX,e.clientY)?.closest<HTMLButtonElement>('#doc-tabs button[aria-current]');
    if(!target||target===b)return;
    const ordered=[...paths],to=ordered.indexOf(target.title);
    if(to<0)return;
    ordered.splice(ordered.indexOf(file),1);
    ordered.splice(to,0,file);paths.clear();ordered.forEach(p=>paths.add(p));select(path,undefined,dirty);
   };
   b.onauxclick=e=>{if(e.button===1)onClose?.(file)};
   b.setAttribute('aria-current',String(file===path));b.onclick=()=>{if(path!==file)open(file)};tabs.append(b);
   if(path!==file||onClose){
    const x=document.createElement('button');x.textContent='×';x.ariaLabel=b.textContent+' 탭 닫기';
    x.onclick=()=>{if(onClose)onClose(file);else{paths.delete(file);select(path)}};tabs.append(x);
   }if(path===file)requestAnimationFrame(()=>b.scrollIntoView?.({block:'nearest',inline:'nearest'}));
  }
 };
}
