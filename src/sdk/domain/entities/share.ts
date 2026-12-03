/**
 * The closed vocabulary of shareable resource types (the
 * shareable-links spec). v1 holds exactly one entry: the estimate.
 */
export type ShareResourceType = 'estimate';

/**
 * The author identity stamped on a share's creation: the display name,
 * the hidden user id (the empty string for agent callers), and the
 * avatar discriminator — the document kernel's shape, verbatim.
 */
export interface ShareAuthor {
  name: string;
  userId: string;
  authorType: 'user' | 'agent';
}

/**
 * A share (the shareable-links spec): the record that grants
 * unauthenticated, read-only access to exactly one entity through
 * `hub.walde.ai/s/<slug>`. `url` is the absolute ready-to-paste link
 * the server composes; `expiresAt` is ISO 8601, exactly 365 days after
 * `createdAt`. Liveness is the pair's existence plus the moment being
 * before `expiresAt` — there is no state field.
 */
export interface Share {
  slug: string;
  url: string;
  resourceType: ShareResourceType;
  resourceId: string;
  createdBy: ShareAuthor;
  createdAt: string;
  expiresAt: string;
}

/**
 * The answer of the create operation's ensure semantics: the share —
 * the existing one when a live share already existed, the freshly
 * minted one otherwise — and whether this call minted it.
 */
export interface ShareCreationResult {
  share: Share;
  created: boolean;
}
