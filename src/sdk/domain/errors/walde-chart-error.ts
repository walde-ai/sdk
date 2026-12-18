import { WaldeUserError } from './walde-user-error';

/**
 * Why a chart operation was refused. The first six come from the data plane
 * of a handler and from the admin operations alike; `not-found` (no chart of
 * that name on the site) and `invalid-request` (a malformed request body)
 * come only from the admin API.
 */
export type WaldeChartErrorReason =
  | 'invalid-account'
  | 'account-conflict'
  | 'account-not-found'
  | 'properties-too-large'
  | 'properties-schema-mismatch'
  | 'contention'
  | 'not-found'
  | 'invalid-request';

/** Every reason, in the order the docs list them. */
export const WALDE_CHART_ERROR_REASONS: readonly WaldeChartErrorReason[] = Object.freeze([
  'invalid-account',
  'account-conflict',
  'account-not-found',
  'properties-too-large',
  'properties-schema-mismatch',
  'contention',
  'not-found',
  'invalid-request',
]);

/**
 * A chart operation refused for a reason of the chart's own rules: a field
 * that breaks a rule, a `create` that meets an account with other values
 * (`details.fields` names them), a missing account, properties too large or
 * refused by the chart's schema (`details.issues`, at most ten), or a
 * `patch` that lost to concurrent writes through the retry budget.
 *
 * @example
 * ```typescript
 * throw new WaldeChartError('account-not-found', 'No account "6100" in book "acme-srl" of chart "italian-gaap".', { chart: 'italian-gaap', book: 'acme-srl', code: '6100' });
 * ```
 */
export class WaldeChartError extends WaldeUserError {
  public readonly reason: WaldeChartErrorReason;

  constructor(reason: WaldeChartErrorReason, message: string, details?: Record<string, unknown>) {
    super(message, { ...(details ?? {}), reason });
    this.reason = reason;
  }
}
