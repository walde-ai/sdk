import type { IClock } from '@/sdk/domain/ports/out/clock';

interface UnrefTimer {
  unref?: () => void;
}

/**
 * Wall-clock and `setTimeout` implementation of `IClock`. Calls `.unref()` in
 * Node environments so background refresh timers never keep a Node process
 * alive past completion.
 */
export class SystemClock implements IClock {
  nowMs(): number {
    return Date.now();
  }

  schedule(callback: () => void, delayMs: number): () => void {
    const clampedDelay = Math.max(0, delayMs);
    const handle = setTimeout(callback, clampedDelay) as unknown as UnrefTimer;
    if (typeof handle === 'object' && handle !== null && typeof handle.unref === 'function') {
      handle.unref();
    }
    return (): void => {
      clearTimeout(handle as ReturnType<typeof setTimeout>);
    };
  }
}
