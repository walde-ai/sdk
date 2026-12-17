import type {
  IOAuthTransactionStore,
  OAuthTransaction,
} from '@/sdk/domain/ports/out/oauth-transaction-store';

/** The slice of the Web Storage API the store uses. */
export interface OAuthTransactionStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** The `sessionStorage` key of a pool's pending OAuth sign-in. */
export function oauthTransactionKey(poolName: string): string {
  return `walde.auth.${poolName}.oauth`;
}

function parseTransaction(raw: string): OAuthTransaction | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  const record = parsed as Record<string, unknown>;
  const { state, verifier, redirect } = record;
  if (typeof state !== 'string' || state.length === 0) {
    return null;
  }
  if (typeof verifier !== 'string' || verifier.length === 0) {
    return null;
  }
  if (redirect !== null && typeof redirect !== 'string') {
    return null;
  }
  return { state, verifier, redirect };
}

/**
 * `IOAuthTransactionStore` over the tab's `sessionStorage`, which survives the
 * navigation to the provider and back but not the tab. A corrupt entry reads
 * as no transaction. Without a storage (outside a browser) it is unavailable.
 */
export class SessionStorageOAuthTransactionStore implements IOAuthTransactionStore {
  constructor(private readonly storage: OAuthTransactionStorage | null) {}

  available(): boolean {
    return this.storage !== null;
  }

  save(poolName: string, transaction: OAuthTransaction): void {
    this.storage?.setItem(
      oauthTransactionKey(poolName),
      JSON.stringify({
        state: transaction.state,
        verifier: transaction.verifier,
        redirect: transaction.redirect,
      }),
    );
  }

  read(poolName: string): OAuthTransaction | null {
    const raw = this.storage?.getItem(oauthTransactionKey(poolName)) ?? null;
    return raw === null ? null : parseTransaction(raw);
  }

  delete(poolName: string): void {
    this.storage?.removeItem(oauthTransactionKey(poolName));
  }
}

/** The page's `sessionStorage`, or `null` outside a browser or when the browser refuses it. */
export function resolveSessionStorage(): OAuthTransactionStorage | null {
  try {
    if (typeof window === 'undefined' || window === null) {
      return null;
    }
    const storage = window.sessionStorage as Partial<Storage> | undefined;
    if (
      storage === undefined ||
      typeof storage.getItem !== 'function' ||
      typeof storage.setItem !== 'function' ||
      typeof storage.removeItem !== 'function'
    ) {
      return null;
    }
    return storage as OAuthTransactionStorage;
  } catch {
    return null;
  }
}
