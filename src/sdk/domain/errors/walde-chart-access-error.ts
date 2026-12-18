import { WaldeUserError } from './walde-user-error';

/**
 * A chart operation no grant of the running handler covers, answered before
 * any request reaches a table. The details are `handler`, `chart`,
 * `chartClass`, `capability` and `grantedCapabilities`.
 *
 * @example
 * ```typescript
 * throw new WaldeChartAccessError(
 *   'The Cloud API handler OpenCompany does not grant manage on the chart "italian-gaap". Add ItalianGaap.grant().manage() to its readonly permissions.',
 *   { handler: 'OpenCompany', chart: 'italian-gaap', chartClass: 'ItalianGaap', capability: 'manage', grantedCapabilities: ['read'] },
 * );
 * ```
 */
export class WaldeChartAccessError extends WaldeUserError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(message, details);
  }
}
