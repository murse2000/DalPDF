export type RecoveryInfo = {
    version: number;
    original_path: string;
    saved_at: number;
    pages: number;
    encrypted: boolean;
};

export type RecoveryApi = <T = unknown>(request: Record<string, unknown>) => Promise<T>;

function isRecoveryInfo(value: unknown): value is RecoveryInfo {
    if (!value || typeof value !== 'object') return false;
    const info = value as Partial<RecoveryInfo>;
    return (
        typeof info.original_path === 'string' &&
        info.original_path.length > 0 &&
        typeof info.saved_at === 'number' &&
        info.saved_at > 0 &&
        typeof info.pages === 'number' &&
        info.pages > 0 &&
        typeof info.encrypted === 'boolean'
    );
}

// 저장하지 않은 편집본을 잠시 모아 디스크에 보관하고, 저장·폐기 시 복구본을 지웁니다.
export class RecoveryManager {
    private timer: ReturnType<typeof setTimeout> | undefined;
    private epoch = 0;
    private dir: string | null = null;

    constructor(private readonly api: RecoveryApi, private readonly delay = 1200, private readonly report?: (message:string)=>void) {}

    get available(): boolean {
        return this.dir !== null;
    }

    setDir(dir: string | null): void {
        this.cancel();
        this.dir = dir && dir.trim() ? dir : null;
    }

    async status(): Promise<RecoveryInfo | null> {
        if (!this.dir) return null;
        try {
            const value = await this.api<unknown>({op: 'recovery_status', dir: this.dir});
            return isRecoveryInfo(value) ? value : null;
        } catch {
            return null;
        }
    }

    schedule(): void {
        if (!this.dir) return;
        this.epoch++;
        if (this.timer) clearTimeout(this.timer);
        const epoch = this.epoch;
        this.timer = setTimeout(() => {
            this.timer = undefined;
            void this.write(epoch);
        }, this.delay);
    }

    private async write(epoch: number, retry=true): Promise<void> {
        if (!this.dir || epoch !== this.epoch) return;
        try {
            await this.api({op: 'write_recovery', dir: this.dir});
        } catch {
            if(epoch!==this.epoch)return;
            this.report?.(retry?'복구본 저장 실패 · 5초 뒤 재시도':'복구본 저장 실패 · 디스크 공간을 확인하고 직접 저장하세요.');
            if(retry)this.timer=setTimeout(()=>void this.write(epoch,false),5000);
            return;
        }
        if(epoch===this.epoch)this.report?.('복구본 저장 '+new Date().toLocaleTimeString());
    }

    async flush(){
        if(!this.timer||!this.dir)return;
        this.cancel();
        await this.api({op:'write_recovery',dir:this.dir});
    }

    cancel(): void {
        this.epoch++;
        if (this.timer) {
            clearTimeout(this.timer);
            this.timer = undefined;
        }
    }

    async clear(): Promise<void> {
        this.cancel();
        if (!this.dir) return;
        try {
            await this.api({op: 'clear_recovery', dir: this.dir});
        } catch {
            // 정리 실패 시 다음 시작의 상태 확인에서 무효한 복구본을 무시합니다.
        }
    }

    async open(password?: string): Promise<unknown> {
        if (!this.dir) throw new Error('복구 경로를 사용할 수 없습니다.');
        return await this.api({
            op: 'open_recovery',
            dir: this.dir,
            ...(password === undefined ? {} : {password}),
        });
    }
}
