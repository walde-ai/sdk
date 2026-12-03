import { Future, Result, ok, err } from '@/std';
import type { WaldeAdmin } from './walde-admin-future';
import { BriefEnvelope } from '@/sdk/domain/entities/brief';
import { BriefRepository } from '@/sdk/domain/ports/out/brief-repository';
import { FutureMediator } from '@/sdk/domain/ports/out/future-mediator';
import { MediableFuture } from '@/sdk/domain/ports/in/mediable-future';
import { CommandDescriptor } from '@/sdk/domain/entities/command-descriptor';
import { consultMediator } from './consult-mediator';
import { deserializeResult } from '@/sdk/domain/entities/serialized-result';

/**
 * The mediable `briefs.list` future. The unfiltered variant dehydrates an
 * empty-string `projectId` so the round trip preserves the filter's
 * semantics (absent vs empty mean the same list on the repository).
 */
export class BriefsFuture extends Future<BriefEnvelope[], WaldeAdmin> implements MediableFuture {
  private projectIdFilter?: string;
  private readonly mediator?: FutureMediator;

  constructor({ parent, briefRepo, mediator, projectId }: { parent: WaldeAdmin; briefRepo: BriefRepository; mediator?: FutureMediator; projectId?: string }) {
    super({ parent });
    this.briefRepo = briefRepo;
    this.mediator = mediator;
    this.projectIdFilter = projectId;
  }

  private briefRepo: BriefRepository;

  forProject(projectId: string): BriefsFuture {
    const future = new BriefsFuture({ parent: this.parent, briefRepo: this.briefRepo, mediator: this.mediator });
    future.projectIdFilter = projectId;
    return future;
  }

  dehydrate(): CommandDescriptor {
    return { op: 'briefs.list', params: { projectId: this.projectIdFilter ?? '' } };
  }

  async resolve(): Promise<Result<BriefEnvelope[], string>> {
    const mediated = await consultMediator(this.mediator, this.dehydrate());
    if (mediated !== null) {
      return deserializeResult<BriefEnvelope[]>(mediated);
    }
    return await this.resolveLocally();
  }

  private async resolveLocally(): Promise<Result<BriefEnvelope[], string>> {
    try {
      const envelopes = await this.briefRepo.list(this.projectIdFilter);
      return ok(envelopes);
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : String(e));
    }
  }
}
