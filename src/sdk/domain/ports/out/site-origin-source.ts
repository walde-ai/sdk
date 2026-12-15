import { Result } from '@/std';
import { WaldeError } from '@/sdk/domain/errors/walde-error';

/**
 * Answers the served origin of a site: the scheme and host its public
 * `/_walde/` documents, assets, and renditions are addressed from, without
 * a trailing slash. A site that is not served yet answers the error.
 */
export interface SiteOriginSource {
  origin(): Promise<Result<string, WaldeError>>;
}
