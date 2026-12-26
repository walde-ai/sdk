import type {
  CaseCommentParams,
  CaseDetailChange,
  CaseEventsParams,
  CasePauseParams,
  CaseResolutionParams,
  CaseRunParams,
  CaseStatusParams,
} from '@/sdk/domain/entities/case/case-operations';
import { caseEventsMembersOf } from '@/sdk/domain/entities/case/cloud-case-filters';
import { caseUserOf, onBehalfOfMember, type CloudCaseUser } from '@/sdk/domain/entities/case/signed-in-case-user';
import type { StartExecutionParams } from '@/sdk/domain/entities/case/started-execution';
import type {
  AttachedCaseFile,
  CaseReference,
  PostedCaseComment,
  StartedTaskExecution,
  TaskOneCaseOperations,
} from '@/sdk/domain/entities/case/task-case-operations';
import type { OpenedCaseFile, WaldeCaseFile } from '@/sdk/domain/entities/case/walde-case-file';
import type { WaldeCaseEventPage } from '@/sdk/domain/entities/case/walde-case-page';
import { CASE_OPERATION_CAPABILITY, type WaldeCaseOperationCapability } from '@/sdk/domain/entities/grant/case-operation-capability';
import { toWaldeCloudCase, type WaldeCloudCase } from '@/sdk/domain/entities/grant/walde-cloud-case';
import { AttachCloudCaseFile } from '@/sdk/domain/interactors/cases/attach-cloud-case-file';
import type { CloudCaseOperation, RunCloudCaseOperation } from '@/sdk/domain/interactors/cases/run-cloud-case-operation';
import type { CaseChangeOptions, CloudCaseFileParams, WaldeCloudCaseOperations } from '@/sdk/domain/ports/in/cloud-case-operations';
import { mintUlid } from '@/sdk/infra/ulid';

import { CaseOperationFuture } from './case-operation-future';

/** One change of a case: the method of the chain, the operation of the platform, and its members. */
interface Change<Op extends keyof TaskOneCaseOperations> {
  readonly name: keyof WaldeCaseOperationCapability;
  readonly op: Op;
  /** Made each time the change runs, so a person that is none refuses the change and not the chain. */
  readonly members: () => TaskOneCaseOperations[Op]['members'];
}

export interface CloudCaseFutureParams {
  readonly operations: Pick<RunCloudCaseOperation, 'execute'>;
  /** The id of the case, or its number in digits. */
  readonly address: string;
}

/** `this.cloud().case({ reference })` or `.case({ id })`: one case for the code of a task. */
export class CloudCaseFuture implements WaldeCloudCaseOperations {
  constructor(private readonly params: CloudCaseFutureParams) {}

  get(): CaseOperationFuture<WaldeCloudCase> {
    return this.run('get', async (cases) => toWaldeCloudCase(await cases.onCase(this.params.address, 'get', {})));
  }

  events(params: CaseEventsParams = {}): CaseOperationFuture<WaldeCaseEventPage> {
    return this.run('events', async (cases) => await cases.onCase(this.params.address, 'events', caseEventsMembersOf(params)));
  }

  files(): CaseOperationFuture<readonly WaldeCaseFile[]> {
    return this.run('files', async (cases) => (await cases.onCase(this.params.address, 'files', {})).items);
  }

  openFile({ id }: { readonly id: string }): CaseOperationFuture<OpenedCaseFile> {
    return this.run('openFile', async (cases) => await cases.onCase(this.params.address, 'open-file', { fileId: id }));
  }

  comment({ onBehalfOf, ...params }: CaseCommentParams & CaseChangeOptions): CaseOperationFuture<PostedCaseComment> {
    return this.change({ name: 'comment', op: 'comment', members: () => ({ ...params, ...onBehalfOfMember(onBehalfOf) }) });
  }

  setTitle(title: string, options: CaseChangeOptions = {}): CaseOperationFuture<CaseReference> {
    return this.editAs('setTitle', [{ kind: 'title', title }], options);
  }

  setCategory(category: string, options: CaseChangeOptions = {}): CaseOperationFuture<CaseReference> {
    return this.editAs('setCategory', [{ kind: 'category', category }], options);
  }

  setTag(key: string, value: string, options: CaseChangeOptions = {}): CaseOperationFuture<CaseReference> {
    return this.editAs('setTag', [{ kind: 'set-tag', key, value }], options);
  }

