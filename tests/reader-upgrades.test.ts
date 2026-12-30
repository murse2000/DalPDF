import {test,expect} from 'vitest';
import {PageState} from '../src/page-state';
import {readingLayout} from '../src/geometry';
import {sparse} from '../src/recognition';
import {anchor,mark} from '../src/output';
import {PDF} from '@libpdf/core';
import {readFileSync,writeFileSync} from 'node:fs';

test('본문 수정은 해당 쪽만 무효화하며 편집 전후 번역을 각각 복구한다',()=>{
 const history=new PageState(),map=new Map([[0,'a'],[1,'b']]),skip=new Set([1]);
 const run=(op:string)=>history.change({op,page:1},2,2,[map,skip]);
 run('text');expect([...map]).toEqual([[0,'a']]);expect(skip.size).toBe(0);
 map.set(1,'new');run('undo');expect(map.get(1)).toBe('b');expect(skip.has(1)).toBe(true);
 run('redo');expect(map.get(1)).toBe('new');
 run('add_highlight');run('undo');expect(map.get(1)).toBe('new');
});
test('쪽 이동, 삭제, 빈 쪽 추가, 병합 이후에도 같은 원문에 대응한다',()=>{
 const history=new PageState(),map=new Map([[0,'a'],[1,'b'],[2,'c']]);
 history.change({op:'move_page',from:2,to:0},3,3,[map]);
 expect(map.get(0)).toBe('c');
 history.change({op:'delete_page',page:1},3,2,[map]);expect(map.get(1)).toBe('b');
 history.change({op:'insert_blank_page',index:0},2,3,[map]);expect(map.get(1)).toBe('c');
 history.change({op:'merge'},3,5,[map]);expect(map.get(2)).toBe('b');
 history.change({op:'undo'},5,3,[map]);history.change({op:'undo'},3,2,[map]);
 history.change({op:'undo'},2,3,[map]);expect(map.get(1)).toBe('a');
});
test('번호만 있는 쪽은 OCR 대상이고 충분한 본문은 건너뛴다',()=>{
 const char={text:'1',box:[0,.95,.01,.01] as [number,number,number,number]};
 expect(sparse({chars:[char]})).toBe(true);
 expect(sparse({chars:Array(100).fill(char)})).toBe(false);
});
test('한 쪽·두 쪽·가로·연속 보기에서 페이지 영역이 겹치지 않는다',()=>{
 const pages=[{width:600,height:800},{width:800,height:600},{width:500,height:900}];
 const layout=(mode:string)=>readingLayout(pages,900,null,mode,1);
 const pair=layout('spread');
 expect(pair.offsets[1]).toBe(pair.offsets[0]);expect(pair.offsets[2]).toBeGreaterThan(pair.heights[0]);
 expect(pair.left[0]+pair.widths[0]/2).toBeLessThan(pair.left[1]-pair.widths[1]/2);
 expect(layout('single').height).toBe(layout('single').heights[1]+56);
 expect(layout('horizontal').left[2]).toBeGreaterThan(1800);
 expect(layout('continuous').offsets[1]).toBeGreaterThan(1000);
});
test.each([[0,20,40],[90,90,30],[180,100,200],[270,30,210]])('회전 %i°에서 표시 좌표를 PDF 좌표로 변환',async(angle,x,y)=>{
 const pos=anchor({x:10,y:20,w:100,h:200},angle,10,20);
 expect([pos.x,pos.y]).toEqual([x,y]);expect(pos.rotate.origin).toEqual({x,y});
 const pdf=PDF.create(),page=pdf.addPage({width:100,height:200});
 page.setRotation(angle as 0|90|180|270);
 const stamp=new Uint8Array(readFileSync('public/dalpdf-icon.png'));
 const bytes=await mark(await pdf.save(),{stamp,rect:{x:.1,y:.1,w:.5,h:.4},header:'문서',number:true},0,readFileSync('public/fonts/sans.ttf'));
 const saved=await PDF.load(bytes);
 expect(saved.getPages()[0].rotation).toBe(angle);
});

import {matches} from '../src/explore';
test('검색은 한 쪽의 여러 결과 및 한 글리프의 여러 문자를 원래 위치로 연결한다',()=>{
 const chars=['A','bc',' ', 'a','B','c'].map(text=>({text,box:[0,0,1,1] as [number,number,number,number]}));
 expect(matches(chars,'abc',4).map(h=>[h.page,h.start,h.end])).toEqual([[4,0,2],[4,3,6]]);
 expect(matches(chars,' ',0)).toEqual([]);
});

