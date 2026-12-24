import { type Option, type Result, err, none, ok, some } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { ResolveSessionTokens } from '@/sdk/domain/interactors/auth/resolve-session-tokens';
import type { ICloudApiTokenSource } from '@/sdk/domain/ports/out/cloud-api-token-source';
import { type IUserPoolManifestReader, publishesNoManifest } from '@/sdk/domain/ports/out/user-pool-manifest-reader';
import { ANY_TOKEN_AGE_MS } from '@/sdk/domain/ports/out/user-pool-session';
import { firstPoolSession } from './first-pool-session';

interface PublicManifestApiEntry {
  readonly mode?: unknown;
  readonly pools?: unknown;
}

/**
 * Token source for `walde.cloud().api()`, in the browser and in Node. Reads
 * the memoized public manifest's `apis` entry for the target API, walks its
 * accepted pools in declaration order, and returns the fresh ID token of the
 * first pool with an active session (refreshing within 5 minutes of expiry via
 * `ResolveSessionTokens`). It reads the sessions of the same session registry
 * the instance's `auth()` futures write, so a sign-in through `auth()` is seen
 * by every later `cloud().api()` call of that `MakeWalde()` instance.
 *
 * It answers an error, and never `none`, when the manifest cannot be read or
 * when no accepted pool gives a token and the refresh of one failed: a call
 * sent without its token answers 401, and a signed-in person looks signed out.
 *
 * `mayHoldSession`, when given, is asked first: answering `false` (an
 * in-memory store nothing has signed in to) skips the walk over the pools.
 */
export class SessionCloudApiTokenSource implements ICloudApiTokenSource {
  constructor(
    private readonly manifestReader: IUserPoolManifestReader,
    private readonly resolveSessionTokens: ResolveSessionTokens,
    private readonly mayHoldSession: () => boolean = (): boolean => true,
  ) {}

  async getToken(apiName: string): Promise<Result<Option<string>, WaldeError>> {
    if (!this.mayHoldSession()) {
      return ok(none());
    }
    const manifestResult = await this.manifestReader.read();
    if (manifestResult.isErr()) {
      // No session can be used on a site without a manifest, so its APIs are called without a token.
      return publishesNoManifest(manifestResult.error) ? ok(none()) : err(manifestResult.error);
    }
    const manifest = manifestResult.value;
    if (manifest.pools.length === 0) {
      return ok(none());
    }

    const rawEntry = manifest.apis[apiName];
    if (rawEntry === null || rawEntry === undefined || typeof rawEntry !== 'object') {
      return ok(none());
    }
    const entry = rawEntry as PublicManifestApiEntry;
    if (entry.mode === 'public') {
      return ok(none());
    }
    if (!Array.isArray(entry.pools) || entry.pools.length === 0) {
      return ok(none());
    }

    const pools = entry.pools.filter((pool): pool is string => typeof pool === 'string' && pool.length > 0);
    const tokens = await firstPoolSession({ resolveSessionTokens: this.resolveSessionTokens, pools, maxAgeMs: ANY_TOKEN_AGE_MS });
    if (tokens.isErr()) {
      return err(tokens.error);
    }
    return ok(tokens.value.isSome() ? some(tokens.value.value.idToken) : none());
  }
}