  removeTag(key: string, options: CaseChangeOptions = {}): CaseOperationFuture<CaseReference> {
    return this.editAs('removeTag', [{ kind: 'remove-tag', key }], options);
  }

  edit(changes: readonly CaseDetailChange[], options: CaseChangeOptions = {}): CaseOperationFuture<CaseReference> {
    return this.editAs('edit', changes, options);
  }

  attachFile(file: CloudCaseFileParams): CaseOperationFuture<AttachedCaseFile> {
    return this.run('attachFile', async (cases) => await new AttachCloudCaseFile(cases).execute({ address: this.params.address, file }));
  }

  assign({ user, onBehalfOf }: { readonly user: CloudCaseUser } & CaseChangeOptions): CaseOperationFuture<CaseReference> {
    return this.change({ name: 'assign', op: 'assign', members: () => ({ user: caseUserOf(user, 'user'), ...onBehalfOfMember(onBehalfOf) }) });
  }

  setStatus({ onBehalfOf, ...params }: CaseStatusParams & CaseChangeOptions): CaseOperationFuture<CaseReference> {
    return this.change({ name: 'setStatus', op: 'set-status', members: () => ({ ...params, ...onBehalfOfMember(onBehalfOf) }) });
  }

  resolveAs({ onBehalfOf, ...params }: CaseResolutionParams & CaseChangeOptions): CaseOperationFuture<CaseReference> {
    return this.change({ name: 'resolveAs', op: 'resolve', members: () => ({ ...params, ...onBehalfOfMember(onBehalfOf) }) });
  }

  reopen({ reason, onBehalfOf }: { readonly reason: string } & CaseChangeOptions): CaseOperationFuture<CaseReference> {
    return this.change({ name: 'reopen', op: 'reopen', members: () => ({ reason, ...onBehalfOfMember(onBehalfOf) }) });
  }

  startExecution({ onBehalfOf, ...params }: StartExecutionParams & CaseChangeOptions): CaseOperationFuture<StartedTaskExecution> {
    return this.change({
      name: 'startExecution',
      op: 'start-execution',
      members: () => ({ ...params, ...onBehalfOfMember(onBehalfOf), requestId: params.requestId ?? mintUlid() }),
    });
  }

  pauseExecution({ onBehalfOf, ...params }: CasePauseParams & CaseChangeOptions): CaseOperationFuture<CaseReference> {
    return this.change({ name: 'pauseExecution', op: 'pause', members: () => ({ ...params, ...onBehalfOfMember(onBehalfOf) }) });
  }

  resumeExecution({ onBehalfOf, ...params }: CaseRunParams & CaseChangeOptions = {}): CaseOperationFuture<CaseReference> {
    return this.change({ name: 'resumeExecution', op: 'resume', members: () => ({ ...params, ...onBehalfOfMember(onBehalfOf) }) });
  }

  cancelExecution({ onBehalfOf, ...params }: CaseRunParams & CaseChangeOptions = {}): CaseOperationFuture<CaseReference> {
    return this.change({ name: 'cancelExecution', op: 'cancel', members: () => ({ ...params, ...onBehalfOfMember(onBehalfOf) }) });
  }

  delete({ onBehalfOf }: CaseChangeOptions = {}): CaseOperationFuture<CaseReference> {
    return this.change({ name: 'delete', op: 'delete', members: () => onBehalfOfMember(onBehalfOf) });
  }

  private editAs(name: keyof WaldeCaseOperationCapability, changes: readonly CaseDetailChange[], { onBehalfOf }: CaseChangeOptions): CaseOperationFuture<CaseReference> {
    return this.change({ name, op: 'edit', members: () => ({ changes, ...onBehalfOfMember(onBehalfOf) }) });
  }

  private change<Op extends keyof TaskOneCaseOperations>({ name, op, members }: Change<Op>): CaseOperationFuture<TaskOneCaseOperations[Op]['answer']> {
    return this.run(name, async (cases) => await cases.onCase(this.params.address, op, members()));
  }

  private run<Answer>(name: keyof WaldeCaseOperationCapability, work: CloudCaseOperation<Answer>['work']): CaseOperationFuture<Answer> {
    const operation = { operation: `case().${name}`, capability: CASE_OPERATION_CAPABILITY[name], work };
    return new CaseOperationFuture(async () => await this.params.operations.execute(operation));
  }
}
