type Place={path:string,page:number};
const key='dalpdf.recent.1';
export function places():Place[]{
 try{return JSON.parse(localStorage.getItem(key)||'[]').filter((p:Place)=>typeof p?.path==='string'&&Number.isInteger(p.page)).slice(0,12)}catch{return []}
}
export function remember(path:string,page:number){
 try{localStorage.setItem(key,JSON.stringify([{path,page},...places().filter(p=>p.path!==path)].slice(0,12)))}catch{/* storage disabled */}
}
export function library(open:(path:string)=>void,onClose?:(path:string)=>void){
 const tabs=document.createElement('nav'),recent=document.createElement('button'),paths=new Set<string>();
 tabs.id='doc-tabs';tabs.ariaLabel='열린 문서';recent.textContent='최근 문서';
 document.querySelector('.document-name')!.append(tabs);
 document.querySelector('.header-actions')!.prepend(recent);
 recent.onclick=()=>{
  const d=document.createElement('dialog');d.className='work-dialog';d.innerHTML='<h2>최근 문서</h2>';
  for(const {path,page} of places()){
   const b=document.createElement('button');b.textContent=path+' · '+(page+1)+'쪽';
   b.onclick=()=>{d.close();open(path)};d.append(b);
  }
  const clear=document.createElement('button');clear.textContent='기록 지우기';clear.onclick=()=>{localStorage.removeItem(key);d.close()};
  const close=document.createElement('button');close.textContent='닫기';close.onclick=()=>d.close();
  d.append(clear,close);document.body.append(d);d.onclose=()=>d.remove();d.showModal();
 };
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
