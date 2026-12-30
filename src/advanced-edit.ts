import {PDF} from '@libpdf/core';
import {choice} from './copies';
import {field} from './explore';

export function pageSet(value:string,count:number){
 const pages=new Set<number>();
 for(const item of value.split(',')){
  const match=/^(\d+)(?:\s*-\s*(\d+))?$/.exec(item.trim());
  if(!match)throw Error('페이지 범위 예시 1-3, 5');
  const first=Number(match[1]),last=Number(match[2]??first);
  if(first<1||last<first||last>count)throw Error('문서 안의 페이지를 오름차순 범위로 입력하세요.');
  for(let i=first;i<=last;i++)pages.add(i-1);
 }
 return [...pages].sort((a,b)=>a-b);
}
export async function arrange(pdf:PDF,pages:number[],action:number,to:number){
 const count=pdf.getPageCount(),original=pdf.getPages();
 if(!pages.length||pages.some(p=>p<0||p>=count))throw Error('잘못된 페이지 선택입니다.');
 const outline=pdf.getCatalog().has('Outlines');
 if(action===0||action===1){
  for(const p of pages){
   const page=original[p];page.setRotation(((page.rotation+(action?270:90))%360) as 0|90|180|270);
  }
 }else{
  const duplicate=action===2;
  if(!Number.isInteger(to)||to<0||to>(duplicate?count:count-pages.length))throw Error('선택 묶음이 들어갈 최종 시작 쪽을 확인하세요.');
  if(duplicate){
   if(pdf.getForm())throw Error('양식 문서는 필드 이름 충돌을 막기 위해 복제할 수 없습니다.');
   await pdf.copyPagesFrom(pdf,pages,{insertAt:to});
  }else{
   const order=original.map((_,i)=>i),wanted=order.filter(i=>!pages.includes(i));
   wanted.splice(to,0,...pages);
   wanted.forEach((page,i)=>{
    const from=order.indexOf(page);
    if(from!==i){pdf.movePage(from,i);order.splice(i,0,...order.splice(from,1))}
   });
  }
 }
 const bytes=await pdf.save(),check=await PDF.load(bytes);
 if(check.getPageCount()!==count+(action===2?pages.length:0)||outline&&!check.getCatalog().has('Outlines'))throw Error('페이지 구조 확인 실패');
 return bytes;
}
export async function arrangeDialog(pdf:PDF,current:number){
 const body=document.createElement('div');body.className='preferences';
 const pages=field('쪽 번호',String(current+1)),to=field('결과 시작 쪽','1');to.type='number';to.min='1';
 body.append('선택할 쪽 (예 1-3, 5)',pages,'복제·이동 후 첫 위치 (쪽 번호)',to,'페이지 참조를 유지하는 새 사본을 만듭니다. 디지털 서명은 무효화될 수 있습니다.');
 const op=await choice('여러 페이지 관리',['오른쪽 회전','왼쪽 회전','복제','이동'],body);
 if(op>=0&&op<4)return arrange(pdf,pageSet(pages.value,pdf.getPageCount()),op,Number(to.value)-1);
}
export async function fill(pdf:PDF,values:Map<string,string|boolean>,font:Uint8Array){
 const form=pdf.getForm();if(!form)throw Error('입력 양식이 없습니다.');
 let embedded;
 for(const [name,value] of values){
  const item=form.getField(name);
  if(!item||item.isReadOnly())throw Error('수정할 수 없는 필드입니다.');
  if(typeof value==='boolean'){
   const box=form.getCheckbox(name);if(!box)throw Error(name);
   if(value)box.check();else box.uncheck();
  }else{
   const text=form.getTextField(name);if(!text||text.isPassword||text.isFileSelect)throw Error(name);
   if(/[^\x00-\x7f]/.test(value)){embedded??=pdf.embedFont(font);text.setFont(embedded)}
   text.setValue(value);
  }
 }
 form.updateAppearances();
 const bytes=await pdf.save(),check=(await PDF.load(bytes)).getForm();
 for(const [name,value] of values){
  const actual=typeof value==='boolean'?check?.getCheckbox(name)?.isChecked():check?.getTextField(name)?.getValue();
  if(actual!==value)throw Error('양식 값 재검증 실패 · '+name);
 }
 return bytes;
}
export async function formDialog(pdf:PDF,font:Uint8Array){
 const form=pdf.getForm(),body=document.createElement('div');body.className='preferences';
 const changes=new Map<string,string|boolean>();
 for(const item of form?.getFields()??[]){
  const box=form?.getCheckbox(item.name),text=form?.getTextField(item.name);
  if(item.isReadOnly()||(!box&&!text)||text?.isPassword||text?.isFileSelect)continue;
  const label=document.createElement('label'),input=field(item.name);
  if(box){input.type='checkbox';input.checked=box.isChecked()}
  if(text){input.value=text.getValue();if(text.maxLength>0)input.maxLength=text.maxLength}
  input.oninput=()=>changes.set(item.name,box?input.checked:input.value);
  label.append(item.alternateName||item.name,input);body.append(label);
 }
 if(!body.children.length)throw Error('입력 가능한 텍스트 또는 체크박스가 없습니다.');
 body.append('새 사본에 저장합니다. 기존 서명은 무효화될 수 있습니다.');
 if(await choice('PDF 양식 입력',['사본 만들기'],body)===0&&changes.size)return fill(pdf,changes,font);
}
