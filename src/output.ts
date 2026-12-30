import {PDF} from '@libpdf/core';
import {decode} from './copies';
import type {PageText} from './text-selection';

export type Size={width:number;height:number};
export interface Source {
 pages:Size[];
 current:number;
 render:(page:number,width:number)=>Promise<string>;
 bytes:()=>Promise<Uint8Array>;
 text:(page:number)=>Promise<PageText>;
}
export async function canvasFor(url:string){
 const image=new Image();image.src=url;await image.decode();
 const c=document.createElement('canvas');c.width=image.naturalWidth;c.height=image.naturalHeight;
 c.getContext('2d')!.drawImage(image,0,0);return c;
}
export async function lossless(bytes:Uint8Array){
 const pdf=await PDF.load(bytes);
 return pdf.save({compressStreams:true,compressionThreshold:32,useXRefStream:true});
}
export type Rect={x:number;y:number;w:number;h:number};
export async function flatten(source:Source,dpi:number,quality:number,mask?:Rect,preview?:(s:string)=>void){
 const pdf=PDF.create();
 for(const [index,{width,height}] of source.pages.entries()){
  const canvas=await canvasFor(await source.render(index,Math.round(width*dpi/72)));
  if(mask&&index===source.current){
   const ctx=canvas.getContext('2d')!;
   const x=Math.floor(canvas.width*mask.x),y=Math.floor(canvas.height*mask.y);
   ctx.fillStyle='#000';ctx.fillRect(x,y,Math.ceil(canvas.width*(mask.x+mask.w))-x,Math.ceil(canvas.height*(mask.y+mask.h))-y);
  }
  const url=mask?canvas.toDataURL():canvas.toDataURL('image/jpeg',quality);
  if(index===source.current)preview?.(url);
  const image=pdf.embedImage(decode(url.split(',')[1]));
  pdf.addPage({width,height}).drawImage(image,{x:0,y:0,width,height});
  canvas.width=0;
 }
 return pdf.save();
}

export type Marks={watermark?:string;header?:string;footer?:string;number?:boolean;stamp?:Uint8Array;rect?:Rect;ocr?:Map<number,PageText>};
export function anchor(box:Rect,angle:number,x:number,y:number){
 const [u,v]=angle===90?[box.w-y,x]:angle===180?[box.w-x,box.h-y]:angle===270?[y,box.h-x]:[x,y];
 const origin={x:box.x+u,y:box.y+v};
 return {...origin,rotate:{angle,origin}};
}
export async function mark(bytes:Uint8Array,marks:Marks,current:number,fontBytes:Uint8Array){
 const pdf=await PDF.load(bytes),font=pdf.embedFont(fontBytes);
 const image=marks.stamp?pdf.embedImage(marks.stamp):undefined;
 for(const [i,page] of pdf.getPages().entries()){
  const {width,height}=page;
  const recognized=marks.ocr?.get(i);
  if(!recognized&&marks.ocr||image&&i!==current)continue;
  const box=page.getCropBox();
  const at=(x:number,y:number)=>anchor({...box,w:box.width,h:box.height},page.rotation,x,y);
  if(image&&marks.rect){
   const {x,y,w,h}=marks.rect;
   const scale=Math.min(w*width/image.width,h*height/image.height);
   page.drawImage(image,{...at(x*width,(1-y)*height-image.height*scale),width:image.width*scale,height:image.height*scale});
  }
  if(marks.header)page.drawText(marks.header,{font,size:10,...at(24,height-18)});
  if(marks.footer)page.drawText(marks.footer,{font,size:10,...at(24,12)});
  if(marks.number)page.drawText(String(i+1),{font,size:10,...at(width-36,12)});
  if(marks.watermark)page.drawText(marks.watermark,{font,size:Math.min(46,width*.7/marks.watermark.length),opacity:.22,...at(width*.15,height*.5)});
  if(recognized)for(const {text,box:[x,y,,h]} of recognized.chars){
   if(text.trim())page.drawText(text,{font,size:Math.max(1,h*height*.85),opacity:0,...at(x*width,(1-y-h)*height)});
  }
 }
 return pdf.save({subsetFonts:true});
}
