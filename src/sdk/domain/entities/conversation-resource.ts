/**
 * The conversation's declared context as the container-facing surfaces
 * serve it (spec `issues/2026-11-01-chat-context-04-context-acquisition`).
 */

/** One association of the calling conversation, as the list answers it. */
export interface ConversationResourceSummary {
  readonly type: 'project';
  readonly id: string;
  /** The project's display name for the project kind. */
  readonly name: string;
  /** ISO-8601 instant the association was added. */
  readonly addedAt: string;
  /** The opener's email, the literal `agent`, or the empty legacy marker. */
  readonly addedBy: string;
  /** Whether this entry is the primary project (the first project in the association order). */
  readonly primary: boolean;
}

/** A git credential as the platform issues it: the scheme names how a consumer authenticates, the secret is that scheme's opaque payload. */
export interface ConversationResourceCredential {
  readonly scheme: string;
  readonly secret: string;
}

/**
 * Where to dial the clone URL's host when its name does not resolve: the
 * host and port the URL carries and the address that serves them, read
 * when the grant was issued.
 */
export interface ConversationResourceResolveHint {
  readonly host: string;
  readonly port: number;
  readonly address: string;
}

/** The add operation's input: one resource ref (`type` and `id`, both non-empty). */
export interface ConversationResourceAddInput {
  readonly type: 'project';
  readonly id: string;
}

/**
 * The add operation's answer: the materialization bundle the container
 * clones the resource from itself, with the idempotence flag. The
 * credentials exist in this value and the clone subprocess's
 * environment only — never in a tool result, the transcript, or any
 * log.
 */
export interface ConversationResourceAddResult {
  /** Whether the association already existed — the idempotent re-add still answers a fresh bundle. */
  readonly alreadyPresent: boolean;
  readonly type: 'project';
  readonly id: string;
  readonly name: string;
  /** The grant's opaque credential; the clone's credential helper dispatches on its scheme. */
  readonly credential: ConversationResourceCredential;
  /** The certificate to pin for the clone URL's host, when the grant carries one. */
  readonly trustedCertificatePem?: string;
  /** The address to dial for the clone URL's host, when the grant carries one. */
  readonly resolveHint?: ConversationResourceResolveHint;
  /**
   * The fields an API of the previous release answered instead of the
   * credential. A container of that release reads them; this SDK reads
   * the credential.
   */
  readonly credentials?: string;
  readonly region?: string;
  readonly repositoryUrl: string;
  readonly branch: string;
  /** The local path the shared workspace layout rule assigns the project. */
  readonly path: string;
  /** The kind-owned access description, delivered verbatim to the model. */
  readonly accessDescription: string;
}
