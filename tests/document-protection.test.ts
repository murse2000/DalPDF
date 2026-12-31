// @vitest-environment jsdom
import {afterEach, expect, test, vi} from 'vitest';

const native = vi.hoisted(() => ({
    invoke: vi.fn(),
    open: vi.fn(),
    update: vi.fn(),
    onDrop: vi.fn(),
    ask: vi.fn(),
    save: vi.fn(),
    actions: null as null | {move: (from: number, to: number) => Promise<void>; remove: (page: number) => Promise<void>; rotate: (page: number, clockwise: boolean) => unknown},
    destroy: vi.fn(),
}));
vi.mock('@tauri-apps/api/core', () => ({invoke: native.invoke}));
vi.mock('@tauri-apps/api/event', () => ({listen: vi.fn(async () => () => {})}));
vi.mock('@tauri-apps/api/window', () => ({
    getCurrentWindow: () => ({setTitle: vi.fn(async () => {}), onDragDropEvent: native.onDrop, onCloseRequested: vi.fn(), destroy: native.destroy}),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({open: native.open, save: native.save, ask: native.ask, message: vi.fn()}));
vi.mock('lucide', () => ({createIcons: vi.fn(), icons: {}}));
vi.mock('../src/assistant', () => ({createAssistant: () => ({running: false, reset: vi.fn(), close: vi.fn()})}));
vi.mock('../src/acceleration', () => ({accelerationPanel: vi.fn()}));
vi.mock('../src/updater', () => ({initializeUpdater: () => native.update}));
vi.mock('../src/default-app', () => ({offerDefaultPdfApp: vi.fn()}));
vi.mock('../src/annotations', () => ({annotationTools: () => ({mode: null, reset: vi.fn(), resetDocument: vi.fn(), layer: vi.fn(async () => {})})}));
vi.mock('../src/thumbnails', () => ({
    Thumbnails: class {
        constructor(_list: HTMLElement, _render: unknown, _go: unknown, _ready: unknown, actions: typeof native.actions) {
            native.actions = actions;
        }
        update() {}
        schedule() {}
    },
}));

const imageDecode = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'decode');
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    native.invoke.mockReset();
    native.open.mockReset();
    native.update.mockReset();
    native.onDrop.mockReset();
    localStorage.clear();
    native.ask.mockReset();
    native.save.mockReset();
    native.actions = null;
    document.body.replaceChildren();
    if (imageDecode) Object.defineProperty(HTMLImageElement.prototype, 'decode', imageDecode);
    else Reflect.deleteProperty(HTMLImageElement.prototype, 'decode');
});

function setupDom() {
    document.body.innerHTML = '<div id="app"></div>';
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
        callback(0);
        return 1;
    });
    vi.stubGlobal('ResizeObserver', class {
        observe() {}
    });
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(900);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(700);
    HTMLImageElement.prototype.decode = vi.fn(async () => {});
    native.invoke.mockImplementation(async (command: string, args?: {request?: Record<string, unknown>}) => {
        if (command === 'recovery_dir') return null;
        if (command === 'pending_files') return ['fixture.pdf'];
        if (command === 'ui_test_enabled') return false;
        if (command !== 'pdf') throw new Error(`예상하지 못한 명령: ${command}`);
        const request = args!.request!;
        if (request.op === 'render') return 'data:image/png;base64,AA==';
        throw new Error(`예상하지 못한 요청: ${String(request.op)}`);
    });
}

const flush = async () => {
    for (let i = 0; i < 40; i++) await Promise.resolve();
};

test('문서 구조가 있으면 페이지 이동·삭제·빈 페이지 추가 전에 확인한다', async () => {
    vi.resetModules();
    setupDom();
    const documentInfo = {
        path: 'C:\\docs\\structured.pdf',
        pages: Array.from({length: 3}, () => ({width: 600, height: 800})),
        editable: true,
        undo: false,
        redo: false,
        revision: 0,
        encrypted: false,
        structure: {bookmarks: 2, forms: true, signatures: 1},
    };
    native.invoke.mockImplementation(async (command: string, args?: {request?: Record<string, unknown>}) => {
        if (command === 'recovery_dir') return null;
        if (command === 'pending_files') return ['C:\\docs\\structured.pdf'];
        if (command === 'ui_test_enabled') return false;
        if (command !== 'pdf') throw new Error(`예상하지 못한 명령: ${command}`);
        const request = args!.request!;
        if (request.op === 'open') return documentInfo;
        if (request.op === 'render') return 'data:image/png;base64,AA==';
        if (['move_page', 'delete_page', 'insert_blank_page', 'rotate_page'].includes(String(request.op))) return {...documentInfo, revision: Number(documentInfo.revision) + 1};
        return documentInfo;
    });
    native.ask.mockResolvedValue(false);
    await import('../src/main');
    await flush();

    expect(document.getElementById('filemeta')!.textContent).toContain('책갈피 2');
    expect(document.getElementById('filemeta')!.textContent).toContain('양식');
    expect(document.getElementById('filemeta')!.textContent).toContain('디지털 서명 1');
    expect(native.actions).not.toBeNull();

    await native.actions!.move(0, 1);
    expect(native.ask).toHaveBeenCalledTimes(1);
    expect(String(native.ask.mock.calls[0][0])).toContain('문서 구조');
    expect(String(native.ask.mock.calls[0][0])).toContain('이동');
    expect(native.invoke).not.toHaveBeenCalledWith('pdf', {request: expect.objectContaining({op: 'move_page'})});

    native.ask.mockResolvedValueOnce(true);
    await native.actions!.move(0, 1);
    expect(native.invoke).toHaveBeenCalledWith('pdf', {request: {op: 'move_page', from: 0, to: 1}});

    native.ask.mockResolvedValueOnce(true);
    await native.actions!.remove(2);
    expect(native.invoke).toHaveBeenCalledWith('pdf', {request: {op: 'delete_page', page: 2}});

    native.ask.mockResolvedValueOnce(true);
    document.getElementById('add-blank-page')!.click();
    await flush();
    expect(native.invoke).toHaveBeenCalledWith('pdf', {request: {op: 'insert_blank_page', index: 1}});

    const asked = native.ask.mock.calls.length;
    native.actions!.rotate(0, true);
    await flush();
    expect(native.ask).toHaveBeenCalledTimes(asked);
    expect(native.invoke).toHaveBeenCalledWith('pdf', {request: {op: 'rotate_page', page: 0, clockwise: true}});
});

