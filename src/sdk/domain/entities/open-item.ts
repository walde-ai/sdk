import type { StageDeploymentFailureReason } from './stage-deployment';
import type { StripeConnectionMode, StripeConnectionProblem } from './stripe-connection';
import type { WhatsAppNumberProblem, WhatsAppNumberState } from './whatsapp';

/** The states of a GitHub connection a person has to resolve. */
export type GitHubAttentionState = 'conflict' | 'no-access' | 'failed';

/** The newest deployment of a stage failed; it ends when a newer deployment starts, or after seven days. */
export interface DeploymentFailedOpenItem {
  readonly kind: 'deployment-failed';
  readonly projectId: string;
  readonly stageName: string;
  readonly deploymentId: string;
  readonly reason: StageDeploymentFailureReason;
  /** ISO instant the deployment finished. */
  readonly since: string;
}

/** A project's GitHub connection needs a person; it ends when the connection syncs again. */
export interface GitHubAttentionOpenItem {
  readonly kind: 'github-attention';
  readonly projectId: string;
  readonly state: GitHubAttentionState;
  /** The repository's full name, `owner/name`. */
  readonly repository: string;
  /** ISO instant of the last sync, or of the connection before its first one. */
  readonly since: string;
}

/** What stops the messages of a number: its state, or a problem of an active one. */
export type WhatsAppAttentionReason = Extract<WhatsAppNumberState, 'access-lost' | 'disabled' | 'suspended'> | WhatsAppNumberProblem;

/** Something stops the messages of a WhatsApp number that a stage uses; it ends when the number works again. */
export interface WhatsAppAttentionOpenItem {
  readonly kind: 'whatsapp-attention';
  readonly projectId: string;
  readonly stageName: string;
  readonly phoneNumberId: string;
  /** E.164, with the plus sign. */
  readonly phoneNumber: string;
  readonly displayName: string;
  readonly reason: WhatsAppAttentionReason;
  /** ISO instant the number was connected; Walde stores no time for its state. */
  readonly since: string;
}

/** A Stripe account that a stage uses takes no payments; it ends when the account works again. */
export interface StripeAttentionOpenItem {
  readonly kind: 'stripe-attention';
  readonly projectId: string;
  readonly stageName: string;
  readonly connectionId: string;
  /** The name of the account on Stripe. */
  readonly displayName: string;
  readonly mode: StripeConnectionMode;
  /** Stripe refuses the key, or a problem of an account whose key works. */
  readonly reason: 'key-refused' | StripeConnectionProblem;
  /** ISO instant the account was connected; Walde stores no time for its state. */
  readonly since: string;
}

/**
 * Something that waits for a person, discriminated by `kind`. New kinds join
 * the union, so a reader skips a kind it does not know.
 */
export type OpenItem = DeploymentFailedOpenItem | GitHubAttentionOpenItem | WhatsAppAttentionOpenItem | StripeAttentionOpenItem;
