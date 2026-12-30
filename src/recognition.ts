import type {PageText,TextChar} from './text-selection';
import type {Line} from 'tesseract.js';
import type {Source} from './output';
export function linesToText(lines:Line[],width:number,height:number):PageText{
 const chars:TextChar[]=[];
 for(const line of lines){
  for(const [i,word] of line.words.entries()){
   const {x0,y0,x1,y1}=word.bbox;
   if(i)chars.push({text:' ',box:[x0/width,y0/height,0,(y1-y0)/height]});
   const letters=Array.from(word.text),step=(x1-x0)/letters.length;
   letters.forEach((text,j)=>chars.push({text,box:[(x0+j*step)/width,y0/height,step/width,(y1-y0)/height]}));
  }
  chars.push({text:'\n',box:[0,0,0,0]});
 }
 return {chars};
}
export function sparse(data:PageText){
 const ink=data.chars.filter(c=>c.text.trim());
 return ink.length<35 && ink.reduce((a,c)=>a+c.box[2]*c.box[3],0)<.025;
}
export async function recognize(source:Source,language:string,pages:number[],progress:(s:string)=>void,force=false){
 const {createWorker,OEM}=await import('tesseract.js');
 const base=new URL('/ocr/',location.href).href;
 const worker=await createWorker(language,OEM.LSTM_ONLY,{workerPath:base+'worker.min.js',workerBlobURL:false,corePath:base+'core.js',langPath:base.slice(0,-1),cacheMethod:'none'});
 const results=new Map<number,PageText>();
 try{
  for(const page of pages){
   progress('문자 인식 중 · '+(page+1)+'쪽');
   const native=await source.text(page);
   if(!force&&!sparse(native))continue;
   const img=new Image();img.src=await source.render(page,2100);await img.decode();
   const {data}=await worker.recognize(img,{}, {blocks:true,text:true});
   const lines=(data.blocks??[]).flatMap(b=>b.paragraphs.flatMap(p=>p.lines));
   if(data.text.trim())results.set(page,linesToText(lines,img.naturalWidth,img.naturalHeight));
  }
 }finally{await worker.terminate()}
 return results;
}
