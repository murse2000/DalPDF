import {afterEach, expect, test, vi} from 'vitest';
import {RecoveryManager} from '../src/recovery';

afterEach(() => vi.useRealTimers());

const info = {
    version: 1,
    original_path: 'C:\\docs\\report.pdf',
    saved_at: 1_797_748_150,
    pages: 3,
    encrypted: false,
};

test('편집 스냅샷을 지연 저장하고 연속 변경은 한 번으로 합친다', async () => {
    vi.useFakeTimers();
    const api = vi.fn(async (request: Record<string, unknown>) =>
        request.op === 'recovery_status' ? info : true,
    );
    const recovery = new RecoveryManager(api, 1200);
    recovery.setDir('C:\\recovery');
    expect(recovery.available).toBe(true);
    expect(await recovery.status()).toEqual(info);
    expect(api).toHaveBeenLastCalledWith({op: 'recovery_status', dir: 'C:\\recovery'});

    recovery.schedule();
    recovery.schedule();
    await vi.advanceTimersByTimeAsync(1199);
    expect(api.mock.calls.some(([request]) => request.op === 'write_recovery')).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(api.mock.calls.filter(([request]) => request.op === 'write_recovery')).toEqual([
        [{op: 'write_recovery', dir: 'C:\\recovery'}],
    ]);
});

test('저장·폐기 정리는 예약된 스냅샷을 취소하고 복구본을 지운다', async () => {
    vi.useFakeTimers();
    const api = vi.fn(async () => true);
    const recovery = new RecoveryManager(api, 1200);
    recovery.setDir('C:\\recovery');
    recovery.schedule();
    await recovery.clear();
    expect(api).toHaveBeenCalledWith({op: 'clear_recovery', dir: 'C:\\recovery'});
    await vi.advanceTimersByTimeAsync(5000);
    expect(api.mock.calls.filter(([request]) => request.op === 'write_recovery')).toHaveLength(0);
});

test('잘못된 복구 정보와 실패는 무시하고 암호를 복구 요청에 전달한다', async () => {
    const api = vi.fn(async (request: Record<string, unknown>) => {
        if (request.op === 'recovery_status') return {broken: true};
        throw new Error('fixture failure');
    });
    const recovery = new RecoveryManager(api);
    recovery.setDir('C:\\recovery');
    expect(await recovery.status()).toBeNull();
    await expect(recovery.open('secret')).rejects.toThrow('fixture failure');
    expect(api).toHaveBeenLastCalledWith({op: 'open_recovery', dir: 'C:\\recovery', password: 'secret'});
    await expect(recovery.clear()).resolves.toBeUndefined();
    recovery.setDir(null);
    expect(recovery.available).toBe(false);
    expect(await recovery.status()).toBeNull();
});
