import { WaldeError } from './walde-error';

/**
 * How a deployment of a project stage ended without going live:
 * - `refused`: the platform refused to start it; the message is the platform's;
 * - `failed`: the deployment ran and failed;
 * - `unknown`: its status could not be read three times in a row.
 */
export type WaldeDeployOutcome = 'refused' | 'failed' | 'unknown';

export interface WaldeDeployErrorDetails {
  readonly outcome: WaldeDeployOutcome;
  /** The deployment's id; empty for a refusal, which starts none. */
  readonly deploymentId: string;
  /** The failure reason of a failed deployment. */
  readonly reason?: string;
}

/** A deployment of a project stage that did not go live. */
export class WaldeDeployError extends WaldeError {
  public readonly outcome: WaldeDeployOutcome;
  public readonly deploymentId: string;
  public readonly reason: string | undefined;

  constructor(message: string, details: WaldeDeployErrorDetails) {
    super(message, { ...details });
    this.name = 'WaldeDeployError';
    this.outcome = details.outcome;
    this.deploymentId = details.deploymentId;
    this.reason = details.reason;
  }
}
