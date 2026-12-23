import {
  type StoredAuthSessionV1,
  parseStoredAuthSession,
} from '@/sdk/domain/entities/auth/stored-auth-session';
import {
  STORED_DEFAULT_POOL_API_VERSION,
  type StoredDefaultPoolV1,
  parseStoredDefaultPool,
} from '@/sdk/domain/entities/auth/stored-default-pool';
import type {
  AuthSessionStoreChangeEvent,
  AuthSessionWriteContext,
  IAuthSessionStore,
} from '@/sdk/domain/ports/out/auth-session-store';
import type { WaldeAuthStorage } from '@/sdk/domain/ports/out/auth-storage';

export const AUTH_STORAGE_KEY_PREFIX = 'walde.auth.';

/**
 * The item naming the default pool. It stays outside `AUTH_STORAGE_KEY_PREFIX`,
 * behind which every tab and every older SDK reads a pool's session.
 */
export const DEFAULT_POOL_STORAGE_KEY = 'walde.default-user-pool';

export interface StorageEventLike {
  readonly key: string | null;
  readonly newValue: string | null;
  readonly storageArea?: WaldeAuthStorage | null;
}

export interface StorageEventTargetLike {
  addEventListener(type: 'storage', listener: (event: StorageEventLike) => void): void;
  removeEventListener(type: 'storage', listener: (event: StorageEventLike) => void): void;
}

type StoreListener = (event: AuthSessionStoreChangeEvent) => void;

/**
 * Module-level same-tab subscriber registry keyed by the underlying `Storage`
 * instance. Every `LocalStorageAuthSessionStore` backed by the same
 * `window.localStorage` notifies sibling `MakeWalde()` instances on the same
 * page immediately on writes and clears (since the browser `storage` event
 * never fires in the writing tab), while unit tests with distinct fake Storage
 * objects stay isolated.
 */
const SAME_TAB_SUBSCRIBERS = new WeakMap<WaldeAuthStorage, Set<StoreListener>>();

function getSameTabSubscribers(storage: WaldeAuthStorage): Set<StoreListener> {
  let listeners = SAME_TAB_SUBSCRIBERS.get(storage);
  if (listeners === undefined) {
    listeners = new Set<StoreListener>();
    SAME_TAB_SUBSCRIBERS.set(storage, listeners);
  }
  return listeners;
}

/**
 * `localStorage`-backed implementation of `IAuthSessionStore`, also used over
 * a `WaldeAuthStorage` passed to `MakeWalde({ authStorage })`.
 * Persists one `StoredAuthSessionV1` item per pool under `walde.auth.<pool>`,
 * removes corrupt or unknown-version items on read, delivers same-tab writes
 * across all `MakeWalde()` instances on the page, and delivers cross-tab
 * updates via the `storage` event. While the default pool has a session, one
 * more item under `walde.default-user-pool` names that pool.
 */
export class LocalStorageAuthSessionStore implements IAuthSessionStore {
  private readonly localListeners = new Set<StoreListener>();
  private readonly boundStorageHandler: (event: StorageEventLike) => void;
  private storageListenerAttached = false;

  constructor(
    private readonly storage: WaldeAuthStorage,
    private readonly eventTarget: StorageEventTargetLike | null,
  ) {
    this.boundStorageHandler = (event: StorageEventLike): void => {
      this.handleCrossTabStorageEvent(event);
    };
  }

  read(pool: string): StoredAuthSessionV1 | null {
    const key = `${AUTH_STORAGE_KEY_PREFIX}${pool}`;
    const raw = this.storage.getItem(key);
    if (raw === null) {
      return null;
    }
    const parsed = parseStoredAuthSession(raw);
    if (parsed === null) {
      this.storage.removeItem(key);
      this.recordDefaultPool(pool, false);
      return null;
    }
    return parsed;
  }

  write(pool: string, session: StoredAuthSessionV1, context?: AuthSessionWriteContext): void {
    const key = `${AUTH_STORAGE_KEY_PREFIX}${pool}`;
    // The session goes last: an `authStorage` that keeps one value whatever
    // the key must end up holding the session.
    if (context?.isDefaultPool !== undefined) {
      this.recordDefaultPool(pool, context.isDefaultPool);
    }
    this.storage.setItem(key, JSON.stringify(session));
    this.emitSameTab({
      pool,
      session,
      poolConfig: context?.poolConfig,
      isDefaultPool: context?.isDefaultPool,
    });
  }

