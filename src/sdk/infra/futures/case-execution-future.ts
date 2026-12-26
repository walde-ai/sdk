import { Future, Result } from '@/std';
import type { CaseAddress } from '@/sdk/domain/entities/case/case-address';
import type { CasePageParams, CasePayloadParams, CaseRunParams, CaseTranscriptParams } from '@/sdk/domain/entities/case/case-operations';
import { executionOfAttempt } from '@/sdk/domain/entities/case/walde-case-execution';
import type { CaseConnectorCallReference, WaldeCaseConnectorCall, WaldeCaseConnectorCallDetails } from '@/sdk/domain/entities/case/walde-case-connector-call';
import type { WaldeCaseTranscriptPage } from '@/sdk/domain/entities/case/walde-case-transcript';
import type { WaldeCaseAttempt, WaldeCaseExecution, WaldeCaseTransition } from '@/sdk/domain/entities/case/walde-case-execution';
import type { WaldeCasePage } from '@/sdk/domain/entities/case/walde-case-page';
import { WaldeUsageError } from '@/sdk/domain/errors';
import type { CaseAdminRepository } from '@/sdk/domain/ports/out/case-admin-repository';
import { CaseOperationFuture } from './case-operation-future';

export interface CaseExecutionFutureParams {
  readonly repository: CaseAdminRepository;
  readonly address: CaseAddress;
  /** Null for the latest run of the case. */
  readonly executionId: string | null;
}

/** `case(...).execution({ id })`: a run of the case, the latest one unless it is named. */
export class CaseExecutionFuture extends Future<never, never> {
  constructor(private readonly params: CaseExecutionFutureParams) {
    super({ parent: undefined as never });
  }

  get(): CaseOperationFuture<WaldeCaseExecution> {
    const { repository, address, executionId } = this.params;
    return new CaseOperationFuture(() => repository.onCase(address, 'execution', runNamed(executionId)));
  }

  /** The attempts of the run in the order they started, of one step when it is given. */
  attempts(params: CasePageParams & { readonly step?: string } = {}): CaseOperationFuture<WaldeCasePage<WaldeCaseAttempt>> {
    const { repository, address, executionId } = this.params;
    return new CaseOperationFuture(() => repository.onCase(address, 'attempts', { ...params, ...runNamed(executionId) }));
  }

  /**
   * What an attempt read or wrote. The latest run can change between the
   * list of the attempts and this call, so an attempt of the latest run is
   * looked up in the run that its id names.
   */
  payload({ attemptId, part }: CasePayloadParams): CaseOperationFuture<unknown> {
    const { repository, address, executionId } = this.params;
    const run = runNamed(executionId ?? executionOfAttempt(attemptId));
    return new CaseOperationFuture(async () => (await repository.onCase(address, 'payload', { attemptId, part, ...run })).value);
  }

  /** The ways the run took from step to step, in their order. */
  transitions(params: CasePageParams = {}): CaseOperationFuture<WaldeCasePage<WaldeCaseTransition>> {
    const { repository, address, executionId } = this.params;
    return new CaseOperationFuture(() => repository.onCase(address, 'transitions', { ...params, ...runNamed(executionId) }));
  }

  /** The tools of connectors that the agent of an attempt called, in the order it did. Empty for an attempt without an agent. */
  connectorCalls(params: CasePageParams & { readonly attemptId: string }): CaseOperationFuture<WaldeCasePage<WaldeCaseConnectorCall>> {
    const { repository, address } = this.params;
    return new CaseOperationFuture(() => repository.onCase(address, 'connector-calls', params));
  }

  /** One of these calls, with its arguments and its result. */
  connectorCall({ callId, runId }: CaseConnectorCallReference): CaseOperationFuture<WaldeCaseConnectorCallDetails> {
    const { repository, address } = this.params;
    return new CaseOperationFuture(() => repository.onCase(address, 'connector-call', { runId, callId }));
  }

  /** What the agent of an attempt read, wrote and called. Empty for an attempt without an agent. */
  transcript(params: CaseTranscriptParams): CaseOperationFuture<WaldeCaseTranscriptPage> {
    const { repository, address } = this.params;
    return new CaseOperationFuture(() => repository.onCase(address, 'transcript', params));
  }

  async resolve(): Promise<Result<never, never>> {
    throw new WaldeUsageError('CaseExecutionFuture is a navigation future and cannot be resolved directly. Call .get(), .attempts(), .payload({ attemptId, part }), .transitions(), .connectorCalls({ attemptId }), .connectorCall({ runId, callId }) or .transcript({ attemptId }).');
  }
}

function runNamed(executionId: string | null): CaseRunParams {
  return executionId === null ? {} : { executionId };
}
