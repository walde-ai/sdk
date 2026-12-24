import { type Result, err, ok } from '@/std';
import type { IdTokenUserMapper } from '@/sdk/domain/entities/auth/walde-user';
import { type WaldeError, toWaldeError } from '@/sdk/domain/errors';
import type { ResolveSessionTokens } from '@/sdk/domain/interactors/auth/resolve-session-tokens';
import type { FeedCaller, FeedCallerRequest, IFeedTokenSource } from '@/sdk/domain/ports/out/feed-token-source';
import type { IUserPoolSessionRegistry } from '@/sdk/domain/ports/out/user-pool-session';
import { firstPoolSession } from '../auth/first-pool-session';

const WITHOUT_SESSION: FeedCaller = Object.freeze({ userId: '', idToken: '' });

export interface SessionFeedTokenSourceDependencies {
  readonly resolveSessionTokens: ResolveSessionTokens;
  readonly sessionRegistry: IUserPoolSessionRegistry;
  readonly userMapper: IdTokenUserMapper;
  /** Asked first: `false` says that no session can exist, and saves the reads. */
  readonly mayHoldSession: () => boolean;
}

/** Finds who listens to a feed in the sessions the page's `auth()` writes, as `cloud().api()` finds its caller. */
export class SessionFeedTokenSource implements IFeedTokenSource {
  constructor(private readonly dependencies: SessionFeedTokenSourceDependencies) {}

  async callerFor(request: FeedCallerRequest): Promise<Result<FeedCaller, WaldeError>> {
    const { resolveSessionTokens, userMapper, mayHoldSession } = this.dependencies;
    if (!mayHoldSession()) {
      return ok(WITHOUT_SESSION);
    }
    const tokens = await firstPoolSession({ resolveSessionTokens, ...request });
    if (tokens.isErr()) {
      return err(tokens.error);
    }
    if (tokens.value.isNone()) {
      return ok(WITHOUT_SESSION);
    }
    const { idToken } = tokens.value.value;
    try {
      return ok({ userId: String(userMapper.decodeClaims(idToken)['sub']), idToken });
    } catch (error) {
      return err(toWaldeError(error));
    }
  }

  onChange(pool: string, listener: () => void): () => void {
    return this.dependencies.sessionRegistry.sessionFor(pool).onChange(() => listener());
  }
}
