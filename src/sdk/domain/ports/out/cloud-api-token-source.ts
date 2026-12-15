import type { Option } from '@/std';

/**
 * Resolves the bearer ID token (if any) to attach to a frontend
 * `walde.cloud().api().<name>()` call based on the public manifest's `apis`
 * mapping and the active browser sessions.
 */
export interface ICloudApiTokenSource {
  getToken(apiName: string): Promise<Option<string>>;
}
