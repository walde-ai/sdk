import type { IConnectivity } from '@/sdk/domain/ports/out/connectivity';

/** The part of `window` that reports the network. */
export interface OnlineEventTarget {
  addEventListener(type: 'online', listener: () => void): void;
  removeEventListener(type: 'online', listener: () => void): void;
}

/** Reports the browser's `online` event, and nothing in a runtime that has none. */
export class BrowserConnectivity implements IConnectivity {
  constructor(private readonly target: OnlineEventTarget | null) {}

  onOnline(listener: () => void): () => void {
    this.target?.addEventListener('online', listener);
    return (): void => this.target?.removeEventListener('online', listener);
  }
}
