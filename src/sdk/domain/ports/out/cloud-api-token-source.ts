import type { Option, Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';

/**
 * Resolves the bearer ID token (if any) to attach to a frontend
 * `walde.cloud().api().<name>()` call based on the public manifest's `apis`
 * mapping and the active browser sessions.
 *
 * `none` means that the call needs no token or that nobody is signed in: it is
 * sent as it is. An error means that the source cannot tell, or cannot renew
 * the token of a signed-in person: the call must not be sent.
 */
export interface ICloudApiTokenSource {
  getToken(apiName: string): Promise<Result<Option<string>, WaldeError>>;
}
