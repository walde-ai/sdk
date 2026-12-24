import { type Option, type Result, err, none, ok } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { ResolveSessionTokens } from '@/sdk/domain/interactors/auth/resolve-session-tokens';
import { publishesNoManifest } from '@/sdk/domain/ports/out/user-pool-manifest-reader';
import type { ResolvedSessionTokens } from '@/sdk/domain/ports/out/user-pool-session';

/**
 * The tokens of the first pool, in the given order, that has a session.
 * A pool whose session cannot be read does not end the walk, because another
 * may have one; the error is the answer when none has.
 */
export async function firstPoolSession(input: {
  readonly resolveSessionTokens: ResolveSessionTokens;
  readonly pools: readonly string[];
  readonly maxAgeMs: number;
}): Promise<Result<Option<ResolvedSessionTokens>, WaldeError>> {
  let unreadSession: WaldeError | null = null;
  for (const poolSelector of input.pools) {
    const tokens = await input.resolveSessionTokens.execute({ poolSelector, maxAgeMs: input.maxAgeMs });
    if (tokens.isErr()) {
      if (unreadSession === null && !publishesNoManifest(tokens.error)) {
        unreadSession = tokens.error;
      }
      continue;
    }
    if (tokens.value.isSome()) {
      return tokens;
    }
  }
  return unreadSession === null ? ok(none()) : err(unreadSession);
}
