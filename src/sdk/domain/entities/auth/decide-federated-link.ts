/**
 * The link decision a Google sign-in applies to a federated pool: whether the
 * Google identity is refused, linked to the native user of the same email
 * (confirming it first when unconfirmed), or linked to a native user created
 * for it.
 *
 * The API owns the original at
 * `packages/api/src/domain/entities/user-pool/decide-federated-link.ts`, which
 * the deployed sign-up trigger runs. This copy serves the local consent page
 * of `walde dev`. The module has no imports, and a parity test pins the two
 * copies to the same answers.
 */

export type FederatedNativeUserStatus = 'CONFIRMED' | 'UNCONFIRMED' | 'OTHER';

export interface FederatedLinkInput {
  /** request.userAttributes.email_verified as Cognito passes it (the string "true", or anything else). */
  readonly emailVerified: unknown;
  /** The email as Google reports it. */
  readonly email: string;
  readonly name: string | undefined;
  /** The native (non-federated) user with this email, or null. */
  readonly nativeUser: { readonly username: string; readonly status: FederatedNativeUserStatus } | null;
}

export type FederatedLinkDecision =
  | { readonly kind: 'refuse'; readonly message: 'Google did not verify this email address.' }
  | { readonly kind: 'link'; readonly username: string }
  | { readonly kind: 'confirm-and-link'; readonly username: string }
  | { readonly kind: 'create-and-link'; readonly email: string; readonly name: string };

/**
 * Decides how a Google sign-in joins the pool. An unverified Google email is
 * refused. A confirmed native user, or one in another state such as
 * `FORCE_CHANGE_PASSWORD`, is linked. An unconfirmed native user is confirmed
 * and linked (the executor also replaces its password). Without a native user,
 * one is created with the lowercased email and linked.
 */
export function decideFederatedLink(input: FederatedLinkInput): FederatedLinkDecision {
  if (input.emailVerified !== true && input.emailVerified !== 'true') {
    return { kind: 'refuse', message: 'Google did not verify this email address.' };
  }
  if (input.nativeUser === null) {
    return { kind: 'create-and-link', email: input.email.toLowerCase(), name: input.name ?? '' };
  }
  if (input.nativeUser.status === 'UNCONFIRMED') {
    return { kind: 'confirm-and-link', username: input.nativeUser.username };
  }
  return { kind: 'link', username: input.nativeUser.username };
}
