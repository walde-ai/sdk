import type { CaseUser } from './walde-case';

export interface CustomerDeletionParams {
  /**
   * Whose cases to delete: a user, or a person by the exact identifier that
   * the start gave. `Anna@example.com` and `anna@example.com` are two people.
   */
  readonly requester: CaseUser | { readonly external: string };
}

/** A deletion that goes on without the caller. */
export interface StartedCustomerDeletion {
  /** Its progress is read with it. */
  readonly id: string;
}

/** How far the deletion of a customer's cases is. It never says whose cases they are. */
export interface WaldeCustomerDeletion extends StartedCustomerDeletion {
  /** `running` until nothing is left of any of them, which takes about two hours. */
  readonly state: 'running' | 'completed';
  /** The cases that nobody can open any more. */
  readonly found: number;
  /** Those of them whose runs, comments and files are gone. */
  readonly deleted: number;
  /** ISO 8601 in UTC. */
  readonly requestedAt: string;
  readonly completedAt: string | null;
}
