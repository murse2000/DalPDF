import {open} from '@tauri-apps/plugin-dialog';
import {choice,destination,protection,writeCopy} from './copies';
import {flatten,lossless,mark,type Source,type Marks} from './output';
import {recognize} from './recognition';
import {region,signature} from './regions';
import {rows,workbook} from './sheet';
import type {PageText} from './text-selection';

interface Host extends Source {
 encrypted:boolean;
 structured:boolean;
 recognized:Map<number,PageText>;
 refresh:()=>void;
 compare:()=>Promise<void>;
 status:(message:string)=>void;
}
const font=async()=>new Uint8Array(await (await fetch('/fonts/sans.ttf')).arrayBuffer());
const form=(html:string)=>{const body=document.createElement('div');body.innerHTML=html;return body};
async function labels(){
 const body=form('<label>워터마크<input maxlength="60"></label><label>머리글<input maxlength="60"></label><label>바닥글<input maxlength="60"></label><label><input type="checkbox" checked> 페이지 번호</label>');
 if(await choice('모든 페이지에 표시',['적용'],body)!==0)return;
 const [watermark,header,footer,number]=body.querySelectorAll('input');
 return {watermark:watermark.value,header:header.value,footer:footer.value,number:number.checked};
}
async function batch(){
 const body=form('<label>여러 PDF 선택<input type="file" accept=".pdf" multiple></label><p>새 파일로 저장합니다. 암호 파일은 건너뜁니다. 디지털 서명은 유지되지 않습니다.</p>');
 const action=await choice('일괄 처리',['무손실 압축','워터마크·쪽 번호'],body);
 const files=Array.from(body.querySelector('input')!.files??[]);
 if(action<0||action>1||!files.length)return;
 const options=action===1?await labels():undefined;
 if(action===1&&!options)return;
 const dir=await open({directory:true,multiple:false});if(!dir)return;
 const {PDF}=await import('@libpdf/core'),ttf=options?await font():null;
 const report=document.createElement('pre');
 for(const file of files){
  try{
   const bytes=new Uint8Array(await file.arrayBuffer());
   if((await PDF.load(bytes)).isEncrypted)throw Error('암호 문서');
   const out=options&&ttf?await mark(bytes,options,0,ttf):await lossless(bytes);
   await writeCopy(dir+'/'+file.name.replace(/\.pdf$/i,'')+'-DalPDF.pdf',out);
   report.textContent+=file.name+' · 저장 완료\n';
  }catch(e){report.textContent+=file.name+' · '+String(e)+'\n'}
 }
 await choice('일괄 처리 결과',[],report);
}
async function excel(h:Host){
 const data=rows((await h.text(h.current)).chars);
 if(!data.length)throw Error('문자 인식을 먼저 실행하세요.');
 const editor=document.createElement('textarea');editor.rows=15;editor.wrap='off';
 editor.value=data.map(r=>r.join('\t')).join('\n');
 const body=form('<p>현재 쪽의 글자 간격으로 열을 추정합니다. 탭으로 열을 구분해 수정하세요.</p><label><input type="checkbox"> 셀 오른쪽의 빈 열을 병합 (추정)</label>');body.append(editor);
 if(await choice(h.encrypted?'암호 없는 Excel 파일로 저장됩니다':'표 확인 · 현재 쪽',['Excel 저장'],body)!==0)return;
 const path=await destination('표','xlsx');
 if(path)await writeCopy(path,workbook(editor.value.split('\n').map(r=>r.split('\t')),body.querySelector('input')!.checked));
}
async function scan(h:Host){
 const body=form('<label>인식 언어<select><option value="kor+eng">한국어 + 영어</option><option value="eng">영어</option><option value="chi_sim+eng">중국어 간체 + 영어</option><option value="jpn+eng">일본어 + 영어</option></select></label><label><input type="checkbox"> 기존 글자 수와 관계없이 강제 인식</label><p>기본값은 글자가 없거나 페이지 번호처럼 적은 쪽만 인식합니다.</p>');
 const action=await choice('오프라인 문자 인식',['현재 쪽','전체 문서'],body);
 if(action!==0&&action!==1)return;
 const result=await recognize(h,body.querySelector('select')!.value,action===0?[h.current]:h.pages.map((_,i)=>i),h.status,body.querySelector('input')!.checked);
 for(const [i,data] of result)h.recognized.set(i,data);
 h.refresh();
 const preview=document.createElement('textarea');preview.readOnly=true;preview.rows=12;
 preview.value=[...h.recognized].map(([page,d])=>(page+1)+'쪽\n'+d.chars.map(c=>c.text).join('')).join('\n');
 await choice('새로 인식한 페이지 '+result.size+'개 · 검색 및 번역 가능',[],preview);
}
async function compress(h:Host){
 const body=form('<label>압축 방식<select><option value="0">무손실 · 스트림 압축</option><option value="150">균형 · 150 DPI</option><option value="96">작은 용량 · 96 DPI</option><option value="custom">직접 지정</option></select></label><label>직접 지정 DPI<input type="number" value="120" min="72" max="300"></label><label>JPEG 품질 (%)<input type="number" value="78" min="20" max="100"></label><p>무손실 외에는 모든 쪽이 이미지로 바뀌며 검색·링크·양식이 사라집니다. 출력 해상도는 최대 2600 × 4000픽셀입니다.</p>');
 if(await choice('PDF 압축',['미리보기'],body)!==0)return;
 const mode=body.querySelector('select')!.value,[resolution,quality]=body.querySelectorAll('input');
 if(!resolution.value||!quality.value||!quality.checkValidity()||!resolution.checkValidity())throw Error('DPI 72~300, 품질 20~100을 입력하세요.');
 const dpi=Number(mode==='custom'?resolution.value:mode),bytes=await h.bytes();
 const img=new Image();img.className='selection-sheet';
 const result=dpi?await flatten(h,dpi,Number(quality.value)/100,undefined,url=>img.src=url):await lossless(bytes);
 if(!dpi)img.src=await h.render(h.current,800);
 if(await choice('작업본 '+Math.ceil(bytes.length/1024)+' → '+Math.ceil(result.length/1024)+' KB',['사본 저장'],img)===0)return result;
}
export async function tools(h:Host){
 const action=await choice('문서 도구',['PDF 압축','문자 인식','검색 가능한 PDF','번역 비교·수정','서명·도장','워터마크·쪽 번호','영역 영구 삭제','표 → Excel','일괄 처리','양식 입력','여러 페이지 관리']);
 if(action===1)return scan(h);
 if(action===3)return h.compare();
 if(action===7)return excel(h);
 if(action===8)return batch();
 if(action===9||action===10){
  if(h.encrypted&&h.structured)throw Error('암호화된 문서의 양식과 목차 보존을 보장할 수 없어 중단했습니다.');
  const {formDialog,arrangeDialog}=await import('./advanced-edit');
  const {PDF}=await import('@libpdf/core'),pdf=await PDF.load(await h.bytes());
  const data=action===9?await formDialog(pdf,await font()):await arrangeDialog(pdf,h.current);
  if(!data)return;
  const password=await protection(h.encrypted);if(password===null)return;
  const path=await destination('DalPDF-편집');if(path){await writeCopy(path,data,password);h.status('사본을 저장했습니다.')}
  return;
 }
 if(![0,2,4,5,6].includes(action))return;
 if(h.structured&&await choice('사본의 서명·양식·책갈피가 유지되지 않을 수 있습니다.',['계속'])!==0)return;
 let redaction:[number,number[]]|undefined;
 let bytes:Uint8Array|undefined,marks:Marks|undefined;
 if(action===0)bytes=await compress(h);
 if(action===2){
  if(!h.recognized.size)throw Error('문자 인식부터 실행하세요.');
  marks={ocr:h.recognized};
 }
 if(action===4){
  const stamp=await signature();if(!stamp)return;
  const rect=await region(await h.render(h.current,1100),false);if(!rect)return;
  marks={stamp,rect};
 }
 if(action===5)marks=await labels();
 if(action===6){
  const rect=await region(await h.render(h.current,1400),true);if(!rect)return;
  if(await choice('선택 영역을 지우고 전체 문서를 이미지로 저장합니다. 원본은 유지됩니다.',['새 사본 만들기'])!==0)return;
  await h.bytes();
  redaction=[h.current,[rect.x,rect.y,rect.w,rect.h]];
  bytes=await flatten(h,180,1,rect);
 }
 if(marks)bytes=await mark(await h.bytes(),marks,h.current,await font());
 if(!bytes)return;
 const password=await protection(h.encrypted);if(password===null)return;
 const path=await destination('DalPDF-사본');
 if(path){await writeCopy(path,bytes,password,redaction);h.status('사본을 저장했습니다.')}
}