test('저장하지 않은 복구본이 있으면 시작 시 묻고 저장하면 복구본을 지운다', async () => {
    vi.resetModules();
    setupDom();
    const recoveredDoc = {
        path: 'C:\\docs\\saved.pdf',
        pages: [{width: 600, height: 800}, {width: 600, height: 800}],
        editable: true,
        undo: false,
        redo: false,
        revision: 0,
        encrypted: false,
        structure: {bookmarks: 0, forms: false, signatures: 0},
    };
    native.invoke.mockImplementation(async (command: string, args?: {request?: Record<string, unknown>}) => {
        if (command === 'recovery_dir') return 'C:\\recovery';
        if (command === 'pending_files') return [];
        if (command === 'ui_test_enabled') return false;
        if (command !== 'pdf') throw new Error(`예상하지 못한 명령: ${command}`);
        const request = args!.request!;
        if (request.op === 'recovery_status') return {version: 1, original_path: 'C:\\docs\\saved.pdf', saved_at: 1_797_748_150, pages: 2, encrypted: false};
        if (request.op === 'open_recovery') return recoveredDoc;
        if (request.op === 'clear_recovery') return true;
        if (request.op === 'render') return 'data:image/png;base64,AA==';
        if (request.op === 'save') return {...recoveredDoc, path: request.path};
        throw new Error(`예상하지 못한 요청: ${String(request.op)}`);
    });
    native.ask.mockResolvedValue(true);
    native.save.mockResolvedValue('C:\\docs\\out.pdf');
    await import('../src/main');
    await flush();

    expect(native.ask).toHaveBeenCalledTimes(1);
    expect(String(native.ask.mock.calls[0][0])).toContain('저장하지 않은 편집본');
    expect(native.invoke).toHaveBeenCalledWith('pdf', {request: {op: 'open_recovery', dir: 'C:\\recovery'}});
    expect(document.getElementById('filename')!.textContent).toContain('saved.pdf');
    expect(document.getElementById('status')!.textContent).toContain('복구한 편집본');
    expect(document.getElementById('save')!.hasAttribute('disabled')).toBe(false);

    document.getElementById('save')!.click();
    await flush();
    expect(native.invoke).toHaveBeenCalledWith('pdf', {request: {op: 'save', path: 'C:\\docs\\out.pdf'}});
    expect(native.invoke).toHaveBeenCalledWith('pdf', {request: {op: 'clear_recovery', dir: 'C:\\recovery'}});
});

const click=(selector:string)=>document.querySelector<HTMLButtonElement>(selector)!.click();

async function startReader(paths:string[]=[]){
    vi.resetModules();
    setupDom();
    HTMLDialogElement.prototype.showModal=function(){this.open=true};
    HTMLDialogElement.prototype.close=function(value=''){
        this.open=false;this.returnValue=value;this.dispatchEvent(new Event('close'));
    };
    const attempts:{op:string,path:string,password?:string}[]=[];
    native.invoke.mockImplementation(async (cmd,args)=>{
        if(cmd==='pending_files')return paths;
        if(cmd==='ui_test_enabled')return false;
        if(cmd!=='pdf')return null;
        const req=args.request;
        if(req.op==='open'||req.op==='switch_tab'){
            attempts.push(req);
            if(req.path.includes('missing'))throw {code:'file_not_found',message:'파일을 찾을 수 없습니다.'};
            if(req.path.includes('damaged'))throw {code:'message',message:'손상된 파일입니다.'};
            if(req.path.includes('locked')&&!req.password)throw {code:'password_required',path:req.path};
            return {path:req.path,pages:Array.from({length:5},()=>({width:600,height:800})),revision:0,editable:true};
        }
        if(req.op==='render')return 'data:image/png;base64,AA==';
        if(req.op==='text')return {chars:[]};
        return null;
    });
    await import('../src/main');
    await flush();
    const drop=(paths:string[])=>native.onDrop.mock.calls[0][0]({payload:{type:'drop',paths}});
    return {attempts,drop};
}

