import { type Option, type Result, err, none, ok, some } from '@/std';
import { WaldeConfigurationError, type WaldeError } from '@/sdk/domain/errors';
import type { ResolveSessionTokens } from '@/sdk/domain/interactors/auth/resolve-session-tokens';
import type { ICloudApiTokenSource } from '@/sdk/domain/ports/out/cloud-api-token-source';
import {
  type IUserPoolManifestReader,
  NOT_A_MANIFEST_REASON,
} from '@/sdk/domain/ports/out/user-pool-manifest-reader';

interface PublicManifestApiEntry {
  readonly mode?: unknown;
  readonly pools?: unknown;
}

/**
 * Whether the site answered and publishes no pools this SDK can read: no
 * manifest, one it refuses, or a page in its place. No session can be used on
 * such a site, so its APIs are called without a token. Every other failure
 * leaves open whether the call needs one.
 */
function publishesNoPools(error: WaldeError): boolean {
  return error instanceof WaldeConfigurationError || error.details?.['reason'] === NOT_A_MANIFEST_REASON;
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
 * in-memory store nothing has signed in to) skips the manifest read, so an
 * anonymous call costs no extra request.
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
      return publishesNoPools(manifestResult.error) ? ok(none()) : err(manifestResult.error);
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

    let unreadSession: WaldeError | null = null;
    for (const poolName of entry.pools) {
      if (typeof poolName !== 'string' || poolName.length === 0) {
        continue;
      }
      const tokensResult = await this.resolveSessionTokens.execute({
        poolSelector: poolName,
      });
      if (tokensResult.isErr()) {
        // Another accepted pool may still have a session, so the walk goes on.
        if (unreadSession === null && !publishesNoPools(tokensResult.error)) {
          unreadSession = tokensResult.error;
        }
        continue;
      }
      if (tokensResult.value.isSome()) {
        return ok(some(tokensResult.value.value.idToken));
      }
    }

    return unreadSession === null ? ok(none()) : err(unreadSession);
  }
}
