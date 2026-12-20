// 빌드된 Windows 앱을 WebView2 원격 디버깅으로 실행해 암호 PDF 열기 흐름을 검증합니다.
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
const port = Number(process.env.DALPDF_UI_PORT ?? 9265);
const base = `http://127.0.0.1:${port}`;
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

const snapshot = `(() => ({
    dialogOpen: document.getElementById('password-dialog')?.open ?? false,
    filename: document.getElementById('password-filename')?.textContent ?? '',
    errorHidden: document.getElementById('password-error')?.hidden ?? true,
    errorText: document.getElementById('password-error')?.textContent ?? '',
    docName: document.getElementById('filename')?.textContent ?? '',
    meta: document.getElementById('filemeta')?.textContent ?? '',
    workspaceHidden: document.getElementById('workspace')?.hidden ?? true,
    pages: document.querySelectorAll('.pdf-page').length,
    toast: document.getElementById('toast')?.textContent ?? '',
}))()`;

async function waitFor(send, label, predicate, timeout = 15000) {
    const started = Date.now();
    for (;;) {
        const state = await evaluate(send, snapshot);
        if (state && predicate(state)) return state;
        if (Date.now() - started > timeout) throw new Error(`${label} 시간 초과: ${JSON.stringify(state)}`);
        await sleep(200);
    }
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

let child = null;
let socket = null;
let appLogs = '';
const created = [];
try {
    if (!fs.existsSync(exe)) throw new Error(`빌드된 앱이 없습니다: ${exe}`);
    created.push(...ensureResources());
    // 일부 Windows 환경에서 spawn의 env 옵션이 WebView2로 전달되지 않는 사례가 있어
    // 현재 프로세스 환경변수에 설정한 뒤 그대로 상속합니다.
    process.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = `--remote-debugging-port=${port}`;
    console.log(`node ${process.version}, WebView2 port ${port}, ${process.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS}`);
    child = spawn(exe, [pdf], {stdio: ['ignore', 'pipe', 'pipe']});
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

    const initial = await waitFor(send, '암호 대화상자', state => state.dialogOpen && state.filename === 'encrypted.pdf' && state.errorHidden);
    console.log('초기 대화상자 확인:', JSON.stringify(initial));

    await evaluate(send, `(() => { const input = document.getElementById('password-input'); input.value = 'wrong-password'; document.getElementById('password-submit').click(); return true; })()`);
    const wrong = await waitFor(send, '잘못된 암호 안내', state => state.dialogOpen && !state.errorHidden && state.errorText === '암호가 올바르지 않습니다. 다시 입력해 주세요.');
    console.log('오답 재입력 확인:', JSON.stringify(wrong));

    await evaluate(send, `(() => { const input = document.getElementById('password-input'); input.value = 'dalpdf-open'; document.getElementById('password-submit').click(); return true; })()`);
    const opened = await waitFor(send, '문서 열림', state => !state.dialogOpen && state.docName === 'encrypted.pdf' && state.meta.includes('12페이지') && state.meta.includes('암호 유지') && !state.workspaceHidden && state.pages > 0);
    console.log('암호 문서 열림 확인:', JSON.stringify(opened));
    console.log('DalPDF Windows UI smoke passed');
} catch (error) {
    console.error(error.stack ?? String(error));
    console.error(diagnostics());
    process.exitCode = 1;
} finally {
    try { socket?.close(); } catch {}
    if (child && child.exitCode === null) child.kill();
    for (const link of created) {
        try { fs.rmdirSync(link); } catch {}
    }
}