  clear(pool: string, context?: AuthSessionWriteContext): void {
    const key = `${AUTH_STORAGE_KEY_PREFIX}${pool}`;
    this.storage.removeItem(key);
    this.recordDefaultPool(pool, false);
    this.emitSameTab({
      pool,
      session: null,
      poolConfig: context?.poolConfig,
      isDefaultPool: context?.isDefaultPool,
    });
  }

  recordDefaultPool(pool: string, isDefaultPool: boolean): void {
    // An `authStorage` may accept the session's key alone. A sign-in or a
    // sign-out must not fail for this record: without it, only a sign-out
    // that cannot read the manifest does not find the default pool's session.
    try {
      const raw = this.storage.getItem(DEFAULT_POOL_STORAGE_KEY);
      const recorded = typeof raw === 'string' ? parseStoredDefaultPool(raw) : null;
      if (typeof raw === 'string' && recorded === null) {
        // Not this SDK's record: the session of a storage that keeps one value
        // whatever the key, or the record of a newer SDK.
        return;
      }
      if (isDefaultPool && recorded?.pool !== pool) {
        const record: StoredDefaultPoolV1 = { apiVersion: STORED_DEFAULT_POOL_API_VERSION, pool };
        this.storage.setItem(DEFAULT_POOL_STORAGE_KEY, JSON.stringify(record));
      } else if (!isDefaultPool && recorded?.pool === pool) {
        this.storage.removeItem(DEFAULT_POOL_STORAGE_KEY);
      } else {
        return; // The record is right as it is.
      }
    } catch {
      return;
    }
  }

  readDefaultPool(): string | null {
    try {
      const raw = this.storage.getItem(DEFAULT_POOL_STORAGE_KEY);
      return typeof raw === 'string' ? (parseStoredDefaultPool(raw)?.pool ?? null) : null;
    } catch {
      return null;
    }
  }

  subscribe(listener: StoreListener): () => void {
    const sameTabSet = getSameTabSubscribers(this.storage);
    sameTabSet.add(listener);
    this.localListeners.add(listener);
    this.attachStorageListenerIfNeeded();

    return (): void => {
      sameTabSet.delete(listener);
      this.localListeners.delete(listener);
      this.detachStorageListenerIfUnused();
    };
  }

  private emitSameTab(event: AuthSessionStoreChangeEvent): void {
    const subscribers = [...getSameTabSubscribers(this.storage)];
    for (const listener of subscribers) {
      listener(event);
    }
  }

  private attachStorageListenerIfNeeded(): void {
    if (this.eventTarget !== null && !this.storageListenerAttached && this.localListeners.size > 0) {
      this.eventTarget.addEventListener('storage', this.boundStorageHandler);
      this.storageListenerAttached = true;
    }
  }

  private detachStorageListenerIfUnused(): void {
    if (this.eventTarget !== null && this.storageListenerAttached && this.localListeners.size === 0) {
      this.eventTarget.removeEventListener('storage', this.boundStorageHandler);
      this.storageListenerAttached = false;
    }
  }

  private handleCrossTabStorageEvent(event: StorageEventLike): void {
    if (
      event.storageArea !== undefined &&
      event.storageArea !== null &&
      event.storageArea !== this.storage
    ) {
      return;
    }

    let change: AuthSessionStoreChangeEvent | null = null;
    if (event.key === null) {
      change = { pool: '*', session: null };
    } else if (event.key.startsWith(AUTH_STORAGE_KEY_PREFIX)) {
      const pool = event.key.slice(AUTH_STORAGE_KEY_PREFIX.length);
      if (event.newValue === null) {
        change = { pool, session: null };
      } else {
        const parsed = parseStoredAuthSession(event.newValue);
        change = { pool, session: parsed };
      }
    }

    if (change === null) {
      return;
    }

    for (const listener of [...this.localListeners]) {
      listener(change);
    }
  }
}
