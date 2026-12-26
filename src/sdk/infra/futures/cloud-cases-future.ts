import { caseListMembersOf, caseRequesterOf } from '@/sdk/domain/entities/case/cloud-case-filters';
import { onBehalfOfMember } from '@/sdk/domain/entities/case/signed-in-case-user';
import type { StartedTaskExecution } from '@/sdk/domain/entities/case/task-case-operations';
import type { WaldeCasePage } from '@/sdk/domain/entities/case/walde-case-page';
import { CASES_OPERATION_CAPABILITY, type WaldeCasesOperationCapability } from '@/sdk/domain/entities/grant/case-operation-capability';
import { toWaldeCloudCase, type WaldeCloudCase } from '@/sdk/domain/entities/grant/walde-cloud-case';
import type { CloudCaseOperation, RunCloudCaseOperation } from '@/sdk/domain/interactors/cases/run-cloud-case-operation';
import type { CloudCaseListParams, CloudStartExecutionOnNewCaseParams, WaldeCloudCasesOperations } from '@/sdk/domain/ports/in/cloud-case-operations';
import { mintUlid } from '@/sdk/infra/ulid';

import { CaseOperationFuture } from './case-operation-future';

/** `this.cloud().cases()`: the cases of the site for the code of a task. */
export class CloudCasesFuture implements WaldeCloudCasesOperations {
  constructor(private readonly operations: Pick<RunCloudCaseOperation, 'execute'>) {}

  list(params: CloudCaseListParams = {}): CaseOperationFuture<WaldeCasePage<WaldeCloudCase>> {
    return this.run('list', async (cases) => {
      const page = await cases.onSite('list', caseListMembersOf(params));
      return { ...page, items: page.items.map(toWaldeCloudCase) };
    });
  }

  categories(): CaseOperationFuture<readonly string[]> {
    return this.run('categories', async (cases) => (await cases.onSite('categories', {})).paths);
  }

  startExecution({ requester, onBehalfOf, ...params }: CloudStartExecutionOnNewCaseParams): CaseOperationFuture<StartedTaskExecution> {
    return this.run('startExecution', async (cases) => await cases.onSite('start-execution', {
      ...params,
      ...(requester !== undefined && { requester: caseRequesterOf(requester) }),
      ...onBehalfOfMember(onBehalfOf),
      requestId: params.requestId ?? mintUlid(),
    }));
  }

  private run<Answer>(name: keyof WaldeCasesOperationCapability, work: CloudCaseOperation<Answer>['work']): CaseOperationFuture<Answer> {
    const operation = { operation: `cases().${name}`, capability: CASES_OPERATION_CAPABILITY[name], work };
    return new CaseOperationFuture(async () => await this.operations.execute(operation));
  }
}
