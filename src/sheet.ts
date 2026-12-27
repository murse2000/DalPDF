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
 return lines.map(line=>{
  const cells=[''];let end=-1;
  for(const {text,box:[x,,w]} of line.chars.sort((a,b)=>a.box[0]-b.box[0])){
   if(end>=0&&x-end>.023)cells.push('');
   else if(end>=0&&x-end>.003)cells[cells.length-1]+=' ';
   cells[cells.length-1]+=text;end=x+w;
  }
  return cells;
 });
}
export function workbook(data:string[][]){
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
  'xl/worksheets/sheet1.xml':xml(`<worksheet xmlns="${main}"><sheetData>${cells}</sheetData></worksheet>`)
 });
}
