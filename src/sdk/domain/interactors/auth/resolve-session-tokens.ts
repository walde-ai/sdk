import type { Option, Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type {
  IUserPoolSessionRegistry,
  ResolvedSessionTokens,
} from '@/sdk/domain/ports/out/user-pool-session';

export interface ResolveSessionTokensInput {
  readonly poolSelector: string | undefined;
  /** How long ago the ID token may have been issued before it is refreshed. */
  readonly maxAgeMs: number;
}

/**
 * Package-internal interactor through which Part 4's `walde.cloud().api()`
 * obtains fresh `{ idToken, accessToken }` for a pool, enforcing the same
 * 5-minute refresh rule as `session().resolve()`, and the age its caller
 * accepts. Not exported publicly.
 */
export class ResolveSessionTokens {
  constructor(private readonly sessionRegistry: IUserPoolSessionRegistry) {}

  async execute(
    input: ResolveSessionTokensInput,
  ): Promise<Result<Option<ResolvedSessionTokens>, WaldeError>> {
    const session = this.sessionRegistry.sessionFor(input.poolSelector);
    return await session.resolveTokens({ maxAgeMs: input.maxAgeMs });
  }
}
