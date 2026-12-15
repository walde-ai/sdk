import { Result } from '@/std';
import { WaldeError } from '@/sdk/domain/errors/walde-error';

/**
 * A site's public asset manifest as read: the served origin it was read from,
 * and either the document as parsed from `/_walde/manifests/assets.json` or
 * the fact that the site has no manifest object. Absence is stated, never
 * inferred from the document, so a document that parses to `null` stays a
 * document and is judged as one.
 */
export type AssetManifestRead =
  | { readonly kind: 'document'; readonly origin: string; readonly document: unknown }
  | { readonly kind: 'absent'; readonly origin: string };

/**
 * Reads a site's public asset manifest. A site with no manifest object — S3
 * behind CloudFront with Origin Access Control answers 403 for a missing key
 * — reads as absent rather than as an error.
 */
export interface AssetManifestReader {
  read(): Promise<Result<AssetManifestRead, WaldeError>>;
}
