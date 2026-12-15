import type { UserPoolCapability } from '../entities/user-pool-grant';
import { WaldeUserError } from './walde-user-error';

export interface WaldeUserPoolAccessErrorDetails {
  readonly handler: string;
  readonly pool: string;
  readonly poolClass: string;
  readonly operation: string;
  readonly missing: readonly UserPoolCapability[];
  readonly grantedCapabilities: readonly UserPoolCapability[];
}

/**
 * A user-pool operation no grant of the running handler covers. Returned
 * before any request leaves the process, in both AWS Lambda and `walde dev`.
 */
export class WaldeUserPoolAccessError extends WaldeUserError {
  public readonly handler: string;
  public readonly pool: string;
  public readonly poolClass: string;
  public readonly operation: string;
  public readonly missing: readonly UserPoolCapability[];
  public readonly grantedCapabilities: readonly UserPoolCapability[];

  constructor(message: string, details: WaldeUserPoolAccessErrorDetails) {
    super(message, {
      handler: details.handler,
      pool: details.pool,
      poolClass: details.poolClass,
      operation: details.operation,
      missing: [...details.missing],
      grantedCapabilities: [...details.grantedCapabilities],
    });
    this.handler = details.handler;
    this.pool = details.pool;
    this.poolClass = details.poolClass;
    this.operation = details.operation;
    this.missing = Object.freeze([...details.missing]);
    this.grantedCapabilities = Object.freeze([...details.grantedCapabilities]);
  }
}