test('파일 창에서 여러 PDF를 선택하고 다음 드롭에서 이미 열린 탭을 재사용한다',async()=>{
    const {attempts,drop}=await startReader();
    native.open.mockResolvedValueOnce(['C:\\docs\\한 글.PDF','c:/docs/한 글.pdf','second.pdf']);
    click('#welcome-open');await flush();
    expect(native.open).toHaveBeenCalledWith(expect.objectContaining({multiple:true}));
    expect(attempts.map(a=>a.path)).toEqual(['C:\\docs\\한 글.PDF','second.pdf']);
    drop(['not-a-pdf.txt','third.pdf','c:/DOCS/한 글.pdf']);await flush();
    expect(attempts.slice(2).map(a=>[a.op,a.path])).toEqual([['open','third.pdf'],['switch_tab','C:\\docs\\한 글.PDF']]);
    expect(document.querySelectorAll('#doc-tabs [aria-current]')).toHaveLength(3);
    expect(document.getElementById('filename')!.textContent).toBe('한 글.PDF');
});

test('암호 입력 중 추가로 요청한 파일을 순서대로 열고 문서 간 암호를 공유하지 않는다',async()=>{
    const {attempts,drop}=await startReader(['locked1.pdf','locked2.pdf','missing.pdf','after.pdf']);
    drop(['later1.pdf']);drop(['later2.pdf']);
    expect(attempts).toHaveLength(1);
    document.querySelector<HTMLInputElement>('#password-input')!.value='fixture';
    document.querySelector<HTMLDialogElement>('#password-dialog')!.close('ok');await flush();
    expect(document.querySelector('#password-filename')!.textContent).toBe('locked2.pdf');
    expect(document.querySelector<HTMLInputElement>('#password-input')!.value).toBe('');
    click('#password-cancel');await flush();await flush();
    expect(attempts.map(a=>a.path)).toEqual(['locked1.pdf','locked1.pdf','locked2.pdf','missing.pdf','after.pdf','later1.pdf','later2.pdf']);
    expect(attempts.filter(a=>a.password).map(a=>a.path)).toEqual(['locked1.pdf']);
    expect(document.querySelector('#toast')!.textContent).toContain('2개 열림 · 1개 취소 · 1개 실패');
    expect(document.querySelectorAll('#doc-tabs [aria-current]')).toHaveLength(4);
    expect(document.querySelector('#app')!.hasAttribute('aria-busy')).toBe(false);
});

test('새 경로에서 열기 성공 전까지 기존 기록을 유지하고 고정과 마지막 쪽을 넘긴다',async()=>{
    const old={path:'missing.pdf',page:3,pinned:true};
    localStorage.setItem('dalpdf.recent.1',JSON.stringify([old]));
    await startReader();
    const {places}=await import('../src/library');
    const replace=async(next:string|null)=>{
        click('#welcome-recent');click('.recent-open');await flush();
        expect(document.querySelector('.missing-path')!.textContent).toContain('missing.pdf');
        native.open.mockResolvedValueOnce(next);
        click('dialog[open] .primary');await flush();
    };
    await replace(null);expect(places()).toEqual([old]);
    await replace('damaged.pdf');expect(places()).toEqual([old]);
    await replace('locked.pdf');click('#password-cancel');await flush();expect(places()).toEqual([old]);
    await replace('새 위치.pdf');
    expect(document.querySelector<HTMLInputElement>('#jump')!.value).toBe('4');
    expect(places()).toEqual([{path:'새 위치.pdf',page:3,pinned:true}]);
});

test('최근 문서에서 손상 오류와 경로 누락을 구분하고 누락된 항목만 제거한다',async()=>{
    localStorage.setItem('dalpdf.recent.1',JSON.stringify([{path:'damaged.pdf',page:0},{path:'missing.pdf',page:0}]));
    await startReader();
    click('#welcome-recent');click('[title="damaged.pdf"]');await flush();
    expect(document.querySelector('.missing-path')).toBeNull();
    expect(document.querySelector('#toast')!.textContent).toContain('손상된 파일');
    click('#welcome-recent');click('[title="missing.pdf"]');await flush();
    click('dialog[open] .dialog-actions button:nth-child(2)');await flush();
    expect((await import('../src/library')).places()).toEqual([{path:'damaged.pdf',page:0}]);
    expect(native.open).not.toHaveBeenCalled();
});

test('시작 화면에서 문서를 열지 않고 수동 업데이트를 한 번만 확인한다',async()=>{
    const {attempts}=await startReader();
    const button=document.querySelector<HTMLButtonElement>('#welcome-update')!;
    expect(button.textContent).toMatch(/^v\d+\.\d+\.\d+ · 업데이트 확인$/);
    button.click();button.click();expect(button.disabled).toBe(true);
    await flush();
    expect(native.update).toHaveBeenCalledExactlyOnceWith(true);
    expect(button.disabled).toBe(false);
    expect(attempts).toHaveLength(0);
});
