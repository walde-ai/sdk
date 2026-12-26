import { Future, Result } from '@/std';
import type { CaseAddress } from '@/sdk/domain/entities/case/case-address';
import type {
  CaseCommentParams,
  CaseDetailChange,
  CaseEventsParams,
  CaseMoveParams,
  CasePauseParams,
  CaseResolutionParams,
  CaseRestoreParams,
  CaseRunParams,
  CaseStatusParams,
  OneCaseOperations,
} from '@/sdk/domain/entities/case/case-operations';
import type { StartedExecution, StartExecutionParams } from '@/sdk/domain/entities/case/started-execution';
import type { CaseUser, WaldeCase } from '@/sdk/domain/entities/case/walde-case';
import type { WaldeCaseEvent } from '@/sdk/domain/entities/case/walde-case-event';
import type { WaldeCaseRequest, WaldeCaseState } from '@/sdk/domain/entities/case/walde-case-execution';
import type { CaseFileSource, DownloadedCaseFile, OpenedCaseFile, WaldeCaseFile } from '@/sdk/domain/entities/case/walde-case-file';
import type { WaldeCaseEventPage } from '@/sdk/domain/entities/case/walde-case-page';
import { WaldeUsageError } from '@/sdk/domain/errors';
import type { AttachFileToCase } from '@/sdk/domain/interactors/attach-file-to-case';
import type { DownloadCaseFile } from '@/sdk/domain/interactors/download-case-file';
import type { CaseAdminRepository } from '@/sdk/domain/ports/out/case-admin-repository';
import { mintUlid } from '@/sdk/infra/ulid';
import { CaseExecutionFuture } from './case-execution-future';
import { CaseOperationFuture } from './case-operation-future';

/** What the chains on cases run on. */
export interface CaseChainDependencies {
  readonly repository: CaseAdminRepository;
  readonly attachFile: Pick<AttachFileToCase, 'execute'>;
  readonly downloadFile: Pick<DownloadCaseFile, 'execute'>;
}

export interface SiteCaseFutureParams extends CaseChainDependencies {
  readonly address: CaseAddress;
}

/**
 * `site({ id }).case({ reference })` or `.case({ id })`: one case. Every
 * change resolves to the case after it, a comment to its event, a file to the
 * file, and a deletion to the id and the number of the case that is gone. A
 * refusal of the platform resolves to a `WaldeCaseError`, and a missing
 * permission to a `WaldeAuthenticationError`. Never mediated.
 */
export class SiteCaseFuture extends Future<never, never> {
  constructor(private readonly params: SiteCaseFutureParams) {
    super({ parent: undefined as never });
  }

  get(): CaseOperationFuture<WaldeCase> {
    return this.run('get', {});
  }

  /**
   * The log of the case. To follow it, send the `followCursor` of the last
   * answer as the `cursor` every few seconds and drop the events whose id you
   * have: an event can become visible after a slightly later one, so the
   * answer repeats those of the last minute.
   */
  events(params: CaseEventsParams = {}): CaseOperationFuture<WaldeCaseEventPage> {
    return this.run('events', params);
  }

  /** What a run was started with, the latest one unless it is named. */
  request(params: CaseRunParams = {}): CaseOperationFuture<WaldeCaseRequest> {
    return this.run('request', params);
  }

  files(): CaseOperationFuture<readonly WaldeCaseFile[]> {
    const { repository, address } = this.params;
    return new CaseOperationFuture(async () => (await repository.onCase(address, 'files', {})).items);
  }

  /** The file with an address that saves it. Whoever has the address can use it for a few minutes. */
  openFile({ id }: { readonly id: string }): CaseOperationFuture<OpenedCaseFile> {
    return this.run('open-file', { fileId: id });
  }

  /**
   * Saves the file on the disk of the Node client, at a path where nothing is
   * yet. Choose the path yourself: the file's own name can come from a
   * stranger.
   */
  downloadFile({ id, destPath }: { readonly id: string; readonly destPath: string }): CaseOperationFuture<DownloadedCaseFile> {
    const { downloadFile, address } = this.params;
    return new CaseOperationFuture(() => downloadFile.execute({ address, fileId: id, destPath }));
  }

  /** Attaches a file of the disk by its `path` on the Node client, or a `blob` with its `name` on every client. */
  attachFile(source: CaseFileSource): CaseOperationFuture<WaldeCaseFile> {
    const { attachFile, address } = this.params;
    return new CaseOperationFuture(() => attachFile.execute({ address, source }));
  }

  comment(params: CaseCommentParams): CaseOperationFuture<WaldeCaseEvent> {
    return this.run('comment', params);
  }

  /** Takes a comment back: its event stays, and nobody reads its text any more. */
  retractComment({ id, at }: Pick<WaldeCaseEvent, 'id' | 'at'>): CaseOperationFuture<WaldeCaseEvent> {
    return this.run('retract-comment', { commentId: id, at });
  }

  setTitle(title: string): CaseOperationFuture<WaldeCase> {
    return this.edit([{ kind: 'title', title }]);
  }

  setCategory(category: string): CaseOperationFuture<WaldeCase> {
    return this.edit([{ kind: 'category', category }]);
  }

  /** Adds the tag, or replaces the value it has. */
  setTag(key: string, value: string): CaseOperationFuture<WaldeCase> {
    return this.edit([{ kind: 'set-tag', key, value }]);
  }

