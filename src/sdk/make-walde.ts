import type { WaldeAuthStorage } from './domain/ports/out/auth-storage';
import { WaldeFactory } from './infra/factories/walde-factory';
import { WaldeFuture } from './infra/futures/walde-future';

/**
 * Configuration for Walde frontend SDK
 */
export interface WaldeConfig {
  url?: string;
  /**
   * Where the user pool sessions of `auth()` are kept, and read back by
   * `cloud().api()` calls. Defaults to the browser's `localStorage`, and to
   * memory outside a browser (sessions then last as long as this instance).
   * Pass one in Node to keep a session across processes, such as a file only
   * the user can read.
   */
  authStorage?: WaldeAuthStorage;
}

/**
 * Create a Walde instance for frontend operations
 */
export function MakeWalde(config?: WaldeConfig): WaldeFuture {
  return WaldeFactory.create(config);
}
