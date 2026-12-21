import { type Option, none, some } from '@/std';
import type { ResolveSessionTokens } from '@/sdk/domain/interactors/auth/resolve-session-tokens';
import type { ICloudApiTokenSource } from '@/sdk/domain/ports/out/cloud-api-token-source';
import type { IUserPoolManifestReader } from '@/sdk/domain/ports/out/user-pool-manifest-reader';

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
 * `mayHoldSession`, when given, is asked first: answering `false` (an
 * in-memory store nothing has signed in to) skips the manifest read, so an
 * anonymous call costs no extra request.
 */
export class SessionCloudApiTokenSource implements ICloudApiTokenSource {
  constructor(
    private readonly manifestReader: IUserPoolManifestReader,
    private readonly resolveSessionTokens: ResolveSessionTokens,
    private readonly mayHoldSession: () => boolean = (): boolean => true,
  ) {}

  async getToken(apiName: string): Promise<Option<string>> {
    if (!this.mayHoldSession()) {
      return none();
    }
    const manifestResult = await this.manifestReader.read();
    if (manifestResult.isErr()) {
      return none();
    }
    const manifest = manifestResult.value;
    if (manifest.pools.length === 0) {
      return none();
    }

    const rawEntry = manifest.apis[apiName];
    if (rawEntry === null || rawEntry === undefined || typeof rawEntry !== 'object') {
      return none();
    }
    const entry = rawEntry as PublicManifestApiEntry;
    if (entry.mode === 'public') {
      return none();
    }
    if (!Array.isArray(entry.pools) || entry.pools.length === 0) {
      return none();
    }

    for (const poolName of entry.pools) {
      if (typeof poolName !== 'string' || poolName.length === 0) {
        continue;
      }
      const tokensResult = await this.resolveSessionTokens.execute({
        poolSelector: poolName,
      });
      if (tokensResult.isOk() && tokensResult.value.isSome()) {
        return some(tokensResult.value.value.idToken);
      }
    }

    return none();
  }
}
