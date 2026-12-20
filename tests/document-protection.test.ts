// @vitest-environment jsdom
import {afterEach, expect, test, vi} from 'vitest';

const native = vi.hoisted(() => ({
    invoke: vi.fn(),
    ask: vi.fn(),
    save: vi.fn(),
    actions: null as null | {move: (from: number, to: number) => Promise<void>; remove: (page: number) => Promise<void>; rotate: (page: number, clockwise: boolean) => unknown},
    destroy: vi.fn(),
}));
vi.mock('@tauri-apps/api/core', () => ({invoke: native.invoke}));
vi.mock('@tauri-apps/api/event', () => ({listen: vi.fn(async () => () => {})}));
vi.mock('@tauri-apps/api/window', () => ({
    getCurrentWindow: () => ({setTitle: vi.fn(async () => {}), onDragDropEvent: vi.fn(), onCloseRequested: vi.fn(), destroy: native.destroy}),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({open: vi.fn(), save: native.save, ask: native.ask, message: vi.fn()}));
vi.mock('lucide', () => ({createIcons: vi.fn(), icons: {}}));
vi.mock('../src/assistant', () => ({createAssistant: () => ({running: false, reset: vi.fn(), close: vi.fn()})}));
vi.mock('../src/acceleration', () => ({accelerationPanel: vi.fn()}));
vi.mock('../src/updater', () => ({initializeUpdater: () => vi.fn(async () => {})}));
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
        if (command === 'pending_file') return 'fixture.pdf';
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
        if (command === 'pending_file') return 'C:\\docs\\structured.pdf';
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
        if (command === 'pending_file') return null;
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
