// 빌드된 Windows 앱을 WebView2 원격 디버깅으로 실행해 암호 PDF·페이지 관리·병합·비교·접근성 흐름을 검증합니다.
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync, spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';

if (process.platform !== 'win32') {
    console.error('Windows UI 검증은 Windows에서만 실행합니다.');
    process.exit(1);
}

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const exe = path.resolve(process.argv[2] ?? path.join(root, 'src-tauri/target/release/dalpdf.exe'));
const pdf = path.join(root, 'tests/encrypted.pdf');
// 병합·비교 대상은 전체 권한이 있는 AES-256 암호 문서를 사용합니다.
const otherPdf = path.join(root, 'tests/encrypted.pdf');
const otherPath = path.join(root, 'tests/sample.pdf');
const password = 'dalpdf-open';
const port = Number(process.env.DALPDF_UI_PORT ?? 9265);
const base = `http://127.0.0.1:${port}`;
const axeSource = fs.readFileSync(path.join(root, 'node_modules/axe-core/axe.min.js'), 'utf8');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function ensureResources() {
    const created = [];
    const directory = path.dirname(exe);
    for (const [link, target] of [
        ['pdfium-win', path.join(root, 'src-tauri/pdfium-win')],
        ['translation', path.join(root, 'src-tauri/translation')],
        ['licenses', path.join(root, 'licenses')],
    ]) {
        const destination = path.join(directory, link);
        if (!fs.existsSync(target)) throw new Error(`리소스가 없습니다: ${target}`);
        if (fs.existsSync(destination)) continue;
        fs.symlinkSync(target, destination, 'junction');
        created.push(destination);
    }
    return created;
}

async function evaluate(send, expression) {
    const response = await send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true});
    if (response.result?.exceptionDetails) throw new Error(response.result.exceptionDetails.exception?.description ?? 'CDP 평가 실패');
    return response.result?.result?.value;
}

const snapshot = `(() => {
    if(!document.body||!document.getElementById('app'))return {};
    const page0 = document.querySelector('.pdf-page[data-page="0"]');
    return {
        firstShown: Boolean(page0?.querySelector(':scope > img')?.naturalWidth),
        paired: [...document.querySelectorAll('.paired img')].filter(i=>i.naturalWidth>0).length===2,
        hit: Boolean(document.querySelector('.target-hit')),
        light: document.documentElement.classList.contains('light'),
        floating: document.getElementById('selection-tools')?.hidden===false,
        fullscreen: document.body.classList.contains('focus-reader'),
        tabCount: document.querySelectorAll('#doc-tabs [aria-current]').length,
        rendered: Boolean(document.querySelector('.pdf-page > img')?.naturalWidth),
        welcome: document.getElementById('welcome')?.hidden===false && !document.querySelector('dialog[open]'),
        toolCount: document.querySelectorAll('.work-dialog[open] button').length,
        idle: document.getElementById('busy')?.hidden && !document.getElementById('app')?.hasAttribute('aria-busy'),
        dialogOpen: document.getElementById('password-dialog')?.open ?? false,
        filename: document.getElementById('password-filename')?.textContent ?? '',
        errorHidden: document.getElementById('password-error')?.hidden ?? true,
        errorText: document.getElementById('password-error')?.textContent ?? '',
        docName: document.getElementById('filename')?.textContent ?? '',
        meta: document.getElementById('filemeta')?.textContent ?? '',
        workspaceHidden: document.getElementById('workspace')?.hidden ?? true,
        pages: document.querySelectorAll('.pdf-page').length,
        items: document.querySelectorAll('.page-item').length,
        firstLandscape: page0 ? parseFloat(page0.style.width) > parseFloat(page0.style.height) : false,
        testApi: Boolean(window.__dalpdfTest),
        compareFile: document.getElementById('compare-file')?.textContent ?? '',
        compareCards: document.querySelectorAll('#compare-results .ai-card').length,
        undoDisabled: document.getElementById('undo')?.disabled ?? true,
        toast: document.getElementById('toast')?.textContent ?? '',
    };
})()`;

