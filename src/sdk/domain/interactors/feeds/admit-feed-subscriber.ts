import type { ApiCallerState } from '@/sdk/domain/entities/api-caller-slot';
import type { CloudApiAuthRule } from '@/sdk/domain/entities/cloud-api-auth-rule';
import {
  FEED_RENEWAL_WINDOW_SECONDS,
  feedChannelPath,
  feedGenerationAt,
  feedGenerationEndMs,
  parseFeedChannelPath,
  type FeedParams,
} from '@/sdk/domain/entities/feed-address';
import type { FeedDefinition } from '@/sdk/domain/entities/feed-definition';
import type { FeedGateOperation, FeedRefusalReason } from '@/sdk/domain/entities/feed-gate';
import { decodeFeedToken } from '@/sdk/domain/entities/feed-token';
import type { UserPoolDefinition } from '@/sdk/domain/entities/user-pool-definition';
import type { AuthenticateApiCaller } from '@/sdk/domain/interactors/auth/authenticate-api-caller';
import { authorizeApiCaller } from '@/sdk/domain/interactors/auth/authorize-api-caller';

/** One feed as the gate knows it: its definition, and its rule read against the project's pools. */
export interface GatedFeed {
  readonly definition: FeedDefinition;
  readonly rule: CloudApiAuthRule;
}

export interface AdmitFeedSubscriberDependencies {
  readonly feeds: ReadonlyMap<string, GatedFeed>;
  readonly poolsByName: ReadonlyMap<string, UserPoolDefinition>;
  readonly authenticator: AuthenticateApiCaller;
  readonly nowMs: () => number;
  readonly authorizeTimeoutMs: number;
}

/** A caller at the gate. `feed` and `path` are the namespace and the path of a subscription, empty for a connection. */
export interface FeedAdmissionRequest {
  readonly operation: FeedGateOperation;
  readonly feed: string;
  readonly path: string;
  readonly token: string;
}

/**
 * What the gate decided. `callerId` is the verified user, or the empty
 * string. A failure of the gate or of `authorize` admits nobody either; it
 * is told apart because it is a defect to look at, not a decision.
 */
export type FeedAdmission =
  | { readonly kind: 'admitted'; readonly callerId: string }
  | { readonly kind: 'refused'; readonly callerId: string; readonly reason: FeedRefusalReason; readonly detail: string }
  | { readonly kind: 'failed'; readonly callerId: string; readonly error: Error };

const ANONYMOUS = '';

