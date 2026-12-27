import {test,expect,vi} from 'vitest';
import {readFileSync} from 'node:fs';
import {unzipSync,strFromU8} from 'fflate';
import {PDF} from '@libpdf/core';
import {protect,decode,encode} from '../src/copies';
import {lossless,mark} from '../src/output';
import {rows,workbook} from '../src/sheet';
import {RecoveryManager} from '../src/recovery';
import {linesToText} from '../src/recognition';
import {textOf} from '../src/text-selection';
import type {Line} from 'tesseract.js';

test('PDF 보호와 정상 암호 재열기',async()=>{
 const doc=PDF.create();doc.addPage().drawText('Example');
 const bytes=await protect(await doc.save(),'safecopy');
 const reopened=await PDF.load(bytes,{credentials:'safecopy'});
 expect(reopened.isEncrypted).toBe(true);
 expect(reopened.isAuthenticated).toBe(true);
 expect(reopened.getPages()).toHaveLength(1);
 expect(encode(decode(encode(bytes)))).toBe(encode(bytes));
});
test('한글 워터마크와 번호를 넣고 다시 압축해도 페이지가 유지된다',async()=>{
 const doc=PDF.create();doc.addPage();doc.addPage();
 const bytes=await mark(await doc.save(),{number:true,watermark:'검토용',header:'작업',footer:'사본'},0,readFileSync('public/fonts/sans.ttf'));
 const pdf=await PDF.load(await lossless(bytes));
 expect(pdf.getPages()).toHaveLength(2);
});
test('표 열 간격과 수식으로 실행되지 않는 문자열',()=>{
 const table=rows([{text:'=1+1',box:[0,.1,.1,.02]},{text:'<&',box:[.5,.1,.1,.02]}]);
 expect(table).toEqual([['=1+1','<&']]);
 const xml=strFromU8(unzipSync(workbook(table))['xl/worksheets/sheet1.xml']);
 expect(xml).toContain('inlineStr');expect(xml).toContain('&lt;&amp;');expect(xml).not.toContain('<f>');
});
test('OCR 단어 좌표와 줄바꿈',()=>{
 const line={words:[{text:'문서',bbox:{x0:10,x1:50,y0:20,y1:40}}]} as Line;
 const data=linesToText([line],100,100);
 expect(data.chars[1].box).toEqual([.3,.2,.2,.2]);expect(textOf(data.chars)).toBe('문서\n');
});
test('실패한 복구 기록은 한 번 재시도한다',async()=>{
 vi.useFakeTimers();
 try{
  const api=vi.fn().mockRejectedValueOnce(Error('full')).mockResolvedValue(true),report=vi.fn();
  const manager=new RecoveryManager(api,10,report);manager.setDir('dir');manager.schedule();
  await vi.advanceTimersByTimeAsync(5010);
  expect(api).toHaveBeenCalledTimes(2);expect(report.mock.calls[0][0]).toContain('실패');expect(report.mock.calls[1][0]).toContain('복구본 저장');
 }finally{vi.useRealTimers()}
});
