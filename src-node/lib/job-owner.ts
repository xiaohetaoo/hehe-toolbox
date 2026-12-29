export interface OwnerJob {
  ownerWC?: number | null;
  startedAt?: number;
  label?: unknown;
  cancel?: () => void;
  [key: string]: unknown;
}

export interface TaskCenterLike {
  adopt?: (entry: {
    id: string;
    ownerId: number | 'global';
    label: string;
    cancel: () => void;
  }) => unknown;
  complete?: (id: string) => unknown;
  cancel?: (id: string) => boolean;
}

export interface CancelOwnedResult {
  ok: boolean;
  cancelled: boolean;
  reason?: 'not-owner';
}

export type OwnerGetter = () => number | null | undefined;

export class OwnerJobMap extends Map<string, OwnerJob> {
  private _getOwner: OwnerGetter;
  private _center: TaskCenterLike | null;

  constructor(getOwner?: OwnerGetter) {
    super();
    this._getOwner = typeof getOwner === 'function' ? getOwner : () => null;
    this._center = null;
  }

  attachCenter(center: TaskCenterLike | null | undefined): this {
    this._center = center && typeof center.adopt === 'function' ? center : null;
    if (!this._center) return this;
    for (const [id, job] of this.entries()) this._adopt(id, job);
    return this;
  }

  private _adopt(id: string, job: OwnerJob | undefined): void {
    if (!this._center || !job || typeof job !== 'object') return;
    try {
      if (typeof this._center.adopt === 'function') {
        this._center.adopt({
          id,
          ownerId: job.ownerWC == null ? 'global' : job.ownerWC,
          label: typeof job.label === 'string' ? job.label : '',
          cancel: () => {
            if (typeof job.cancel === 'function') job.cancel();
          },
        });
      }
    } catch (e) { /* 镜像失败不能影响原有任务登记 */ }
  }

  override set(id: string, job: OwnerJob): this {
    if (job && typeof job === 'object' && !('ownerWC' in job)) {
      let owner: number | null | undefined = null;
      try { owner = this._getOwner(); } catch (e) { owner = null; }
      job.ownerWC = owner == null ? null : owner;
    }
    if (job && typeof job === 'object' && !('startedAt' in job)) {
      job.startedAt = Date.now();
    }
    const result = super.set(id, job);
    this._adopt(id, job);
    return result;
  }

  override delete(id: string): boolean {
    const existed = super.has(id);
    const ok = super.delete(id);
    if (existed && this._center && typeof this._center.complete === 'function') {
      try { this._center.complete(id); } catch (e) { /* 镜像失败不阻断清理 */ }
    }
    return ok;
  }

  cancelOwnedBy(ownerWC: number | null): number {
    if (ownerWC == null) return 0;
    let n = 0;
    for (const [id, job] of Array.from(this.entries())) {
      if (!job || job.ownerWC !== ownerWC) continue;
      let handled = false;
      if (this._center && typeof this._center.cancel === 'function') {
        try { handled = this._center.cancel(id); } catch (e) { handled = false; }
      }
      if (!handled) {
        try { if (typeof job.cancel === 'function') job.cancel(); } catch (e) { /* 尽力而为 */ }
      }
      if (this.has(id)) this.delete(id);
      n++;
    }
    return n;
  }

  cancelIfOwnedBy(id: string, ownerWC: number | null | undefined): CancelOwnedResult {
    const job = this.get(id);
    if (!job) return { ok: true, cancelled: false };
    const jobOwner = job.ownerWC === undefined ? null : job.ownerWC;
    const caller = ownerWC === undefined ? null : ownerWC;
    if (jobOwner !== caller) {
      return { ok: false, cancelled: false, reason: 'not-owner' };
    }
    if (this._center && typeof this._center.cancel === 'function') {
      if (this._center.cancel(id)) return { ok: true, cancelled: true };
    }
    try { if (typeof job.cancel === 'function') job.cancel(); } catch (e) { /* 尽力而为 */ }
    return { ok: true, cancelled: true };
  }
}