import { ChatSessionRepository } from '@/sdk/domain/ports/out/chat-session-repository';
import { ProjectRepository } from '@/sdk/domain/ports/out/project-repository';
import { BriefRepository } from '@/sdk/domain/ports/out/brief-repository';
import { EstimateRepository } from '@/sdk/domain/ports/out/estimate-repository';
import { FormatRepository } from '@/sdk/domain/ports/out/format-repository';
import { ContentRepo } from '@/sdk/domain/ports/out/content-repo';
import { SiteRepository } from '@/sdk/domain/ports/out/site-repository';
import { OpenItemsRepository } from '@/sdk/domain/ports/out/open-items-repository';
import { ChatsFuture } from './chats-future';
import { ChatFuture } from './chat-future';
import { ProjectsListFuture } from './projects-future';
import { BriefsFuture } from './briefs-future';
import { BriefFuture } from './brief-future';
import { EstimatesFuture } from './estimates-future';
import { EstimateFuture } from './estimate-future';
import { FormatsListFuture } from './formats-future';
import { SiteContentsListFuture } from './site-contents-future';
import { BrowserSiteFuture } from './browser-site-future';
import { OpenItemsListFuture } from './open-items-future';
import { toSiteDto } from '@/sdk/domain/entities/site-dto';
import { Result, err, ok } from '@/std';
import { WaldeUsageError } from '@/sdk/domain/errors';

/**
 * The dependency graph the hydration entry needs to reconstruct a future
 * from a command descriptor. A mediation host (e.g. a service worker)
 * constructs this graph directly from the SDK: an `AdminHttpClient` against
 * its stored API endpoint, with its own `TokenProvider`, and the
 * repositories the mediated operations require.
 */
export interface MediationGraph {
  chatSessionRepo: ChatSessionRepository;
  projectsRepo: ProjectRepository;
  briefRepo: BriefRepository;
  estimateRepo: EstimateRepository;
  formatsRepo: FormatRepository;
  contentRepo: ContentRepo;
  sitesRepo: SiteRepository;
  openItemsRepo: OpenItemsRepository;
}

/**
 * Thrown by the hydration entry when a descriptor carries a command op the
 * SDK does not know. Mirrors the ws-protocol unknown-operation posture: a
 * mediation host maps this to its own `unknown_operation` error code.
 */
export class UnknownCommandOperationError extends Error {
  constructor(public readonly op: string) {
    super(`Unknown command operation: ${op}`);
    this.name = 'UnknownCommandOperationError';
  }
}

/**
 * A future reconstructed from a command descriptor: parameterized and ready
 * to resolve, exactly what `dehydrate()` emitted on the other side of the
 * mediation boundary.
 */
export type HydratedFuture = { resolve(): Promise<Result<unknown, string>> };

interface RawCommandDescriptor {
  op: string;
  params: Record<string, unknown>;
}

function requireStringParam(descriptor: RawCommandDescriptor, name: string): string {
  const value = descriptor.params?.[name];
  if (typeof value !== 'string' || value === '') {
    throw new WaldeUsageError(`Malformed descriptor for ${descriptor.op}: missing ${name}`);
  }
  return value;
}

function requireOptionalStringParam(descriptor: RawCommandDescriptor, name: string): string | undefined {
  const value = descriptor.params?.[name];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string') {
    throw new WaldeUsageError(`Malformed descriptor for ${descriptor.op}: ${name} must be a string`);
  }
  return value;
}

/**
 * The `sites.get` hydrated future: resolves the entity, then encodes it
 * into the command's wire value (`SiteDto` — the url option as a plain
 * union) before the result is serialized across the boundary.
 */
function hydrateSiteGet(siteId: string, sitesRepo: SiteRepository): HydratedFuture {
  const future = new BrowserSiteFuture(sitesRepo, siteId).get();
  return {
    async resolve(): Promise<Result<unknown, string>> {
      const result = await future.resolve();
      if (result.isOk()) {
        return ok(toSiteDto(result.value));
      }
      return result;
    },
  };
}

/** The `open-items.list` hydrated future: its error crosses the boundary as its message, as every other one does. */
function hydrateOpenItemsList(openItemsRepo: OpenItemsRepository): HydratedFuture {
  const future = new OpenItemsListFuture({ openItemsRepo });
  return {
    async resolve(): Promise<Result<unknown, string>> {
      const result = await future.resolve();
      return result.isErr() ? err(result.error.message) : result;
    },
  };
}

/**
 * Reconstructs a ready-to-resolve future from a command descriptor, given a
 * dependency graph. The inverse of a mediable future's `dehydrate()`.
 */
export function hydrateCommand(descriptor: RawCommandDescriptor, graph: MediationGraph): HydratedFuture {
  switch (descriptor.op) {
    case 'chats.list':
      return new ChatsFuture({ parent: undefined as never, chatSessionRepo: graph.chatSessionRepo });
    case 'chats.get': {
      const chatId = requireStringParam(descriptor, 'chatId');
      return new ChatFuture({ parent: undefined as never, chatSessionRepo: graph.chatSessionRepo, chatId });
    }
    case 'projects.list':
      return new ProjectsListFuture({ parent: undefined as never, projectsRepo: graph.projectsRepo });
    case 'briefs.list': {
      const projectId = requireOptionalStringParam(descriptor, 'projectId');
      return new BriefsFuture({ parent: undefined as never, briefRepo: graph.briefRepo, projectId });
    }
    case 'briefs.get': {
      const briefId = requireStringParam(descriptor, 'briefId');
      return new BriefFuture({ parent: undefined as never, briefRepo: graph.briefRepo, briefId });
    }
    case 'estimates.list': {
      const projectId = requireOptionalStringParam(descriptor, 'projectId');
      return new EstimatesFuture({ parent: undefined as never, estimateRepo: graph.estimateRepo, projectId });
    }
    case 'estimates.get': {
      const estimateId = requireStringParam(descriptor, 'estimateId');
      return new EstimateFuture({ parent: undefined as never, estimateRepo: graph.estimateRepo, estimateId });
    }
    case 'formats.list': {
      const projectId = requireStringParam(descriptor, 'projectId');
      return new FormatsListFuture({ parent: undefined as never, formatsRepo: graph.formatsRepo, projectId });
    }
    case 'content.list': {
      const siteId = requireStringParam(descriptor, 'siteId');
      return new SiteContentsListFuture({ parent: undefined as never, contentRepo: graph.contentRepo, siteId });
    }
    case 'sites.get': {
      const siteId = requireStringParam(descriptor, 'siteId');
      return hydrateSiteGet(siteId, graph.sitesRepo);
    }
    case 'open-items.list':
      return hydrateOpenItemsList(graph.openItemsRepo);
    default:
      throw new UnknownCommandOperationError(descriptor.op);
  }
}
