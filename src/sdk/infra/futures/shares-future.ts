import { Future, Result, ok, err } from '@/std';
import type { WaldeAdmin } from './walde-admin-future';
import { Share, ShareCreationResult } from '@/sdk/domain/entities/share';
import { ShareRepository, ShareCreateRef } from '@/sdk/domain/ports/out/share-repository';

/**
 * The `shares()` collection future (the shareable-links spec): the whole
 * share surface, its three operations mirroring the operations
 * endpoint's one-to-one — `create` (the ensure semantics, resolving to
 * the existing share with `created: false` when one is live), `get`
 * (the tracking read), `revoke` (resolving to the revoked slug). There
 * is no bound per-slug future, and the futures are never mediated: no
 * command descriptors, no service-worker consultation, no cache
 * invalidation seams — the share surface is synchronous
 * request/response only.
 */
export class SharesFuture extends Future<never, WaldeAdmin> {
  constructor({ parent, shareRepo }: { parent: WaldeAdmin; shareRepo: ShareRepository }) {
    super({ parent });
    this.shareRepo = shareRepo;
  }

  private shareRepo: ShareRepository;

  /**
   * Share an object with a customer (returns the existing link when
   * there is one). The answer carries the ready-to-paste `url` and the
   * twelve-month `expiresAt`. The optional `author` is the agent
   * caller's self-identification — required for run-token callers, the
   * server stamps the author identity either way.
   */
  create(resource: ShareCreateRef): CreateShareFuture {
    return new CreateShareFuture({ parent: this.parent, shareRepo: this.shareRepo, resource });
  }

  /** Retrieve the live link for an object (the tracking read). */
  get(resource: { resourceType: 'estimate'; resourceId: string }): GetShareFuture {
    return new GetShareFuture({ parent: this.parent, shareRepo: this.shareRepo, resource });
  }

  /** Revoke the live link for an object — a later re-share mints a fresh slug. */
  revoke(resource: { resourceType: 'estimate'; resourceId: string }): RevokeShareFuture {
    return new RevokeShareFuture({ parent: this.parent, shareRepo: this.shareRepo, resource });
  }

  async resolve(): Promise<Result<never, string>> {
    throw new Error('SharesFuture is not directly resolvable — call create, get, or revoke');
  }
}

/** The create operation's future: resolves to `{ share, created }`. */
export class CreateShareFuture extends Future<ShareCreationResult, WaldeAdmin> {
  constructor({ parent, shareRepo, resource }: {
    parent: WaldeAdmin;
    shareRepo: ShareRepository;
    resource: ShareCreateRef;
  }) {
    super({ parent });
    this.shareRepo = shareRepo;
    this.resource = resource;
  }

  private shareRepo: ShareRepository;
  private resource: ShareCreateRef;

  async resolve(): Promise<Result<ShareCreationResult, string>> {
    try {
      return ok(await this.shareRepo.create(this.resource));
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : String(e));
    }
  }
}

/** The tracking read's future: resolves to the live `Share`. */
export class GetShareFuture extends Future<Share, WaldeAdmin> {
  constructor({ parent, shareRepo, resource }: {
    parent: WaldeAdmin;
    shareRepo: ShareRepository;
    resource: { resourceType: 'estimate'; resourceId: string };
  }) {
    super({ parent });
    this.shareRepo = shareRepo;
    this.resource = resource;
  }

  private shareRepo: ShareRepository;
  private resource: { resourceType: 'estimate'; resourceId: string };

  async resolve(): Promise<Result<Share, string>> {
    try {
      return ok(await this.shareRepo.get(this.resource));
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : String(e));
    }
  }
}

/** The revoke operation's future: resolves to the revoked share's slug. */
export class RevokeShareFuture extends Future<{ slug: string }, WaldeAdmin> {
  constructor({ parent, shareRepo, resource }: {
    parent: WaldeAdmin;
    shareRepo: ShareRepository;
    resource: { resourceType: 'estimate'; resourceId: string };
  }) {
    super({ parent });
    this.shareRepo = shareRepo;
    this.resource = resource;
  }

  private shareRepo: ShareRepository;
  private resource: { resourceType: 'estimate'; resourceId: string };

  async resolve(): Promise<Result<{ slug: string }, string>> {
    try {
      return ok(await this.shareRepo.revoke(this.resource));
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : String(e));
    }
  }
}
