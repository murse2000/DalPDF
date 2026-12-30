import type {TextChar} from './text-selection';
import {choice} from './copies';

export function matches(chars:TextChar[],query:string,page:number){
 const indices:number[]=[];let value='';
 chars.forEach((c,i)=>{
  const part=c.text.toLowerCase();value+=part;
  for(let k=0;k<part.length;k++)indices.push(i);
 });
 const hits=[],q=query.trim().toLowerCase();
 if(q)for(let pos=value.indexOf(q);pos>=0;pos=value.indexOf(q,pos+q.length)){
  hits.push({page,start:indices[pos],end:indices[pos+q.length-1]+1,
   context:value.slice(Math.max(0,pos-16),pos+q.length+20)});
 }
 return hits;
}
export function button(title:string,click:()=>void){
 const b=document.createElement('button');b.type='button';b.textContent=title;b.onclick=click;return b;
}
export function field(label:string,value=''){
 const input=document.createElement('input');input.placeholder=label;input.ariaLabel=label;input.value=value;return input;
}
export function panel(title:string){
 const d=document.createElement('dialog');d.className='work-dialog explorer';
 const heading=document.createElement('h2');heading.textContent=title;
 const body=document.createElement('div');body.className='explorer-list';
 d.append(heading,body,button('닫기',()=>d.close()));document.body.append(d);d.onclose=()=>d.remove();d.showModal();return {d,body};
}
export function pan(view:HTMLElement,fit:()=>void){
 let start:number[]|null=null;
 view.addEventListener('pointerdown',e=>{
  if(e.button!==1)return;e.preventDefault();view.setPointerCapture(e.pointerId);
  start=[e.clientX+view.scrollLeft,e.clientY+view.scrollTop];view.style.cursor='grabbing';
 });
 view.addEventListener('pointermove',e=>{if(start)view.scrollTo(start[0]-e.clientX,start[1]-e.clientY)});
 view.addEventListener('lostpointercapture',()=>{start=null;view.style.cursor=''});
 view.ondblclick=e=>{if(!(e.target as Element).closest('[data-char],button,input,textarea,.object'))fit()};
}
export async function paper(view:HTMLElement){
 const body=document.createElement('div'),tone=document.createElement('select');
 for(const [label,key] of [['원본','plain'],['세피아','sepia'],['야간','night']])tone.add(new Option(label,key));
 tone.value=view.dataset.tone??'plain';tone.ariaLabel='읽기 색상';
 const margin=field('좌우 여백 자르기',view.dataset.margin??'0');margin.type='number';margin.min='0';margin.max='30';
 body.append(tone,' 좌우 여백 자르기 (%) ',margin);
 if(await choice('읽기 전용 표시',['적용'],body)!==0)return false;
 view.dataset.tone=tone.value;view.dataset.margin=String(Math.min(30,Math.max(0,Number(margin.value))));
 view.style.setProperty('--trim',view.dataset.margin+'%');return true;
}
export function paired(paths:string[],current:number,render:(path:string,page:number)=>Promise<string>){
 const {d,body}=panel('분할 보기');d.classList.add('wide');body.className='paired';
 for(const side of [0,1]){
  const pane=document.createElement('section'),select=document.createElement('select');
  select.ariaLabel='문서 '+(side+1);
  paths.forEach(path=>select.add(new Option(path.split(/[\\/]/).pop(),path)));
  select.selectedIndex=Math.min(side,paths.length-1);
  const page=field('페이지',String(side&&paths.length>1?1:current+1));page.type='number';page.min='1';
  const img=document.createElement('img'),status=document.createElement('span');img.alt='문서 미리보기';
  let sequence=0;
  async function draw(){
   const id=++sequence;status.textContent='불러오는 중';img.hidden=true;
   try{const data=await render(select.value,Number(page.value)-1);if(id!==sequence)return;
    img.src=data;img.hidden=false;status.textContent='';
   }catch{if(id===sequence)status.textContent='페이지를 확인하세요.'}
  }
  select.onchange=()=>{page.value='1';void draw()};page.onchange=draw;
  pane.append(select,button('이전',()=>{page.stepDown();void draw()}),page,button('다음',()=>{page.stepUp();void draw()}),status,img);
  body.append(pane);void draw();
 }
}
