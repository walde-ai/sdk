import type { CloudApiAuthSummary } from './cloud-api-auth-summary';

/** What a push of cloud code answers: the Lambdas the deploy created, updated or deleted, with the warnings the push collected. */
export interface CloudDeployResult {
  created: string[];
  updated: string[];
  deleted: string[];
  warnings: string[];
  /** The sorted names the push declared as required for which the site holds no value. */
  unconfiguredRequired: string[];
  /** Summary of every pushed API's normalized auth rule (`defaultPool === ''` when no pools exist). */
  authSummary: CloudApiAuthSummary;
}
