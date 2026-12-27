import {mkdirSync,copyFileSync} from 'node:fs';
mkdirSync('public/ocr',{recursive:true});
for(const lang of ['eng','kor','chi_sim','jpn']){
 const name=lang+'.traineddata.gz';
 copyFileSync('node_modules/@tesseract.js-data/'+lang+'/4.0.0_best_int/'+name,'public/ocr/'+name);
}
copyFileSync('node_modules/tesseract.js/dist/worker.min.js','public/ocr/worker.min.js');
copyFileSync('node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js','public/ocr/core.js');
copyFileSync('node_modules/tesseract.js-core/LICENSE','public/ocr/LICENSE.txt');

copyFileSync('node_modules/@libpdf/core/LICENSE.md','public/ocr/libpdf-license.txt');
copyFileSync('node_modules/fflate/LICENSE','public/ocr/fflate-license.txt');
copyFileSync('node_modules/tesseract.js/LICENSE.md','public/ocr/tesseract-license.txt');
