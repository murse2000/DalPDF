type Place={path:string,page:number};
const key='dalpdf.recent.1';
export function places():Place[]{
 try{return JSON.parse(localStorage.getItem(key)||'[]').filter((p:Place)=>typeof p?.path==='string'&&Number.isInteger(p.page)).slice(0,12)}catch{return []}
}
export function remember(path:string,page:number){
 try{localStorage.setItem(key,JSON.stringify([{path,page},...places().filter(p=>p.path!==path)].slice(0,12)))}catch{/* storage disabled */}
}
export function library(open:(path:string)=>void){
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
 return function select(path:string){
  paths.add(path);tabs.replaceChildren();tabs.hidden=paths.size<2;
  for(const file of paths){
   const b=document.createElement('button');b.textContent=file.split(/[\\/]/).pop()!;b.title=file;
   b.setAttribute('aria-current',String(file===path));b.onclick=()=>{if(path!==file)open(file)};tabs.append(b);
   if(path!==file){
    const x=document.createElement('button');x.textContent='×';x.ariaLabel=b.textContent+' 탭 닫기';
    x.onclick=()=>{paths.delete(file);select(path)};tabs.append(x);
   }else requestAnimationFrame(()=>b.scrollIntoView?.({block:'nearest',inline:'nearest'}));
  }
 };
}
