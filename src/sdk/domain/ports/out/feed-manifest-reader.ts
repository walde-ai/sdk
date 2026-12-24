import type { Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { PublicFeedsManifest } from '@/sdk/domain/entities/feed-manifest';

/**
 * The public manifest as the site serves it now. `clockOffsetMs` is what to
 * add to the local clock to get the site's. `manifest` is `null` when the
 * site publishes no feeds this SDK can read.
 */
export interface FeedManifestReading {
  readonly manifest: PublicFeedsManifest | null;
  readonly clockOffsetMs: number;
}

/** Reads the public manifest anew at each call. An error says that the site did not answer, and a later read may succeed. */
export interface IFeedManifestReader {
  read(): Promise<Result<FeedManifestReading, WaldeError>>;
}
