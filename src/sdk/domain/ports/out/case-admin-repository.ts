import type { CaseAddress } from '@/sdk/domain/entities/case/case-address';
import type { OneCaseOperations, SiteCaseOperations } from '@/sdk/domain/entities/case/case-operations';

/**
 * The admin API of cases: one method per route, with the operation by its
 * name. Implementations throw `WaldeCaseError` for a refusal of the platform
 * under `case/`, `WaldeWorkflowError` for one under `workflow/`, and the admin
 * client's error for any other failure.
 */
export interface CaseAdminRepository {
  onSite<Op extends keyof SiteCaseOperations>(
    siteId: string,
    op: Op,
    members: SiteCaseOperations[Op]['members'],
  ): Promise<SiteCaseOperations[Op]['answer']>;
  onCase<Op extends keyof OneCaseOperations>(
    address: CaseAddress,
    op: Op,
    members: OneCaseOperations[Op]['members'],
  ): Promise<OneCaseOperations[Op]['answer']>;
}
