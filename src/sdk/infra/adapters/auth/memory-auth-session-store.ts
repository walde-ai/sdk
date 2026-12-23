import type { StoredAuthSessionV1 } from '@/sdk/domain/entities/auth/stored-auth-session';
import type {
  AuthSessionStoreChangeEvent,
  AuthSessionWriteContext,
  IAuthSessionStore,
} from '@/sdk/domain/ports/out/auth-session-store';

type StoreListener = (event: AuthSessionStoreChangeEvent) => void;

/**
 * In-memory `IAuthSessionStore` used when `globalThis.localStorage` is absent
 * and no `authStorage` is passed (such as Node processes calling
 * `MakeWalde({ url })`). Keeps sessions for the lifetime of the `WaldeFuture`
 * and shares them between its `auth()` and `cloud()` facades.
 */
export class MemoryAuthSessionStore implements IAuthSessionStore {
  private readonly sessions = new Map<string, StoredAuthSessionV1>();
  private readonly listeners = new Set<StoreListener>();
  private defaultPool: string | null = null;

  /** Whether any pool holds a session. */
  isEmpty(): boolean {
    return this.sessions.size === 0;
  }

  read(pool: string): StoredAuthSessionV1 | null {
    const entry = this.sessions.get(pool);
    return entry === undefined ? null : entry;
  }

  write(pool: string, session: StoredAuthSessionV1, context?: AuthSessionWriteContext): void {
    this.sessions.set(pool, session);
    if (context?.isDefaultPool !== undefined) {
      this.recordDefaultPool(pool, context.isDefaultPool);
    }
    this.emit({
      pool,
      session,
      poolConfig: context?.poolConfig,
      isDefaultPool: context?.isDefaultPool,
    });
  }

  clear(pool: string, context?: AuthSessionWriteContext): void {
    this.sessions.delete(pool);
    this.recordDefaultPool(pool, false);
    this.emit({
      pool,
      session: null,
      poolConfig: context?.poolConfig,
      isDefaultPool: context?.isDefaultPool,
    });
  }

  recordDefaultPool(pool: string, isDefaultPool: boolean): void {
    if (isDefaultPool) {
      this.defaultPool = pool;
    } else if (this.defaultPool === pool) {
      this.defaultPool = null;
    }
  }

  readDefaultPool(): string | null {
    return this.defaultPool;
  }

  subscribe(listener: StoreListener): () => void {
    this.listeners.add(listener);
    return (): void => {
      this.listeners.delete(listener);
    };
  }

  private emit(event: AuthSessionStoreChangeEvent): void {
    for (const listener of [...this.listeners]) {
      listener(event);
    }
  }
}
