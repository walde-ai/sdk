import type { IAuthRefreshLock } from '@/sdk/domain/ports/out/auth-refresh-lock';

export interface WebLockManagerLike {
  request<T>(
    name: string,
    options: { readonly mode: 'exclusive' },
    callback: () => Promise<T>,
  ): Promise<T>;
}

/**
 * Cross-tab exclusive refresh lock backed by the browser Web Locks API
 * (`navigator.locks`).
 */
export class WebLocksAuthRefreshLock implements IAuthRefreshLock {
  constructor(private readonly lockManager: WebLockManagerLike) {}

  async run<T>(name: string, task: () => Promise<T>): Promise<T> {
    return await this.lockManager.request(name, { mode: 'exclusive' }, async () => await task());
  }
}
