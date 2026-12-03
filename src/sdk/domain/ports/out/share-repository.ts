import { Share, ShareCreationResult, ShareResourceType } from '@/sdk/domain/entities/share';

/** The object a share's three operations key on. */
export interface ShareResourceRef {
  resourceType: ShareResourceType;
  resourceId: string;
}

/**
 * The create operation's input: the resource reference plus the agent
 * caller's self-identified author. The `author.name` is required for
 * run-token (agent) callers — the server's author resolver rejects its
 * absence — and ignored for user callers (the server stamps the registry
 * display name), mirroring the append-event author contract.
 */
export interface ShareCreateRef extends ShareResourceRef {
  author?: { name: string };
}

/**
 * Port for the share management operations (the shareable-links spec):
 * one `POST /v1/share-operations` call per operation, the op and data
 * carried in the body. `create` is the ensure semantics — it resolves
 * to the existing share with `created: false` when one is live.
 */
export interface ShareRepository {
  create(resource: ShareCreateRef): Promise<ShareCreationResult>;

  get(resource: ShareResourceRef): Promise<Share>;

  revoke(resource: ShareResourceRef): Promise<{ slug: string }>;
}