async function waitFor(send, label, predicate, timeout = 15000) {
    const started = Date.now();
    for (;;) {
        const state = await evaluate(send, snapshot);
        if (state && predicate(state)) return state;
        if (Date.now() - started > timeout) throw new Error(`${label} 시간 초과: ${JSON.stringify(state)}`);
        await sleep(200);
    }
}

async function submitPassword(send, value) {
    await evaluate(send, `(() => { const input = document.getElementById('password-input'); input.value = ${JSON.stringify(value)}; document.getElementById('password-submit').click(); return true; })()`);
}

async function checkAccessibility(send, label) {
    // axe-core를 여러 번 평가하므로 전역 선언 충돌을 막기 위해 함수 범위에서 실행합니다.
    await evaluate(send, `(() => { ${axeSource}\n; return true; })()`);
    const violations = await evaluate(send, `axe.run(document, {runOnly: {type: 'tag', values: ['wcag2a', 'wcag2aa']}}).then(result => result.violations.map(v => ({id: v.id, impact: v.impact, nodes: v.nodes.length,targets:v.nodes.slice(0,3).map(n=>n.target)})))`);
    console.log(`접근성 검사(${label}):`, JSON.stringify(violations));
    const serious = (violations ?? []).filter(v => v.impact === 'critical' || v.impact === 'serious');
    if (serious.length) throw new Error(`접근성 위반(${label}): ${JSON.stringify(serious)}`);
}

function diagnostics() {
    try {
        const script = [
            "$ErrorActionPreference='SilentlyContinue'",
            "'--- webview2 runtime ---'",
            "Get-ChildItem \"${env:ProgramFiles(x86)}\\Microsoft\\EdgeWebView\\Application\" | Select-Object -ExpandProperty Name",
            "Get-ItemProperty 'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}' | Select-Object -ExpandProperty pv",
            "'--- processes ---'",
            "Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'dalpdf|msedgewebview2' } | ForEach-Object { \"$($_.ProcessId) $($_.ParentProcessId) $($_.Name) $($_.CommandLine)\" }",
            "'--- listening ---'",
            `Get-NetTCPConnection -State Listen | Where-Object { $_.LocalPort -eq ${port} } | ForEach-Object { "$($_.LocalAddress):$($_.LocalPort) pid=$($_.OwningProcess)" }`,
            "'--- user data ---'",
            "Get-ChildItem \"$env:LOCALAPPDATA\\com.dalbear.dalpdf\" -Recurse -Depth 2 | Select-Object -ExpandProperty FullName",
        ].join('; ');
        return execFileSync('powershell', ['-NoProfile', '-Command', script], {encoding: 'utf8', timeout: 20000});
    } catch (error) {
        return `diagnostics failed: ${error.message}`;
    }
}

