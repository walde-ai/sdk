import { IdTokenUserMapper } from '@/sdk/domain/entities/auth/walde-user';
import { readAuthRule } from '@/sdk/domain/entities/cloud-api-auth-rule';
import type { WaldeFeedClass } from '@/sdk/domain/entities/feed';
import { FeedDefinitionReader, feedFilePath } from '@/sdk/domain/entities/feed-definition-reader';
import { FEED_AUTHORIZE_TIMEOUT_MS, FEED_GATE_TASK_NAME, type FeedGateOperation } from '@/sdk/domain/entities/feed-gate';
import type { ITaskLogger } from '@/sdk/domain/entities/task-context';
import type { WaldeUserPoolClass } from '@/sdk/domain/entities/user-pool';
import type { UserPoolDefinition } from '@/sdk/domain/entities/user-pool-definition';
import { UserPoolDefinitionReader } from '@/sdk/domain/entities/user-pool-definition-reader';
import { AuthenticateApiCaller } from '@/sdk/domain/interactors/auth/authenticate-api-caller';
import {
  AdmitFeedSubscriber,
  type FeedAdmission,
  type FeedAdmissionRequest,
  type GatedFeed,
} from '@/sdk/domain/interactors/feeds/admit-feed-subscriber';
import { NodeJwtVerifier } from '@/sdk/infra/adapters/auth/node-jwt-verifier';
import { JsonTaskLogger, taskLogSiteFromEnvironment } from '@/sdk/infra/runtime/json-task-logger';
import { getDefaultWaldeAuthSources, type WaldeAuthSources } from '@/sdk/make-walde-cloud';

export interface FeedGateSources {
  /** Every feed class of the project. */
  readonly feeds: readonly WaldeFeedClass[];
  /** Every user pool class of the project, the presets' included. */
  readonly userPools: readonly WaldeUserPoolClass[];
}

/**
 * Builds the decision of a project's gate: one instance per feed, each
 * feed's rule read against the project's pools, and tokens verified through
 * the sources the task runtime uses. It throws `WaldeConfigurationError` for
 * a feed the push would have refused.
 */
export function makeFeedAdmission(sources: FeedGateSources, auth: WaldeAuthSources): AdmitFeedSubscriber {
  const pools = sources.userPools.map((poolClass): UserPoolDefinition => new UserPoolDefinitionReader().fromClass(poolClass));
  const reader = new FeedDefinitionReader();
  const feeds = new Map<string, GatedFeed>();
  for (const feedClass of sources.feeds) {
    const definition = reader.fromClass(feedClass);
    const file = feedFilePath(definition.name);
    const rule = readAuthRule({ owner: definition.feed, pools, source: { label: `${file}: feed "${definition.name}"`, filePath: file } });
    feeds.set(definition.name, { definition, rule });
  }
  return new AdmitFeedSubscriber({
    feeds,
    poolsByName: new Map(pools.map((pool) => [pool.name, pool])),
    authenticator: new AuthenticateApiCaller(
      auth.configSource,
      auth.keySource,
      new NodeJwtVerifier(),
      new IdTokenUserMapper(),
      () => Math.floor(Date.now() / 1000),
    ),
    nowMs: () => Date.now(),
    authorizeTimeoutMs: FEED_AUTHORIZE_TIMEOUT_MS,
  });
}

/** What AppSync answers to: whether the caller may go on, and that the answer is not to be reused. */
export interface FeedGateAnswer {
  readonly isAuthorized: boolean;
  readonly ttlOverride: 0;
}

export interface FeedGateHandlerDependencies {
  readonly admission: () => AdmitFeedSubscriber;
  readonly logger: (requestId: string) => ITaskLogger;
}

const OPERATIONS: Readonly<Record<string, FeedGateOperation>> = Object.freeze({
  EVENT_CONNECT: 'connect',
  EVENT_SUBSCRIBE: 'subscribe',
});

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** The event of an AppSync Event API's Lambda authorizer, read without trusting any of it. */
function readAuthorizerEvent(event: unknown): { readonly request: FeedAdmissionRequest; readonly requestId: string } {
  const { authorizationToken, requestContext } = (typeof event === 'object' && event !== null ? event : {}) as Record<string, unknown>;
  const context = (typeof requestContext === 'object' && requestContext !== null ? requestContext : {}) as Record<string, unknown>;
  const operation = text(context.operation);
  return {
    requestId: text(context.requestId),
    request: {
      operation: Object.prototype.hasOwnProperty.call(OPERATIONS, operation) ? OPERATIONS[operation] : 'other',
      feed: text(context.channelNamespaceName),
      path: text(context.channel),
      token: text(authorizationToken),
    },
  };
}

/**
 * The Lambda that AppSync asks before it accepts a connection or a
 * subscription, and waits for. It answers `isAuthorized: false` for a
 * refusal and for every failure, its own included, and logs which it was
 * without the token, the parameters or a message.
 */
export class FeedGateHandler {
  constructor(private readonly dependencies: FeedGateHandlerDependencies) {}

  async handle(event: unknown): Promise<FeedGateAnswer> {
    const { request, requestId } = readAuthorizerEvent(event);
    const logger = this.dependencies.logger(requestId);
    const admission = await this.admit(request);
    const fields = { feed: request.feed, operation: request.operation, callerId: admission.callerId };
    if (admission.kind === 'admitted') {
      logger.debug('feed.gate.admitted', fields);
      return { isAuthorized: true, ttlOverride: 0 };
    }
    if (admission.kind === 'refused') {
      logger.info('feed.gate.refused', { ...fields, reason: admission.reason });
    } else {
      logger.error('feed.gate.failed', { ...fields, error: admission.error.message, errorName: admission.error.name });
    }
    return { isAuthorized: false, ttlOverride: 0 };
  }

  private async admit(request: FeedAdmissionRequest): Promise<FeedAdmission> {
    try {
      return await this.dependencies.admission().execute(request);
    } catch (error) {
      return { kind: 'failed', callerId: '', error: error instanceof Error ? error : new Error(String(error)) };
    }
  }
}

/**
 * The entry of the gate's bundle, which the push generates. The decision is
 * built once per cold start, at the first call, so a feed the runtime cannot
 * read refuses and is logged instead of failing the Lambda's start.
 */
export function createFeedGateHandler(sources: FeedGateSources): FeedGateHandler {
  const site = taskLogSiteFromEnvironment();
  let admission: AdmitFeedSubscriber | null = null;
  return new FeedGateHandler({
    admission: () => {
      admission ??= makeFeedAdmission(sources, getDefaultWaldeAuthSources());
      return admission;
    },
    logger: (requestId) => new JsonTaskLogger(
      { execution: { id: requestId, taskName: FEED_GATE_TASK_NAME, taskKind: 'task' }, triggerKind: 'feed' },
      undefined,
      site,
    ),
  });
}
