import {choice} from './copies';

const defaults={theme:'dark',mode:'continuous',zoom:0,keep:5,days:0,mib:0,language:'한국어',updates:true,restore:false};
const key='dalpdf.settings.v1';
function load(){
 try{return {...defaults,...JSON.parse(localStorage.getItem(key)??'{}')} as typeof defaults}
 catch{return {...defaults}}
}
export const prefs=load();
export function theme(){
 const light=prefs.theme==='light'||(prefs.theme==='auto'&&window.matchMedia?.('(prefers-color-scheme: light)').matches);
 document.documentElement.classList.toggle('light',light);
}
export async function settings(){
 const body=document.createElement('div');body.className='preferences';
 function select(name:keyof typeof prefs,label:string,items:Record<string,string>){
  const field=document.createElement('label'),input=document.createElement('select');
  field.textContent=label;input.name=name;
  for(const [value,title] of Object.entries(items))input.add(new Option(title,value));
  input.value=String(prefs[name]);field.append(input);body.append(field);
 }
 select('theme','테마',{dark:'다크',light:'라이트',auto:'시스템 설정'});
 select('mode','읽기 방식',{continuous:'연속 스크롤',single:'한 페이지',spread:'두 페이지',horizontal:'가로 스크롤'});
 select('zoom','기본 확대율',{'0':'너비 맞춤','0.75':'75%','1':'100%','1.25':'125%','1.5':'150%','2':'200%'});
 select('language','AI 번역 언어',{'한국어':'한국어',English:'English','日本語':'日本語','简体中文':'简体中文'});
 select('restore','시작 시 이전 탭 복원',{true:'사용',false:'사용 안 함'});
 select('updates','업데이트 자동 확인',{true:'사용',false:'사용 안 함'});
 const hint=document.createElement('p');hint.textContent='문서별 백업 · 최신 1개는 항상 유지합니다. 기간과 용량은 0이면 제한하지 않습니다. 다음 저장부터 적용됩니다.';body.append(hint);
 for(const [name,title,min,max] of [['keep','보관 개수',1,100],['days','보관 기간 (일)',0,3650],['mib','최대 용량 (MiB)',0,100000]] as const){
  const label=document.createElement('label');label.textContent=title;
  const field=document.createElement('input');field.type='number';field.required=true;field.name=name;
  field.min=String(min);field.max=String(max);field.value=String(prefs[name]);label.append(field);body.append(label);
 }
 while(await choice('환경 설정',['적용'],body)===0){
  const fields=[...body.querySelectorAll<HTMLInputElement|HTMLSelectElement>('input,select')];
  const invalid=fields.find(f=>!f.checkValidity());
  if(invalid){hint.textContent='백업 수량은 1~100, 기간은 0~3650일, 용량은 0~100000 MiB의 정수로 입력하세요.';continue}
  const values=Object.fromEntries(fields.map(f=>[f.name,typeof prefs[f.name as keyof typeof prefs]==='number'?Number(f.value):typeof prefs[f.name as keyof typeof prefs]==='boolean'?f.value==='true':f.value]));
  Object.assign(prefs,values);localStorage.setItem(key,JSON.stringify(prefs));theme();return true;
 }
 return false;
}
export function commandPalette(){
 const dialog=document.createElement('dialog'),input=document.createElement('input'),list=document.createElement('div');
 dialog.className='work-dialog command-palette';input.placeholder='명령 검색';input.ariaLabel='명령 검색';
 const actions=[...document.querySelectorAll<HTMLButtonElement>('#toolbar button:not([disabled])')].filter(b=>b.id&&!b.closest('#translation-views[hidden]')&&!['file','actions','previous-page','next-page'].includes(b.id));
 function render(){
  list.replaceChildren();
  for(const action of actions){
   const title=action.textContent?.trim()||action.title;
   if(!title.toLowerCase().includes(input.value.trim().toLowerCase()))continue;
   const b=document.createElement('button');b.textContent=title;
   b.onclick=()=>{dialog.close();action.click()};list.append(b);
  }
  if(!list.children.length)list.textContent='일치하는 명령이 없습니다.';
 }
 input.oninput=render;input.onkeydown=e=>{if(e.key==='Enter')list.querySelector('button')?.click();if(e.key==='ArrowDown')list.querySelector('button')?.focus()};
 dialog.append(input,list);dialog.onclose=()=>dialog.remove();document.body.append(dialog);render();dialog.showModal();
}
