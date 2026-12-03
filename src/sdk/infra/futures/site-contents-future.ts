import { Future, Result, ok, err } from '@/std';
import type { WaldeAdmin } from './walde-admin-future';
import { ContentRepo } from '@/sdk/domain/ports/out/content-repo';
import { FutureMediator } from '@/sdk/domain/ports/out/future-mediator';
import { MediableFuture } from '@/sdk/domain/ports/in/mediable-future';
import { CommandDescriptor } from '@/sdk/domain/entities/command-descriptor';
import { consultMediator } from './consult-mediator';
import { deserializeResult } from '@/sdk/domain/entities/serialized-result';

/**
 * One row of the site's content list: the repository's plain content-row
 * DTO (id, siteId, name, key, state, formatId), deliberately not the
 * `Content` entity class — the row DTO is the `content.list` command's wire
 * value. The `formatId` is additive on that permanent wire vocabulary.
 */
export interface SiteContentRow {
  id: string | undefined;
  siteId: string;
  name: string;
  key: string;
  state: string;
  formatId: string;
}

/**
 * The mediable `content.list` future behind `admin.contents({ siteId })`.
 * Today's hub read was a direct repository call; the mediation seam is the
 * Future seam, so the read gained a future shaped identically to every
 * other mediated read — dehydrate, consult, fall back.
 */
export class SiteContentsListFuture extends Future<SiteContentRow[], WaldeAdmin> implements MediableFuture {
  constructor(
    private readonly input: {
      parent: WaldeAdmin;
      contentRepo: ContentRepo;
      siteId: string;
      mediator?: FutureMediator;
    },
  ) {
    super({ parent: input.parent });
  }

  dehydrate(): CommandDescriptor {
    return { op: 'content.list', params: { siteId: this.input.siteId } };
  }

  async resolve(): Promise<Result<SiteContentRow[], string>> {
    const mediated = await consultMediator(this.input.mediator, this.dehydrate());
    if (mediated !== null) {
      return deserializeResult<SiteContentRow[]>(mediated);
    }
    try {
      const contents = await this.input.contentRepo.list(this.input.siteId);
      return ok(
        contents.map((content) => ({
          id: content.id,
          siteId: content.siteId,
          name: content.name,
          key: content.key,
          state: content.state,
          formatId: content.formatId,
        })),
      );
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : String(e));
    }
  }
}

/**
 * The site-scoped contents resource obtained through
 * `admin.contents({ siteId })`; its `list()` is the mediable
 * `content.list` future.
 */
export class SiteContentsFuture extends Future<never, WaldeAdmin> {
  constructor(
    private readonly input: {
      parent: WaldeAdmin;
      contentRepo: ContentRepo;
      siteId: string;
      mediator?: FutureMediator;
    },
  ) {
    super({ parent: input.parent });
  }

  list(): SiteContentsListFuture {
    return new SiteContentsListFuture(this.input);
  }

  async resolve(): Promise<Result<never, string>> {
    return err('SiteContentsFuture is not directly resolvable; call list()');
  }
}
