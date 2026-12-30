import {test,expect} from 'vitest';
import {PageState} from '../src/page-state';
import {readingLayout} from '../src/geometry';
import {sparse} from '../src/recognition';
import {anchor,mark} from '../src/output';
import {PDF} from '@libpdf/core';
import {readFileSync} from 'node:fs';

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
