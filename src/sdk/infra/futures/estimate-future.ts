import { Future, Result, ok, err } from '@/std';
import type { WaldeAdmin } from './walde-admin-future';
import { Estimate, EstimateEvent } from '@/sdk/domain/entities/estimate';
import { EstimateRepository } from '@/sdk/domain/ports/out/estimate-repository';
import { FutureMediator } from '@/sdk/domain/ports/out/future-mediator';
import { MediableFuture } from '@/sdk/domain/ports/in/mediable-future';
import { CommandDescriptor } from '@/sdk/domain/entities/command-descriptor';
import { consultMediator } from './consult-mediator';
import { deserializeResult } from '@/sdk/domain/entities/serialized-result';
import { WaldeConfigurationError } from '@/sdk/domain/errors';

/**
 * The future of one estimate's raw event log — the lifecycle timeline's
 * source. Never mediable: only the two read surfaces (`estimates.list`,
 * `estimates.get`) are.
 */
export class EstimateEventsFuture extends Future<EstimateEvent[], WaldeAdmin> {
  constructor({ parent, estimateRepo, estimateId }: { parent: WaldeAdmin; estimateRepo: EstimateRepository; estimateId: string }) {
    super({ parent });
    this.estimateRepo = estimateRepo;
    this.estimateId = estimateId;
  }

  private estimateRepo: EstimateRepository;
  private estimateId: string;

  async resolve(): Promise<Result<EstimateEvent[], string>> {
    try {
      const events = await this.estimateRepo.getEvents(this.estimateId);
      return ok(events);
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : String(e));
    }
  }
}

/**
 * The bound estimate future: reads and mutates one estimate. The read shape
 * (a bound estimateId and no operation) is mediable as `estimates.get`;
 * every mutation operation never consults the mediator.
 *
 * Operation set: `resolve` (read), `setContent` (a subset of the five
 * sections, one event), `addComment`, `markReady`, `reopenDraft`, `archive`,
 * `events`, and the raw `appendEvent` escape hatch.
 */
export class EstimateFuture extends Future<Estimate, WaldeAdmin> implements MediableFuture {
  private estimateId?: string;
  private operation: 'create' | 'setContent' | 'markReady' | 'reopenDraft' | 'archive' | 'addComment' | 'appendEvent' | null = null;
  private operationParams: Record<string, any> = {};
  private readonly mediator?: FutureMediator;

  constructor({ parent, estimateRepo, estimateId, mediator }: { parent: WaldeAdmin; estimateRepo: EstimateRepository; estimateId?: string; mediator?: FutureMediator }) {
    super({ parent });
    this.estimateRepo = estimateRepo;
    this.estimateId = estimateId;
    this.mediator = mediator;
  }

  private estimateRepo: EstimateRepository;

  /**
   * The mediable `estimates.get` descriptor. Only meaningful for the read
   * shape of this future (a bound estimateId and no operation): the
   * mutation operations never consult the mediator.
   */
  dehydrate(): CommandDescriptor {
    return { op: 'estimates.get', params: { estimateId: this.estimateId ?? '' } };
  }

  /**
   * Create a new estimate. `projectId` may be the empty string — the
   * unlinked estimate, written before any project exists. The `title`,
   * `language`, and `currency` ride the creating event; `language` is a
   * two-letter lowercase ISO 639-1 code and `currency` a three-letter
   * uppercase ISO 4217 code, both immutable after creation.
   */
  create(opts: { projectId: string; title: string; language: string; currency: string; author?: string }): EstimateFuture {
    if (!opts.title || opts.title.trim() === '') {
      throw new WaldeConfigurationError('title is required and must be non-empty');
    }
    if (!/^[a-z]{2}$/.test(opts.language)) {
      throw new WaldeConfigurationError('language must be a two-letter lowercase ISO 639-1 code (for example "en")');
    }
    if (!/^[A-Z]{3}$/.test(opts.currency)) {
      throw new WaldeConfigurationError('currency must be a three-letter uppercase ISO 4217 code (for example "EUR")');
    }

    const future = new EstimateFuture({ parent: this.parent, estimateRepo: this.estimateRepo });
    future.operation = 'create';
    future.operationParams = {
      projectId: opts.projectId,
      title: opts.title,
      language: opts.language,
      currency: opts.currency,
      author: opts.author ?? 'user',
    };
    return future;
  }

