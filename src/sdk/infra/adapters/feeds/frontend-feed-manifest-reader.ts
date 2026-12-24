import { type Result, err, ok } from '@/std';
import { WaldeNetworkError, type WaldeError } from '@/sdk/domain/errors';
import { FEEDS_MANIFEST_PATH, parsePublicFeedsManifest } from '@/sdk/domain/entities/feed-manifest';
import type { IClock } from '@/sdk/domain/ports/out/clock';
import type { FeedManifestReading, IFeedManifestReader } from '@/sdk/domain/ports/out/feed-manifest-reader';
import type { FetchImplementation } from '../http-request-handler';

/** How long the site may take to answer. */
const ANSWER_TIMEOUT_MS = 15_000;
/** What the site's storage answers for a file that does not exist. */
const MISSING_FILE_STATUSES: readonly number[] = [403, 404];

export interface FrontendFeedManifestReaderDependencies {
  readonly siteOrigin: string;
  readonly fetch: FetchImplementation;
  readonly clock: IClock;
}

/**
 * Reads `/_walde/manifests/feeds.json` from the site, never from the
 * browser's own cache: the answer's `Date` and `Age` also tell the site's
 * clock, which a cached answer would tell wrong.
 */
export class FrontendFeedManifestReader implements IFeedManifestReader {
  constructor(private readonly dependencies: FrontendFeedManifestReaderDependencies) {}

  async read(): Promise<Result<FeedManifestReading, WaldeError>> {
    const { siteOrigin, clock } = this.dependencies;
    const url = `${siteOrigin}${FEEDS_MANIFEST_PATH}`;
    const abort = new AbortController();
    const cancelTimeout = clock.schedule(() => abort.abort(), ANSWER_TIMEOUT_MS);
    try {
      const response = await this.dependencies.fetch(url, { cache: 'no-store', signal: abort.signal });
      const clockOffsetMs = this.clockOffsetOf(response.headers);
      if (MISSING_FILE_STATUSES.includes(response.status)) {
        return ok({ manifest: null, clockOffsetMs });
      }
      if (!response.ok) {
        return err(new WaldeNetworkError(`The site answered HTTP ${response.status} for its feeds.`, new Error(`HTTP ${response.status}`), { url, statusCode: response.status }));
      }
      return ok({ manifest: parsePublicFeedsManifest(this.parse(await response.text())), clockOffsetMs });
    } catch (error) {
      return err(new WaldeNetworkError('The site did not answer for its feeds.', error instanceof Error ? error : new Error(String(error)), { url }));
    } finally {
      cancelTimeout();
    }
  }

  /** A page that is served in place of the file is no manifest. */
  private parse(text: string): unknown {
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }

  /**
   * The site's clock less this one's. `Date` is when the answer was made and
   * `Age` how long a cache has kept it since. A page on another origin may
   * not read the headers, and then trusts its own clock.
   */
  private clockOffsetOf(headers: Headers): number {
    const madeAt = Date.parse(headers.get('date') ?? '');
    if (Number.isNaN(madeAt)) {
      return 0;
    }
    const ageSeconds = Number(headers.get('age') ?? '0');
    return madeAt + (Number.isFinite(ageSeconds) ? ageSeconds * 1000 : 0) - this.dependencies.clock.nowMs();
  }
}
