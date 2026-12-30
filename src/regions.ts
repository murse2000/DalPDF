import {choice,decode} from './copies';
import {canvasFor,type Rect} from './output';
export async function region(url:string,remove:boolean,title?:string){
 const canvas=await canvasFor(url),ctx=canvas.getContext('2d')!,original=ctx.getImageData(0,0,canvas.width,canvas.height);
 canvas.className='selection-sheet';
 const point=(e:PointerEvent)=>{
  const b=canvas.getBoundingClientRect(),unit=(v:number)=>Math.max(0,Math.min(1,v));
  return {x:unit((e.clientX-b.left)/b.width),y:unit((e.clientY-b.top)/b.height)};
 };
 let start:ReturnType<typeof point>|undefined,rect:Rect|undefined;
 canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);start=point(e);rect=undefined;ctx.putImageData(original,0,0)};
 canvas.onpointermove=e=>{
  if(!start)return;
  const p=point(e),x=Math.min(start.x,p.x),y=Math.min(start.y,p.y),w=Math.abs(start.x-p.x),h=Math.abs(start.y-p.y);
  rect={x,y,w,h};ctx.putImageData(original,0,0);ctx.fillStyle=remove?'#000':'#387ddc88';
  ctx.fillRect(x*canvas.width,y*canvas.height,w*canvas.width,h*canvas.height);
 };
 canvas.onpointerup=()=>{start=undefined};
 if(await choice(title??(remove?'삭제할 영역을 드래그하세요 · 현재 쪽':'서명·도장 위치와 크기를 드래그하세요'),['영역 선택'],canvas)!==0)return;
 if(!rect||rect.w<.005||rect.h<.005)throw Error('영역을 다시 선택하세요.');
 return rect;
}
export async function signature(){
 const body=document.createElement('div'),file=document.createElement('input'),canvas=document.createElement('canvas');
 file.type='file';file.accept='image/png,image/jpeg';canvas.width=560;canvas.height=180;canvas.className='sign-sheet';
 body.append('직접 서명하거나 PNG·JPEG를 선택하세요.',canvas,file);
 const ctx=canvas.getContext('2d')!;ctx.lineWidth=3;ctx.lineCap='round';let ink=false;
 canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);ctx.beginPath();ctx.moveTo(e.offsetX*560/canvas.clientWidth,e.offsetY*180/canvas.clientHeight)};
 canvas.onpointermove=e=>{if(canvas.hasPointerCapture(e.pointerId)){ink=true;ctx.lineTo(e.offsetX*560/canvas.clientWidth,e.offsetY*180/canvas.clientHeight);ctx.stroke()}};
 if(await choice('서명·도장 이미지',['위치 선택'],body)!==0)return;
 if(file.files?.length)return new Uint8Array(await file.files[0].arrayBuffer());
 if(!ink)throw Error('서명이나 이미지가 필요합니다.');
 return decode(canvas.toDataURL().split(',')[1]);
}
