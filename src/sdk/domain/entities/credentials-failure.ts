import type { Err, Ok } from '@/std';

/**
 * Why a step of `admin.credentials()` failed:
 *
 * - `no-credentials`: nothing is stored that the step could give or renew.
 * - `refresh-token-refused`: the sign-in is over, and only a new one helps.
 * - `other`: everything else, such as a network that is down. The text says
 *   what it is, and the stored sign-in may still be good.
 */
export type CredentialsFailureCode = 'no-credentials' | 'refresh-token-refused' | 'other';

/**
 * The failure of a step: `error` is its text, and `code` says which kind it is.
 * The SDK sets the code on every failure. The type leaves it optional, so that
 * it stays interchangeable with the plain `Err` that the steps answered before.
 */
export type CredentialsFailure = Err<any> & { readonly code?: CredentialsFailureCode };

/** What a step of `admin.credentials()` resolves to. */
export type CredentialsResult<T> = Ok<T> | CredentialsFailure;
