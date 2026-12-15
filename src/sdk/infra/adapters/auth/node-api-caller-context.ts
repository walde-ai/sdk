import { AsyncLocalStorage } from 'node:async_hooks';
import type { ApiCallerState } from '@/sdk/domain/entities/api-caller-slot';
import type { IApiCallerContext } from '@/sdk/domain/ports/out/api-caller-context';

/**
 * Node.js `AsyncLocalStorage`-backed caller context so warm Lambda instances
 * and concurrent local dev requests never leak `this.user()` across requests.
 */
export class NodeApiCallerContext implements IApiCallerContext {
  private readonly storage = new AsyncLocalStorage<ApiCallerState>();

  run<T>(state: ApiCallerState, fn: () => Promise<T>): Promise<T> {
    return this.storage.run(state, fn);
  }

  current(): ApiCallerState | null {
    return this.storage.getStore() ?? null;
  }
}
