import type { Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';

/**
 * Resolves what follows `/_walde/api/` in the URL of the API a frontend call
 * names: the path the API declares, or its name.
 *
 * An error means that the source cannot tell, because the site does not
 * answer: the call must not be sent.
 */
export interface ICloudApiPathSource {
  /** `apiName` is the kebab-case name of the API. */
  pathOf(apiName: string): Promise<Result<string, WaldeError>>;
}