function refused(reason: FeedRefusalReason, detail: string, callerId: string = ANONYMOUS): FeedAdmission {
  return { kind: 'refused', callerId, reason, detail };
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

/** The `user` that `authorize` receives: the user, an `Option` of it, or nothing under a public rule. */
function subscriberUser(state: ApiCallerState): unknown {
  return state.kind === 'public' ? undefined : state.user;
}

/**
 * `AdmitFeedSubscriber` decides whether a browser may connect, and whether
 * it may listen to one stream of one feed. The gate of a deployed site and
 * `walde dev` both run it. It never throws, and only `admitted` admits.
 */
export class AdmitFeedSubscriber {
  constructor(private readonly dependencies: AdmitFeedSubscriberDependencies) {}

  async execute(request: FeedAdmissionRequest): Promise<FeedAdmission> {
    try {
      if (request.operation === 'connect') {
        return await this.admitConnection(request);
      }
      if (request.operation === 'subscribe') {
        return await this.admitSubscription(request);
      }
      return refused('operation-refused', 'a browser may connect and subscribe, and nothing else');
    } catch (error) {
      return { kind: 'failed', callerId: ANONYMOUS, error: toError(error) };
    }
  }

  /**
   * A connection carries no message by itself, so it needs a user of any of
   * the site's pools, or a feed that admits a caller without one.
   */
  private async admitConnection(request: FeedAdmissionRequest): Promise<FeedAdmission> {
    const token = decodeFeedToken(request.token);
    if (token === null) {
      return refused('token-malformed', 'the token cannot be read');
    }
    if (token.idToken === '') {
      const open = [...this.dependencies.feeds.values()].some(({ rule }): boolean => rule.mode === 'public' || rule.mode === 'optional');
      return open ? { kind: 'admitted', callerId: ANONYMOUS } : refused('unauthenticated', 'every feed of the site requires a signed-in user');
    }
    const anyPool: CloudApiAuthRule = {
      mode: 'required',
      branches: [...this.dependencies.poolsByName.keys()].map((pool) => ({ pool, rule: 'signed-in' as const, values: [] })),
    };
    const caller = await this.authenticate(anyPool, token.idToken, 'the connection');
    return caller.outcome === 'authenticated'
      ? { kind: 'admitted', callerId: caller.user.id }
      : refused('unauthenticated', caller.authOutcome);
  }

  private async admitSubscription(request: FeedAdmissionRequest): Promise<FeedAdmission> {
    const token = decodeFeedToken(request.token);
    if (token === null) {
      return refused('token-malformed', 'the token cannot be read');
    }
    const feed = this.dependencies.feeds.get(request.feed);
    if (feed === undefined) {
      return refused('unknown-feed', 'the site declares no such feed');
    }
    const address = parseFeedChannelPath(request.path);
    if (address === null) {
      return refused('path-mismatch', 'the path is not one of a stream');
    }
    if (!this.isOpen(address.generation)) {
      return refused('generation-closed', 'the path names a generation that is over or has not opened');
    }

    const { definition, rule } = feed;
    const caller = await this.authenticate(rule, token.idToken, definition.feedClass.name);
    if (caller.outcome === 'unauthenticated') {
      return refused('unauthenticated', caller.authOutcome);
    }
    const callerId = caller.outcome === 'authenticated' ? caller.user.id : ANONYMOUS;
    if (caller.outcome === 'authenticated' && rule.mode === 'required') {
      const authorized = authorizeApiCaller({ rule, user: caller.user });
      if (!authorized.allowed) {
        return refused('forbidden', authorized.reason, callerId);
      }
    }

    const params = definition.readParams(token.params);
    if (params.isErr()) {
      return refused('params-invalid', 'the feed\'s params schema refuses them', callerId);
    }
    const expected = feedChannelPath({ feed: definition.name, generation: address.generation, params: params.unwrap() });
    if (request.path !== expected) {
      return refused('path-mismatch', 'the path is not the one of these parameters', callerId);
    }
    if (definition.check !== 'method') {
      return { kind: 'admitted', callerId };
    }
    return await this.askFeed(definition, subscriberUser(caller.callerState), params.unwrap(), callerId);
  }

  /** The current generation, and the next one during the last seconds of the current. */
  private isOpen(generation: number): boolean {
    const now = this.dependencies.nowMs();
    const current = feedGenerationAt(now);
    if (generation === current) {
      return true;
    }
    return generation === current + 1 && feedGenerationEndMs(current) - now <= FEED_RENEWAL_WINDOW_SECONDS * 1000;
  }

  private authenticate(rule: CloudApiAuthRule, idToken: string, apiClassName: string): ReturnType<AuthenticateApiCaller['execute']> {
    return this.dependencies.authenticator.execute({
      rule,
      authorizationHeader: idToken === '' ? undefined : `Bearer ${idToken}`,
      poolsByName: this.dependencies.poolsByName,
      apiClassName,
    });
  }

  private async askFeed(definition: FeedDefinition, user: unknown, params: FeedParams, callerId: string): Promise<FeedAdmission> {
    const { authorizeTimeoutMs } = this.dependencies;
    // A feed without parameters declares them as `undefined`, which is what its schema answers.
    const subscriber = { user, params: definition.parameters ? params : undefined };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`authorize did not answer within ${authorizeTimeoutMs} ms`)), authorizeTimeoutMs);
    });
    try {
      const answer: unknown = await Promise.race([
        (async (): Promise<unknown> => await definition.feed.authorize(subscriber as never))(),
        timeout,
      ]);
      return answer === true
        ? { kind: 'admitted', callerId }
        : refused('authorize-refused', `authorize returned ${answer === false ? 'false' : 'something other than true or false'}`, callerId);
    } catch (error) {
      return { kind: 'failed', callerId, error: toError(error) };
    } finally {
      clearTimeout(timer);
    }
  }
}