  removeTag(key: string): CaseOperationFuture<WaldeCase> {
    return this.edit([{ kind: 'remove-tag', key }]);
  }

  /** Makes all the changes, or none when one of them is refused. */
  edit(changes: readonly CaseDetailChange[]): CaseOperationFuture<WaldeCase> {
    return this.run('edit', { changes });
  }

  /** Gives the case to the user of the credentials. */
  take(): CaseOperationFuture<WaldeCase> {
    return this.run('take', {});
  }

  assign({ user }: { readonly user: CaseUser }): CaseOperationFuture<WaldeCase> {
    return this.run('assign', { user });
  }

  setStatus(params: CaseStatusParams): CaseOperationFuture<WaldeCase> {
    return this.run('set-status', params);
  }

  /**
   * Ends the case with an outcome, and cancels the run that is still active.
   * Name with `activeExecutionId` the run that you have shown to a person, so
   * that one which nobody has seen is never cancelled. It is not named
   * `resolve`, which runs a chain.
   */
  resolveAs(params: CaseResolutionParams): CaseOperationFuture<WaldeCase> {
    return this.run('resolve', params);
  }

  reopen({ reason }: { readonly reason: string }): CaseOperationFuture<WaldeCase> {
    return this.run('reopen', { reason });
  }

  /**
   * Deletes a resolved case for good, with its runs, comments and files.
   * Nobody finds it from then on and nothing brings it back. What it held is
   * removed within about two hours. Only a root user may do this.
   */
  delete(): CaseOperationFuture<Pick<WaldeCase, 'id' | 'reference'>> {
    return this.run('delete', {});
  }

  /** A run of the case, the latest one unless it is named. */
  execution(named?: { readonly id: string }): CaseExecutionFuture {
    const { repository, address } = this.params;
    return new CaseExecutionFuture({ repository, address, executionId: named === undefined ? null : named.id });
  }

  /**
   * Starts another run on this case, which must have none that is active. The
   * case keeps its title, its category and its requester. `getLatestState()`
   * answers a state to start from.
   */
  startExecution(params: StartExecutionParams): CaseOperationFuture<StartedExecution> {
    const { repository, address } = this.params;
    return new CaseOperationFuture(() => repository.onCase(address, 'start-execution', { ...params, requestId: params.requestId ?? mintUlid() }));
  }

  /**
   * Holds a run at its next step. What is in progress goes on, and its result
   * is kept. Name the run that you have shown to a person, so that a newer
   * one is never hit: without it, the latest run is meant.
   */
  pauseExecution(params: CasePauseParams): CaseOperationFuture<WaldeCase> {
    return this.run('pause', params);
  }

  /** Lets a paused run go on where it stood. */
  resumeExecution(params: CaseRunParams = {}): CaseOperationFuture<WaldeCase> {
    return this.run('resume', params);
  }

  /**
   * Ends a run at once. The case is resolved as cancelled. To give the case
   * another outcome, end both with `resolveAs`. What works for the run is
   * stopped, but a container can take two minutes to end, and a function
   * finishes. Its result no longer counts.
   */
  cancelExecution(params: CaseRunParams = {}): CaseOperationFuture<WaldeCase> {
    return this.run('cancel', params);
  }

  /**
   * Takes the latest run back to before the step of an attempt. This step and
   * all later ones run again, and this one on the version and with the state
   * of then. Behind it, `WaldeWorkflow.UPGRADE_BY_NAME` moves the run to the
   * newest version, as it does with any run. What the steps did outside the
   * run, such as an order or a message, is not undone. A step that was still
   * working can go on beside the new one for as long as after a cancel.
   *
   * Pass the `latestSeq` of the run that you have shown to a person: a second
   * request, as after an answer that was lost, then finds a run that has
   * changed and is refused.
   */
  restoreExecution(params: CaseRestoreParams): CaseOperationFuture<WaldeCase> {
    return this.run('restore', params);
  }

  /**
   * Takes a paused run to the current version of its workflow, where it goes
   * on when `resume` is true. Inside a list, the step starts again from its
   * first item. A pending retry starts again as a new step. What the earlier
   * attempts did can then happen twice.
   *
   * @example
   * ```typescript
   * const run = (await oneCase.execution().get().resolve()).unwrap();
   * await oneCase.moveExecution({ executionId: run.id, latestSeq: run.latestSeq, resume: true }).resolve();
   * ```
   */
  moveExecution(params: CaseMoveParams): CaseOperationFuture<WaldeCase> {
    return this.run('move', params);
  }

  /** The state that the latest run left, or has now, with the version of the workflow it belongs to. */
  getLatestState(): CaseOperationFuture<WaldeCaseState> {
    return this.run('latest-state', {});
  }

  async resolve(): Promise<Result<never, never>> {
    throw new WaldeUsageError('SiteCaseFuture is a navigation future and cannot be resolved directly. Call .get(), or .resolveAs({ resolution }) to end the case.');
  }

  private run<Op extends keyof OneCaseOperations>(
    op: Op,
    members: OneCaseOperations[Op]['members'],
  ): CaseOperationFuture<OneCaseOperations[Op]['answer']> {
    const { repository, address } = this.params;
    return new CaseOperationFuture(() => repository.onCase(address, op, members));
  }
}