  /**
   * Append an `edit` carrying any subset of the six sections (and
   * optionally the title). Each present key is a full snapshot; accepted
   * only while the estimate is DRAFT.
   */
  setContent(content: {
    title?: string;
    methodology?: string;
    executiveSummary?: string;
    requirements?: Estimate['requirements'];
    scope?: Estimate['scope'];
    lifecycle?: Estimate['lifecycle'];
    financials?: Estimate['financials'];
  }, opts?: { author?: string }): EstimateFuture {
    if (!this.estimateId) {
      throw new WaldeConfigurationError('Estimate ID required for setContent operation');
    }

    const payloadKeys = ['title', 'methodology', 'executiveSummary', 'requirements', 'scope', 'lifecycle', 'financials'];
    const present = payloadKeys.filter(key => (content as Record<string, unknown>)[key] !== undefined);
    if (present.length === 0) {
      throw new WaldeConfigurationError('At least one of title or a section must be provided');
    }

    const future = new EstimateFuture({ parent: this.parent, estimateRepo: this.estimateRepo, estimateId: this.estimateId });
    future.operation = 'setContent';
    future.operationParams = {
      content,
      author: opts?.author ?? 'user',
    };
    return future;
  }

  markReady(opts?: { author?: string }): EstimateFuture {
    if (!this.estimateId) {
      throw new WaldeConfigurationError('Estimate ID required for markReady operation');
    }

    const future = new EstimateFuture({ parent: this.parent, estimateRepo: this.estimateRepo, estimateId: this.estimateId });
    future.operation = 'markReady';
    future.operationParams = { author: opts?.author ?? 'user' };
    return future;
  }

  reopenDraft(opts?: { author?: string }): EstimateFuture {
    if (!this.estimateId) {
      throw new WaldeConfigurationError('Estimate ID required for reopenDraft operation');
    }

    const future = new EstimateFuture({ parent: this.parent, estimateRepo: this.estimateRepo, estimateId: this.estimateId });
    future.operation = 'reopenDraft';
    future.operationParams = { author: opts?.author ?? 'user' };
    return future;
  }

  archive(opts?: { author?: string }): EstimateFuture {
    if (!this.estimateId) {
      throw new WaldeConfigurationError('Estimate ID required for archive operation');
    }

    const future = new EstimateFuture({ parent: this.parent, estimateRepo: this.estimateRepo, estimateId: this.estimateId });
    future.operation = 'archive';
    future.operationParams = { author: opts?.author ?? 'user' };
    return future;
  }

  addComment(opts: { content: string; author?: string }): EstimateFuture {
    if (!this.estimateId) {
      throw new WaldeConfigurationError('Estimate ID required for addComment operation');
    }

    const future = new EstimateFuture({ parent: this.parent, estimateRepo: this.estimateRepo, estimateId: this.estimateId });
    future.operation = 'addComment';
    future.operationParams = {
      content: opts.content,
      author: opts.author ?? 'user',
    };
    return future;
  }

  events(): EstimateEventsFuture {
    if (!this.estimateId) {
      throw new WaldeConfigurationError('Estimate ID required for events operation');
    }
    return new EstimateEventsFuture({ parent: this.parent, estimateRepo: this.estimateRepo, estimateId: this.estimateId });
  }

