const TRAILING_SLASHES = /\/+$/;

/**
 * A site's served origin as every public address is built from it: the scheme
 * and host with the trailing slashes removed, so that `<origin>/_walde/…` is
 * always a single-slash path whatever form the site record or the configured
 * URL carries.
 */
export function toSiteOrigin(url: string): string {
  return url.replace(TRAILING_SLASHES, '');
}
