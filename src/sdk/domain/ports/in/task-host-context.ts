import type { StepOutputUploadV1 } from '@/sdk/contracts/workflow-step/v1/step-invocation-v1';

/**
 * What runs a task gives its handler as the second argument: the members of
 * Lambda's context that the runtime reads, and two that only the runner of a
 * container has. The bundles of kept versions rely on it, so a member is
 * only ever added, as an optional one.
 */
export interface TaskHostContext {
  /** The name of the Lambda, or of the container's unit. */
  readonly functionName: string;
  /** The id of this invocation, or of the container run. */
  readonly awsRequestId: string;
  readonly logGroupName: string | null;
  readonly logStreamName: string | null;
  /** What is left until the time limit. */
  getRemainingTimeInMillis(): number;
  /** Fires when the host wants the handler to stop, with the reason. A host that has one is a container. */
  readonly stopSignal?: AbortSignal;
  /** A new form for an output that is too large for the result: a container can outlive the form in its message. */
  fetchOutputForm?(): Promise<StepOutputUploadV1>;
}