  /**
   * Raw event-append escape hatch. Posts the given event verbatim to the
   * API. The `estimateId` defaults to the EstimateFuture's bound id when
   * omitted; for creation events, leave it unset and provide `projectId`
   * in the params.
   */
  appendEvent(params: {
    type: 'edit' | 'commentAdd';
    payload: Record<string, unknown>;
    projectId?: string;
    author?: { name: string };
    estimateId?: string;
  }): EstimateFuture {
    const future = new EstimateFuture({ parent: this.parent, estimateRepo: this.estimateRepo, estimateId: params.estimateId ?? this.estimateId });
    future.operation = 'appendEvent';
    future.operationParams = {
      type: params.type,
      payload: params.payload,
      projectId: params.projectId,
      author: params.author,
      estimateId: params.estimateId ?? this.estimateId,
    };
    return future;
  }

  async resolve(): Promise<Result<Estimate, string>> {
    if (!this.operation) {
      if (!this.estimateId) {
        return err('No operation specified and no estimateId provided');
      }
      const mediated = await consultMediator(this.mediator, this.dehydrate());
      if (mediated !== null) {
        return deserializeResult<Estimate>(mediated);
      }
      try {
        const estimate = await this.estimateRepo.getById(this.estimateId);
        return ok(estimate);
      } catch (e: unknown) {
        return err(e instanceof Error ? e.message : String(e));
      }
    }

    switch (this.operation) {
      case 'create': {
        try {
          const estimate = await this.estimateRepo.appendEvent({
            projectId: this.operationParams.projectId,
            type: 'edit',
            author: { name: this.operationParams.author },
            payload: {
              title: this.operationParams.title,
              language: this.operationParams.language,
              currency: this.operationParams.currency,
            },
          });
          return ok(estimate);
        } catch (e: unknown) {
          return err(e instanceof Error ? e.message : String(e));
        }
      }
      case 'setContent': {
        try {
          const estimate = await this.estimateRepo.appendEvent({
            estimateId: this.estimateId,
            type: 'edit',
            author: { name: this.operationParams.author },
            payload: this.operationParams.content,
          });
          return ok(estimate);
        } catch (e: unknown) {
          return err(e instanceof Error ? e.message : String(e));
        }
      }
      case 'markReady': {
        try {
          const estimate = await this.estimateRepo.appendEvent({
            estimateId: this.estimateId,
            type: 'edit',
            author: { name: this.operationParams.author },
            payload: { state: 'READY' },
          });
          return ok(estimate);
        } catch (e: unknown) {
          return err(e instanceof Error ? e.message : String(e));
        }
      }
      case 'reopenDraft': {
        try {
          const estimate = await this.estimateRepo.appendEvent({
            estimateId: this.estimateId,
            type: 'edit',
            author: { name: this.operationParams.author },
            payload: { state: 'DRAFT' },
          });
          return ok(estimate);
        } catch (e: unknown) {
          return err(e instanceof Error ? e.message : String(e));
        }
      }
      case 'archive': {
        try {
          const estimate = await this.estimateRepo.appendEvent({
            estimateId: this.estimateId,
            type: 'edit',
            author: { name: this.operationParams.author },
            payload: { state: 'ARCHIVED' },
          });
          return ok(estimate);
        } catch (e: unknown) {
          return err(e instanceof Error ? e.message : String(e));
        }
      }
      case 'addComment': {
        try {
          const estimate = await this.estimateRepo.appendEvent({
            estimateId: this.estimateId,
            type: 'commentAdd',
            author: { name: this.operationParams.author },
            payload: { content: this.operationParams.content },
          });
          return ok(estimate);
        } catch (e: unknown) {
          return err(e instanceof Error ? e.message : String(e));
        }
      }
      case 'appendEvent': {
        try {
          const estimate = await this.estimateRepo.appendEvent({
            estimateId: this.operationParams.estimateId,
            projectId: this.operationParams.projectId,
            type: this.operationParams.type,
            author: this.operationParams.author,
            payload: this.operationParams.payload,
          });
          return ok(estimate);
        } catch (e: unknown) {
          return err(e instanceof Error ? e.message : String(e));
        }
      }
      default:
        return err(`Unknown operation: ${this.operation}`);
    }
  }
}