import {rows,workbook} from '../src/sheet';
import {unzipSync,strFromU8} from 'fflate';
test('표의 빠진 열과 선택 병합을 XLSX에 반영한다',()=>{
 const data=rows([[0,0],[0,.1],[.4,.1]].map(([x,y])=>({text:'열',box:[x,y,.02,.02]})));
 expect(data).toEqual([['열',''],['열','열']]);
 const xml=(merge:boolean)=>strFromU8(unzipSync(workbook(data,merge))['xl/worksheets/sheet1.xml']);
 expect(xml(true)).toContain('A1:B1');expect(xml(false)).not.toContain('mergeCells');
});

import {arrange,fill,pageSet} from '../src/advanced-edit';
import {PDFLinkAnnotation} from '@libpdf/core';
test('여러 페이지 이동 후 내부 링크의 목적지가 같은 페이지를 가리킨다',async()=>{
 const pdf=PDF.create(),first=pdf.addPage(),target=pdf.addPage({width:111,height:222});pdf.addPage();
 first.addLinkAnnotation({rect:{x:1,y:2,width:30,height:10},destination:{page:target,type:'Fit'}});
 const bytes=await arrange(pdf,pageSet('2,3',3),3,0);
 const [a,,b]=(await PDF.load(bytes)).getPages();
 expect(a.width).toBe(111);
 const link=b.getAnnotations()[0] as PDFLinkAnnotation;
 expect(link.destination?.page.toString()).toBe(a.ref.toString());
});
test('페이지 범위 검증, 여러 쪽 복제 및 일괄 회전',async()=>{
 expect(()=>pageSet('0,3',2)).toThrow();
 const pdf=PDF.create();pdf.addPage();pdf.addPage();
 const dup=await PDF.load(await arrange(pdf,[0,1],2,1));
 expect(dup.getPageCount()).toBe(4);
 const rotated=await PDF.load(await arrange(dup,[0,2],0,0));
 expect(rotated.getPages().map(p=>p.rotation)).toEqual([90,0,90,0]);
});
test('한글 양식 입력 및 체크박스의 실제 필드 값을 사본에서 다시 읽는다',async()=>{
 const pdf=PDF.create(),page=pdf.addPage(),form=pdf.getOrCreateForm();
 const name=form.createTextField('name'),box=form.createCheckbox('ok');
 page.drawField(name,{x:10,y:500,width:200,height:24});page.drawField(box,{x:10,y:440,width:20,height:20});
 const bytes=await fill(await PDF.load(await pdf.save()),new Map<string,string|boolean>([['name','홍길동'],['ok',true]]),readFileSync('public/fonts/sans.ttf'));
 if(process.env.DALPDF_FORM_QA)writeFileSync('artifacts/form07.pdf',bytes);
 const saved=await PDF.load(bytes);
 expect(saved.getForm()?.getCheckbox('ok')?.isChecked()).toBe(true);
 expect(saved.getForm()?.getTextField('name')?.getValue()).toBe('홍길동');
});

import {PdfArray,PdfDict,PdfName,PdfString,PdfNumber,type PdfRef} from '@libpdf/core';
test('목차와 목적 페이지 참조를 유지한 채 순서를 바꾼다',async()=>{
 const source=PDF.create();source.addPage();const end=source.addPage({width:320,height:280});
 const root=PdfDict.of({Type:PdfName.of('Outlines'),Count:PdfNumber.of(1)});
 const rootRef=source.register(root);
 const item=source.register(PdfDict.of({Parent:rootRef,Title:PdfString.fromString('Last'),Dest:PdfArray.of(end.ref,PdfName.of('Fit'))}));
 root.set('First',item);root.set('Last',item);source.getCatalog().set('Outlines',rootRef);
 const saved=await PDF.load(await arrange(await PDF.load(await source.save()),[1],3,0));
 const get=(dict:PdfDict,key:string)=>saved.getObject(dict.get(key) as PdfRef) as PdfDict;
 const entry=get(get(saved.getCatalog(),'Outlines'),'First');
 expect(entry.getArray('Dest')?.at(0)?.toString()).toBe(saved.getPages()[0].ref.toString());
 expect(saved.getPages()[0].width).toBe(320);
});
