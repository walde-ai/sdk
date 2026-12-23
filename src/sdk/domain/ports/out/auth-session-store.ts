import type { StoredAuthSessionV1 } from '@/sdk/domain/entities/auth/stored-auth-session';
import type { UserPoolConfig } from '@/sdk/domain/entities/auth/user-pool-config';

export interface AuthSessionStoreChangeEvent {
  /** Kebab-case pool name, or `'*'` when the entire backing storage was cleared. */
  readonly pool: string;
  readonly session: StoredAuthSessionV1 | null;
  /**
   * Optional in-memory hint carried only by same-tab notifications so a sibling
   * `MakeWalde()` instance on the same page can decode immediately without a
   * second manifest fetch. Never persisted.
   */
  readonly poolConfig?: UserPoolConfig;
  readonly isDefaultPool?: boolean;
}

export interface AuthSessionWriteContext {
  readonly poolConfig?: UserPoolConfig;
  readonly isDefaultPool?: boolean;
}

/**
 * Storage port for persisted per-pool authentication sessions and cross-tab /
 * cross-instance change delivery.
 */
export interface IAuthSessionStore {
  read(pool: string): StoredAuthSessionV1 | null;
  write(pool: string, session: StoredAuthSessionV1, context?: AuthSessionWriteContext): void;
  clear(pool: string, context?: AuthSessionWriteContext): void;
  /**
   * Records whether `pool`, which holds a session, is the site's default pool.
   * `write` does it by itself from its context, and `clear` drops the record
   * with the session. It never throws: the record only lets a sign-out without
   * a connection find the session.
   */
  recordDefaultPool(pool: string, isDefaultPool: boolean): void;
  /** The recorded default pool, or `null` when no session of one is known. Never throws. */
  readDefaultPool(): string | null;
  subscribe(listener: (event: AuthSessionStoreChangeEvent) => void): () => void;
}
