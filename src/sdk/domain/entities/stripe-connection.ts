/** `test` moves no money, `live` does. An account can be connected once in each. */
export type StripeConnectionMode = 'test' | 'live';

/** Where a connection stands. `connecting` until Stripe has the address for the events, `active` when it works, `key-refused` when Stripe no longer takes the key. */
export type StripeConnectionState = 'connecting' | 'active' | 'key-refused';

/** What stops payments on an account whose key works. */
export type StripeConnectionProblem = 'charges-disabled';

/** A Stripe account that the tenant connected, in one mode. */
export interface StripeConnection {
  /** The account's id and the mode, such as `acct_1Q8bR2-test`. */
  readonly id: string;
  /** The id Stripe gives the account. */
  readonly accountId: string;
  readonly mode: StripeConnectionMode;
  /** How it was connected: with the account's API keys. */
  readonly method: 'keys';
  /** The business name on Stripe, or the account's id when it has none. */
  readonly name: string;
  /** The last four characters of the secret key. */
  readonly keyEnding: string;
  readonly state: StripeConnectionState;
  readonly problems: readonly StripeConnectionProblem[];
  readonly usedBy: readonly { readonly projectId: string; readonly stage: string }[];
  /** ISO instant of the newest event of the account; empty before the first one. */
  readonly lastEventAt: string;
}

/** The tenant's Stripe accounts, and what the platform can do with them. */
export interface StripeOverview {
  readonly connections: readonly StripeConnection[];
  /** Whether an account can also be connected by signing in on Stripe. */
  readonly signIn: boolean;
  /** Whether the code of a stage can use its account. Before that a connected account does nothing. */
  readonly usableInCode: boolean;
}

/** A stage with the Stripe account it uses. */
export interface StripeStage {
  readonly stage: string;
  readonly connection: StripeConnection | null;
  /** The tasks subscribed to an event of Stripe. */
  readonly receivers: readonly string[];
}

/** The two keys of one account in one mode, from Stripe's page of API keys. */
export interface StripeKeysInput {
  /** A restricted key (`rk_`) or the secret key (`sk_`). Walde encrypts it and never answers it. */
  readonly secretKey: string;
  /** The key that a page may show (`pk_`). */
  readonly publishableKey: string;
}

export interface StripeUseInput {
  readonly connectionId: string;
  /** Whether the account is a live one. It must match, so code that starts to charge real cards says so. */
  readonly live: boolean;
}
