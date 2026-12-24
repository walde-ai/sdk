import type { AccessSet } from './access-set';

/** The two kinds of runtime whose Lambda several tasks share. */
export type SharedRuntimeKind = 'grouped' | 'pooled';

/** What names a shared Lambda: its runtime and the access set it holds. */
export interface SharedLambdaIdentity {
  readonly kind: SharedRuntimeKind;
  /** The runtime's name. */
  readonly name: string;
  readonly accessSetHash: string;
}

/** How the Lambdas of one site are named; the platform computes the same names again. */
export interface CloudLambdaNames {
  dedicated(taskName: string): string;
  shared(identity: SharedLambdaIdentity): string;
}

/** One shared Lambda of a push, as the grouping of the tasks plans it. */
export interface PlannedSharedLambda extends SharedLambdaIdentity {
  readonly lambdaName: string;
  /** The access of the Lambda: that of each task for `grouped`, of all of them together for `pooled`. */
  readonly accessSet: AccessSet;
  /** The tasks it runs, sorted. */
  readonly tasks: readonly string[];
  readonly memoryMb: number;
  readonly timeoutSeconds: number;
}
