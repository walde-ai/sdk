import { Future, Result, ok, err } from '@/std';
import type { WaldeAdmin } from './walde-admin-future';
import { EstimateEnvelope } from '@/sdk/domain/entities/estimate';
import { EstimateRepository } from '@/sdk/domain/ports/out/estimate-repository';
import { FutureMediator } from '@/sdk/domain/ports/out/future-mediator';
import { MediableFuture } from '@/sdk/domain/ports/in/mediable-future';
import { CommandDescriptor } from '@/sdk/domain/entities/command-descriptor';
import { consultMediator } from './consult-mediator';
import { deserializeResult } from '@/sdk/domain/entities/serialized-result';
import { EstimateFuture } from './estimate-future';

/**
 * The mediable `estimates.list` future. The unfiltered variant dehydrates
 * an empty-string `projectId` so the round trip preserves the filter's
 * semantics — and a scoped `forProject` list carries the linked-plus-
 * unlinked meaning the dev view consumes (the server returns exactly the
 * estimates whose projectId equals the parameter or the empty string).
 */
export class EstimatesFuture extends Future<EstimateEnvelope[], WaldeAdmin> implements MediableFuture {
  private projectIdFilter?: string;
  private readonly mediator?: FutureMediator;

  constructor({ parent, estimateRepo, mediator, projectId }: { parent: WaldeAdmin; estimateRepo: EstimateRepository; mediator?: FutureMediator; projectId?: string }) {
    super({ parent });
    this.estimateRepo = estimateRepo;
    this.mediator = mediator;
    this.projectIdFilter = projectId;
  }

  private estimateRepo: EstimateRepository;

  forProject(projectId: string): EstimatesFuture {
    const future = new EstimatesFuture({ parent: this.parent, estimateRepo: this.estimateRepo, mediator: this.mediator });
    future.projectIdFilter = projectId;
    return future;
  }

  /**
   * Create a new estimate through the bound future (the collection future
   * owns creation because the estimate id does not exist yet).
   */
  create(opts: { projectId: string; title: string; language: string; currency: string; author?: string }): EstimateFuture {
    const future = new EstimateFuture({ parent: this.parent, estimateRepo: this.estimateRepo });
    return future.create(opts);
  }

  dehydrate(): CommandDescriptor {
    return { op: 'estimates.list', params: { projectId: this.projectIdFilter ?? '' } };
  }

  async resolve(): Promise<Result<EstimateEnvelope[], string>> {
    const mediated = await consultMediator(this.mediator, this.dehydrate());
    if (mediated !== null) {
      return deserializeResult<EstimateEnvelope[]>(mediated);
    }
    return await this.resolveLocally();
  }

  private async resolveLocally(): Promise<Result<EstimateEnvelope[], string>> {
    try {
      const envelopes = await this.estimateRepo.list(this.projectIdFilter);
      return ok(envelopes);
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : String(e));
    }
  }
}
