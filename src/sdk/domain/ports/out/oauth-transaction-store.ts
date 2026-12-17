/**
 * The pending OAuth sign-in of one pool: the `state` sent to the authorize
 * endpoint, the PKCE verifier its challenge was derived from, and the
 * same-origin path to return to once signed in (`null` when none was given).
 */
export interface OAuthTransaction {
  readonly state: string;
  readonly verifier: string;
  readonly redirect: string | null;
}

/**
 * Keeps one pending OAuth transaction per pool across the navigation to the
 * provider and back. `available()` is false outside a browser, where no
 * transaction can survive a navigation.
 */
export interface IOAuthTransactionStore {
  available(): boolean;
  save(poolName: string, transaction: OAuthTransaction): void;
  read(poolName: string): OAuthTransaction | null;
  delete(poolName: string): void;
}