let profile;
let child = null;
let socket = null;
let appLogs = '';
const created = [];
try {
    if (!fs.existsSync(exe)) throw new Error(`빌드된 앱이 없습니다: ${exe}`);
    created.push(...ensureResources());
    // ui-smoke 빌드에서만 DALPDF_UI_DEBUG_PORT가 WebView2 DevTools 포트와 테스트 API를 엽니다.
    process.env.DALPDF_UI_DEBUG_PORT = String(port);
    console.log(`node ${process.version}, WebView2 debug port ${port}`);
    // Keep test history, pins and settings out of the regular WebView2 profile.
    fs.mkdirSync(path.join(root,'artifacts'),{recursive:true});
    profile = fs.mkdtempSync(path.join(root,'artifacts','webview-qa-'));
    const inputs = process.env.DALPDF_READER_QA
        ? [pdf, path.join(root,'tests','encrypted-restricted.pdf'), path.join(profile,'없는 문서.pdf'), otherPath, otherPath.toUpperCase()]
        : [pdf];
    child = spawn(exe, inputs, {stdio: ['ignore', 'pipe', 'pipe'],env:{...process.env,WEBVIEW2_USER_DATA_FOLDER:profile}});
    child.stdout?.on('data', chunk => { appLogs = (appLogs + chunk).slice(-4000); });
    child.stderr?.on('data', chunk => { appLogs = (appLogs + chunk).slice(-4000); });
    const target = await (async () => {
        const started = Date.now();
        let lastError = '';
        while (Date.now() - started < 60000) {
            if (child.exitCode !== null) throw new Error(`앱이 실행 중 종료되었습니다 (code ${child.exitCode}): ${appLogs}`);
            try {
                const list = await (await fetch(`${base}/json`)).json();
                const page = list.find(item => item.type === 'page');
                if (page) return page;
                lastError = 'page target 없음';
            } catch (error) { lastError = String(error); }
            await sleep(300);
        }
        throw new Error(`WebView2 디버깅 대상에 연결하지 못했습니다 (${lastError}): ${appLogs}`);
    })();

    socket = new WebSocket(target.webSocketDebuggerUrl);
    const pending = new Map();
    let sequence = 0;
    socket.addEventListener('message', event => {
        const message = JSON.parse(event.data);
        if (message.id && pending.has(message.id)) {
            pending.get(message.id)(message);
            pending.delete(message.id);
        }
    });
    await new Promise((resolve, reject) => {
        socket.addEventListener('open', resolve);
        socket.addEventListener('error', () => reject(new Error('WebView2 디버깅 소켓 연결 실패')));
    });
    const send = (method, params = {}) => new Promise(resolve => {
        const id = ++sequence;
        pending.set(id, resolve);
        socket.send(JSON.stringify({id, method, params}));
    });

    // 1. 암호 대화상자: 잘못된 암호는 안내 후 재입력, 올바른 암호는 문서를 엽니다.
    const initial = await waitFor(send, '암호 대화상자', state => state.dialogOpen && state.filename === 'encrypted.pdf' && state.errorHidden);
    console.log('초기 대화상자 확인:', JSON.stringify({dialogOpen: initial.dialogOpen, filename: initial.filename}));
    await evaluate(send,"localStorage.setItem('dalpdf-default-pdf-do-not-ask','true')");
    await checkAccessibility(send, '암호 대화상자');
    await submitPassword(send, 'wrong-password');
    const wrong = await waitFor(send, '잘못된 암호 안내', state => state.dialogOpen && !state.errorHidden && state.errorText === '암호가 올바르지 않습니다. 다시 입력해 주세요.');
    console.log('오답 재입력 확인:', wrong.errorText);
    await checkAccessibility(send, '오답 안내');
    await submitPassword(send, password);
    if(process.env.DALPDF_READER_QA){
        await waitFor(send,'다음 문서 암호',s=>s.dialogOpen&&s.filename==='encrypted-restricted.pdf'&&s.errorHidden);
        if(await evaluate(send,"document.getElementById('password-input').value.length"))throw Error('다음 문서 암호가 비어 있지 않음');
        await evaluate(send,"document.getElementById('password-cancel').click()");
        await waitFor(send,'일괄 열기와 중복 제외',s=>s.idle&&s.tabCount===2&&s.docName==='sample.pdf'&&s.rendered&&s.toast.includes('2개 열림 · 1개 취소 · 1개 실패'));
        await evaluate(send,"document.getElementById('close-tab').click()");
        await waitFor(send,'처음 연 탭으로 복귀',s=>s.idle&&s.tabCount===1);
        console.log('여러 실행 인수, 암호 취소, 파일 누락과 중복 제외 확인');
    }
    const opened = await waitFor(send, '문서 열림', state => !state.dialogOpen && state.docName === 'encrypted.pdf' && state.meta.includes('12페이지') && state.meta.includes('암호 유지') && !state.workspaceHidden && state.pages > 0 && state.rendered);
    console.log('암호 문서 열림 확인:', JSON.stringify({meta: opened.meta, items: opened.items, testApi: opened.testApi}));
    await checkAccessibility(send, '문서 화면');

    if(process.env.DALPDF_PREVIEW){
        await waitFor(send,'PDF 표시',state=>state.rendered);
        await sleep(300);
        const shot=await send('Page.captureScreenshot',{format:'png'});
        fs.writeFileSync(path.join(root,'artifacts','reader-preview.png'),Buffer.from(shot.result.data,'base64'));
    }
    const key = async (key,ctrlKey=false,shiftKey=false)=>evaluate(send,'window.dispatchEvent(new KeyboardEvent("keydown",'+JSON.stringify({key,ctrlKey,shiftKey,bubbles:true})+'))');
    await key('k',true);
    if(!await evaluate(send,"Boolean(document.querySelector('.command-palette[open] input'))"))throw Error('명령 검색 실패');
    await evaluate(send,"document.querySelector('.command-palette').close()");
    await evaluate(send,"document.getElementById('preferences').click()");
    if(!await evaluate(send,"Boolean(document.querySelector('.preferences select[name=theme]'))"))throw Error('환경 설정 실패');
    await evaluate(send,"document.querySelector('.work-dialog[open]').close()");
    await key('F11');
    await waitFor(send,'집중 모드',state=>state.fullscreen);
    await key('Escape');
    await waitFor(send,'집중 모드 해제',state=>!state.fullscreen);
    console.log('명령 검색, 환경 설정, 집중 모드 확인');
    if(process.env.DALPDF_READER_QA){
        await evaluate(send,"document.getElementById('jump').value='1';document.getElementById('jump-form').requestSubmit()");
        await waitFor(send,'첫 쪽에서 보기 방식 검사',s=>s.firstShown);
        const original=await evaluate(send,"localStorage.getItem('dalpdf.settings.v1')");
        try {
            for(const mode of ['spread','single','horizontal','continuous']){
                await evaluate(send,`(()=>{
                    document.getElementById('preferences').click();
                    const fields=document.querySelector('.preferences');
                    fields.querySelector('[name=theme]').value='light';
                    fields.querySelector('[name=mode]').value='${mode}';
                    fields.parentElement.querySelector('.primary').click();
                })()`);
                await waitFor(send,'보기 방식 '+mode,s=>s.rendered&&s.light&&s.idle);
                await sleep(300);
                const pages=await evaluate(send,"Array.from(document.querySelectorAll('.pdf-page'),e=>[+e.dataset.page,parseFloat(e.style.left),parseFloat(e.style.top)]).sort((a,b)=>a[0]-b[0])");
                if(mode==='single'?pages.length!==1:pages.length<2||((mode==='continuous')!==(pages[0][2]!==pages[1][2])))throw Error('페이지 배치 오류 '+mode+' '+JSON.stringify(pages));
                if(mode==='spread'){
                    await checkAccessibility(send,'라이트 두 쪽 보기');
                    const shot=await send('Page.captureScreenshot',{format:'png'});
                    fs.writeFileSync(path.join(root,'artifacts','04spread.png'),Buffer.from(shot.result.data,'base64'));
                }
            }
            await evaluate(send,`(()=>{
                const letters=document.querySelectorAll('.pdf-page[data-page="0"] .text-layer span');
                const range=new Range();range.setStartBefore(letters[0]);range.setEndAfter(letters[5]);
                getSelection().removeAllRanges();getSelection().addRange(range);
            })()`);
            await waitFor(send,'선택 도구',s=>s.floating);
            await evaluate(send,"getSelection().removeAllRanges()");
            console.log('라이트 테마, 4가지 보기 방식, 선택 메뉴 확인');
        } finally {
            await evaluate(send,original===null?"localStorage.removeItem('dalpdf.settings.v1')":"localStorage.setItem('dalpdf.settings.v1',"+JSON.stringify(original)+")");
        }
    }
    if(process.env.DALPDF_READER_QA){
      await evaluate(send,"document.getElementById('find').click();document.getElementById('search').value='DalPDF';document.getElementById('search-form').requestSubmit()");
      await waitFor(send,'단어 검색',s=>s.idle&&s.hit);
      await evaluate(send,"document.getElementById('prior-hit').click();document.getElementById('find').click()");
      await evaluate(send,"document.getElementById('browse').click()");
      await evaluate(send,"document.querySelector('.explorer[open]').close()");
      await evaluate(send,"document.getElementById('jump').value='1';document.getElementById('jump-form').requestSubmit()");
      await waitFor(send,'첫 쪽 복귀',s=>s.firstShown);
      console.log('검색 강조와 이전 결과, 문서 탐색 확인');
    }
    const minimal = await evaluate(send, "document.getElementById('app').classList.contains('sidebar-collapsed') && document.getElementById('actions-menu').hidden");
    if (!minimal) throw Error('읽기 화면 초기 상태 오류');
    await evaluate(send, "document.getElementById('actions').click()");
    await evaluate(send, "document.getElementById('work-tools').click()");
    await evaluate(send, "document.getElementById('sidebar-toggle').click()");
    await waitFor(send,'문서 도구 열기',state=>state.toolCount>=9);
    await evaluate(send, "document.querySelector('.work-dialog button:last-child').click()");
    await waitFor(send,'문서 도구 닫기',state=>state.idle&&!state.toolCount);
    const output = path.join(root,'src-tauri','target','ocr-'+Date.now()+'.pdf');
    const recognized = await evaluate(send, 'window.__dalpdfTest.smokeTools('+JSON.stringify(output)+')');
    if (!recognized.includes('HELLO') || !recognized.replace(/\s/g,'').includes('대한민국') || !fs.existsSync(output)) throw Error('OCR 오류: '+recognized);
    console.log('OCR 및 암호 저장 확인',recognized);
    if(fs.existsSync(output+'.invalid.pdf')||!fs.existsSync(output+'.mask.pdf'))throw Error('삭제 영역 검증 실패');
    fs.unlinkSync(output+'.mask.pdf');
    fs.unlinkSync(output);
    // 2. 페이지 관리: 회전, 빈 페이지 추가, 삭제 후 실행 취소 버튼 활성화를 확인합니다.
    await evaluate(send, `(() => { document.querySelector('.page-item[data-page="0"] [data-action="rotate-right"]').click(); return true; })()`);
    const rotated = await waitFor(send, '페이지 회전', state => state.idle && state.firstLandscape && state.pages > 0 && !state.undoDisabled);
    console.log('페이지 회전 확인:', JSON.stringify({firstLandscape: rotated.firstLandscape, undoDisabled: rotated.undoDisabled}));

    await evaluate(send, `(() => { document.getElementById('add-blank-page').click(); return true; })()`);
    const inserted = await waitFor(send, '빈 페이지 추가', state => state.idle && state.meta.includes('13페이지') && state.items === 13);
    console.log('빈 페이지 추가 확인:', JSON.stringify({meta: inserted.meta, items: inserted.items}));

    await evaluate(send, `(() => { document.querySelector('.page-item[data-page="12"] [data-action="delete"]').click(); return true; })()`);
    const deleted = await waitFor(send, '페이지 삭제', state => state.idle && state.meta.includes('12페이지') && state.items === 12);
    console.log('페이지 삭제 확인:', JSON.stringify({meta: deleted.meta, items: deleted.items}));

    await evaluate(send,'window.__dalpdfTest.openTab('+JSON.stringify(otherPath)+')');
    await waitFor(send,'두 번째 탭',s=>s.idle&&s.tabCount===2&&s.undoDisabled&&s.docName==='sample.pdf');
    if(process.env.DALPDF_READER_QA){
     await evaluate(send,"document.getElementById('pair').click()");
     await waitFor(send,'열린 두 문서 동시 표시',s=>s.paired);
     await evaluate(send,"document.querySelector('.wide[open]').close()");
     await evaluate(send,"document.getElementById('save-all').click()");
     if(!await evaluate(send,"Boolean(document.querySelector('dialog[open] input[type=checkbox]:checked'))"))throw Error('저장할 문서 선택 실패');
     await evaluate(send,"document.querySelector('dialog[open]').close()");
     console.log('독립 분할 보기 및 일괄 저장 취소 확인');
     const [a,b]=await evaluate(send,"[...document.querySelectorAll('#doc-tabs [aria-current]')].map(el=>{const r=el.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})");
     for(const [type,point] of [['mousePressed',a],['mouseMoved',b],['mouseReleased',b]])
      await send('Input.dispatchMouseEvent',{type,...point,button:'left',buttons:type==='mouseReleased'?0:1,clickCount:1});
     if(!await evaluate(send,"document.querySelector('#doc-tabs [aria-current]').title.endsWith('sample.pdf')"))throw Error('탭 순서 변경 실패');
     console.log('탭 오른쪽 이동 확인');
    }
    await key('Tab',true);
    await waitFor(send,'암호 탭 편집 이력',s=>s.docName.includes('encrypted.pdf')&&!s.undoDisabled&&!s.dialogOpen&&s.idle);
    await key('Tab',true);
    await waitFor(send,'두 번째 탭 재선택',s=>s.docName==='sample.pdf'&&s.idle);
    await key('w',true);
    await waitFor(send,'탭 닫기',s=>s.tabCount===1&&s.docName.includes('encrypted.pdf')&&s.idle);
    await key('t',true,true);
    await waitFor(send,'닫은 탭 복원',s=>s.tabCount===2&&s.docName==='sample.pdf'&&s.idle);
    if(process.env.DALPDF_READER_QA){
     const point=await evaluate(send,"(()=>{const r=document.querySelector('#doc-tabs [aria-current=true]').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()");
     for(const type of ['mousePressed','mouseReleased'])await send('Input.dispatchMouseEvent',{type,...point,button:'middle',buttons:type==='mousePressed'?4:0,clickCount:1});
    }else await key('w',true);
    await waitFor(send,'원본 복귀',s=>s.tabCount===1&&s.docName.includes('encrypted.pdf')&&s.idle);
    console.log('암호 인증 및 편집 이력 유지, 탭 닫기와 복원 확인');
    // 3. 테스트 API가 노출된 ui-smoke 빌드에서만 병합·문서 비교를 자동 실행합니다.
    const ready = await waitFor(send, 'ui-smoke 테스트 API', state => state.testApi);
    if (!ready.testApi) throw new Error('ui-smoke 테스트 API가 노출되지 않았습니다.');

    await evaluate(send, `(() => { void window.__dalpdfTest.mergePDFs([${JSON.stringify(otherPdf)}]); return true; })()`);
    const mergeDialog = await waitFor(send, '병합 암호 대화상자', state => state.dialogOpen && state.filename === 'encrypted.pdf');
    console.log('병합 암호 대화상자 확인:', mergeDialog.filename);
    await submitPassword(send, password);
    const merged = await waitFor(send, 'PDF 병합', state => !state.dialogOpen && state.meta.includes('24페이지') && state.items === 24 && state.meta.includes('암호 유지'), 30000);
    console.log('PDF 병합 확인:', JSON.stringify({meta: merged.meta, items: merged.items}));

    await evaluate(send, `(() => { void window.__dalpdfTest.compareWith(${JSON.stringify(otherPdf)}); return true; })()`);
    const compareDialog = await waitFor(send, '비교 암호 대화상자', state => state.dialogOpen && state.filename === 'encrypted.pdf');
    console.log('비교 암호 대화상자 확인:', compareDialog.filename);
    await submitPassword(send, password);
    const compared = await waitFor(send, '문서 비교', state => !state.dialogOpen && state.compareFile === '이전: encrypted.pdf → 새 버전: encrypted.pdf' && state.compareCards > 0, 60000);
    console.log('문서 비교 확인:', JSON.stringify({compareFile: compared.compareFile, compareCards: compared.compareCards}));
    if(process.env.DALPDF_FORM_QA){
        const form=path.join(root,'artifacts','form07.pdf');
        await evaluate(send,'window.__dalpdfTest.openTab('+JSON.stringify(form)+')');
        await waitFor(send,'한글 양식 사본',s=>s.idle&&s.docName==='form07.pdf'&&s.firstShown);
        const url=await evaluate(send,"document.querySelector('.pdf-page[data-page=\"0\"]>img').src");
        fs.writeFileSync(path.join(root,'artifacts','form07.png'),Buffer.from(url.split(',')[1],'base64'));
    }
    if(process.env.DALPDF_PREVIEW){
        await send('Page.reload');
        await sleep(800);
        await waitFor(send,'시작 화면',state=>state.welcome);
        await checkAccessibility(send,'시작 화면');
        const shot=await send('Page.captureScreenshot',{format:'png'});
        fs.writeFileSync(path.join(root,'artifacts','welcome-preview.png'),Buffer.from(shot.result.data,'base64'));
        if(!await evaluate(send,"document.getElementById('welcome-update').innerText.includes('업데이트 확인')"))throw Error('시작 화면 업데이트 확인 누락');
        await evaluate(send,"document.getElementById('welcome-recent').click()");
        await evaluate(send,"document.querySelector('.recent-pin').click()");
        await checkAccessibility(send,'최근 문서');
        const recent=await send('Page.captureScreenshot',{format:'png'});
        fs.writeFileSync(path.join(root,'artifacts','recent-preview.png'),Buffer.from(recent.result.data,'base64'));
        const result=await evaluate(send,`(()=>{
            const search=document.querySelector('.recent-dialog input');
            search.value='SAMPLE';search.dispatchEvent(new Event('input'));
            const buttons=document.querySelectorAll('.recent-open');
            if(buttons.length!==1||!buttons[0].title.endsWith('sample.pdf'))return false;
            search.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}));return true;
        })()`);
        if(!result)throw Error('최근 문서 검색 실패');
        await waitFor(send,'최근 문서에서 다시 열기',s=>s.idle&&s.docName==='sample.pdf'&&s.rendered);
        console.log('시작 화면 버전, 최근 문서 고정과 검색 후 Enter로 열기 확인');

        // Move only the disposable copy after its tab has closed.
        const copy = path.join(profile,'임시 문서.pdf');
        fs.copyFileSync(otherPath,copy,fs.constants.COPYFILE_EXCL);
        await evaluate(send,'window.__dalpdfTest.openTab('+JSON.stringify(copy)+')');
        await waitFor(send,'임시 사본 열기',s=>s.idle&&s.docName==='임시 문서.pdf'&&s.rendered);
        await evaluate(send,"document.getElementById('close-tab').click()");
        await waitFor(send,'임시 사본 닫기',s=>s.idle&&s.docName==='sample.pdf'&&s.tabCount===1);
        fs.renameSync(copy,path.join(profile,'옮긴 문서.pdf'));
        await evaluate(send,`document.querySelector('.header-actions button').click();
            [...document.querySelectorAll('.recent-open')].find(b=>b.title===${JSON.stringify(copy)}).click()`);
        await waitFor(send,'파일 위치 변경 안내',s=>s.toolCount===3);
        await checkAccessibility(send,'파일 위치 변경');
        await evaluate(send,"document.querySelector('.work-dialog[open] .dialog-actions button:nth-child(2)').click()");
        await waitFor(send,'누락 항목 제거',s=>s.idle&&s.toolCount===0&&s.docName==='sample.pdf');
        await evaluate(send,"document.querySelector('.header-actions button').click()");
        if(await evaluate(send,"Boolean(document.querySelector('.recent-open[title$=\"임시 문서.pdf\"]'))"))throw Error('누락 항목이 남아 있음');
        console.log('열린 문서 유지 및 옮긴 파일 안내와 기록 제거 확인');
    }
    console.log('DalPDF Windows UI smoke passed');
} catch (error) {
    console.error(error.stack ?? String(error));
    console.error(diagnostics());
    process.exitCode = 1;
} finally {
    try { socket?.close(); } catch {}
    if (child && child.exitCode === null) {
        child.kill();
        // The WebView2 subprocess needs a moment to release its profile after DalPDF exits.
        await sleep(900);
    }
    if(profile&&path.dirname(profile)===path.join(root,'artifacts')&&path.basename(profile).startsWith('webview-qa-')){
        try { await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:8,retryDelay:200}); }
        catch (error) { console.warn('WebView2 프로필 정리 대기 중',error.code); }
    }
    for (const link of created) {
        try { fs.rmdirSync(link); } catch {}
    }
}
