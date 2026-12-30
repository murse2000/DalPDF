import {strToU8,zipSync} from 'fflate';
import type {TextChar} from './text-selection';
export function rows(chars:TextChar[]){
 const lines:{y:number;chars:TextChar[]}[]=[];
 const sorted=chars.filter(c=>c.text.trim()).sort((a,b)=>a.box[1]-b.box[1]);
 for(const c of sorted){
  const y=c.box[1]+c.box[3]/2,previous=lines.at(-1);
  if(previous&&Math.abs(previous.y-y)<Math.max(.003,c.box[3]*.52))previous.chars.push(c);
  else lines.push({y,chars:[c]});
 }
 const anchors:number[]=[];
 const grouped=lines.map(line=>{
  const starts:number[]=[];
  const cells=[''];let end=-1;
  for(const {text,box:[x,,w]} of line.chars.sort((a,b)=>a.box[0]-b.box[0])){
   if(end<0||x-end>.023){
    if(end>=0)cells.push('');
    starts.push(x);
    if(!anchors.some(a=>Math.abs(a-x)<.018))anchors.push(x);
   }
   else if(end>=0&&x-end>.003)cells[cells.length-1]+=' ';
   cells[cells.length-1]+=text;end=x+w;
  }
  return {starts,cells};
 });
 anchors.sort((a,b)=>a-b);
 const max=Math.max(0,...grouped.map(g=>g.cells.length));
 if(anchors.length>Math.max(4,max*2))return grouped.map(g=>g.cells);
 return grouped.map(({starts,cells})=>{
  const row=anchors.map(()=>'');
  starts.forEach((x,i)=>{const k=anchors.findIndex(a=>Math.abs(a-x)<.018);row[k]+=cells[i]});
  return row;
 });
}
export function workbook(data:string[][],merge=false){
 const col=(i:number):string=>(i>=26?col(Math.floor(i/26)-1):'')+String.fromCharCode(65+i%26);
 const merges:string[]=[];
 if(merge)data.forEach((row,r)=>{
  for(let i=0;i<row.length;i++)if(row[i].trim()){
   let end=i;while(end+1<row.length&&!row[end+1].trim())end++;
   if(end>i)merges.push('<mergeCell ref="'+col(i)+(r+1)+':'+col(end)+(r+1)+'"/>');
   i=end;
  }
 });
 const xml=(s:string)=>strToU8('<?xml version="1.0" encoding="UTF-8"?>'+s);
 const esc=(s:string)=>s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
 const main='http://schemas.openxmlformats.org/spreadsheetml/2006/main',rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
 const link=(type:string,target:string)=>xml(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/${type}" Target="${target}"/></Relationships>`);
 const cells=data.map(row=>'<row>'+row.map(s=>'<c t="inlineStr"><is><t xml:space="preserve">'+esc(s)+'</t></is></c>').join('')+'</row>').join('');
 return zipSync({
  '[Content_Types].xml':xml('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'),
  '_rels/.rels':link('officeDocument','xl/workbook.xml'),
  'xl/workbook.xml':xml(`<workbook xmlns="${main}" xmlns:r="${rel}"><sheets><sheet name="DalPDF" sheetId="1" r:id="rId1"/></sheets></workbook>`),
  'xl/_rels/workbook.xml.rels':link('worksheet','worksheets/sheet1.xml'),
  'xl/worksheets/sheet1.xml':xml(`<worksheet xmlns="${main}"><sheetData>${cells}</sheetData>${merges.length?'<mergeCells count="'+merges.length+'">'+merges.join('')+'</mergeCells>':''}</worksheet>`)
 });
}
