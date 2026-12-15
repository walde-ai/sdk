import type { IAuthRefreshLock } from '@/sdk/domain/ports/out/auth-refresh-lock';

/**
 * In-process mutual-exclusion refresh lock used when `navigator.locks` is
 * unavailable. Serializes concurrent refreshes for the same lock name via an
 * async gate chain without using `.then()` chaining.
 */
export class InProcessAuthRefreshLock implements IAuthRefreshLock {
  private readonly chains = new Map<string, Promise<void>>();

  async run<T>(name: string, task: () => Promise<T>): Promise<T> {
    const previous = this.chains.get(name);
    let releaseGate: () => void = () => {};
    const currentGate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    const nextTail = this.awaitPreviousThenCurrent(previous, currentGate);
    this.chains.set(name, nextTail);

    if (previous !== undefined) {
      await previous;
    }

    try {
      return await task();
    } finally {
      releaseGate();
      if (this.chains.get(name) === nextTail) {
        this.chains.delete(name);
      }
    }
  }

  private async awaitPreviousThenCurrent(
    previous: Promise<void> | undefined,
    current: Promise<void>,
  ): Promise<void> {
    if (previous !== undefined) {
      await previous;
    }
    await current;
  }
}
