import { Future, Result } from '@/std';
import type { BlockedExecution, BlockedExecutionsParams, ReleaseBlockedParams, ReleasedExecution } from '@/sdk/domain/entities/case/blocked-execution';
import type { CaseListParams } from '@/sdk/domain/entities/case/case-operations';
import type { CustomerDeletionParams, StartedCustomerDeletion, WaldeCustomerDeletion } from '@/sdk/domain/entities/case/customer-deletion';
import type { StartedExecution, StartExecutionOnNewCaseParams } from '@/sdk/domain/entities/case/started-execution';
import type { CasePerson, WaldeCase, WaldeCaseWorkflow } from '@/sdk/domain/entities/case/walde-case';
import type { WaldeCasePage } from '@/sdk/domain/entities/case/walde-case-page';
import { WaldeUsageError } from '@/sdk/domain/errors';
import type { CaseAdminRepository } from '@/sdk/domain/ports/out/case-admin-repository';
import { mintUlid } from '@/sdk/infra/ulid';
import { CaseOperationFuture } from './case-operation-future';

/** `site({ id }).cases()`: the cases of the site, and what a filter or an assignment offers. Never mediated. */
export class SiteCasesFuture extends Future<never, never> {
  constructor(private readonly repository: CaseAdminRepository, private readonly siteId: string) {
    super({ parent: undefined as never });
  }

  /** The cases that match every filter given, the latest change first. Read on until `nextCursor` is empty. */
  list(params: CaseListParams = {}): CaseOperationFuture<WaldeCasePage<WaldeCase>> {
    return new CaseOperationFuture(() => this.repository.onSite(this.siteId, 'list', params));
  }

  /** The paths of the categories that the project declares. */
  categories(): CaseOperationFuture<readonly string[]> {
    return new CaseOperationFuture(async () => (await this.repository.onSite(this.siteId, 'categories', {})).paths);
  }

  /** The Walde users of the tenant, whom a case can be assigned to. */
  people(): CaseOperationFuture<readonly CasePerson[]> {
    return new CaseOperationFuture(async () => (await this.repository.onSite(this.siteId, 'people', {})).items);
  }

  /** Every workflow that the project has or once had, by name, to filter the cases by. */
  workflows(): CaseOperationFuture<readonly WaldeCaseWorkflow[]> {
    return new CaseOperationFuture(async () => (await this.repository.onSite(this.siteId, 'workflows', {})).items);
  }

  /**
   * Starts a run of a workflow and opens a case for it. It resolves once the
   * run is stored; its first step starts shortly after. A refusal resolves to
   * a `WaldeWorkflowError`.
   *
   * @example
   * ```typescript
   * const started = await admin.site({ id }).cases().startExecution({
   *   workflow: 'handle-request',
   *   state: { message: 'My parcel arrived damaged' },
   * }).resolve();
   * ```
   */
  startExecution(params: StartExecutionOnNewCaseParams): CaseOperationFuture<StartedExecution> {
    return new CaseOperationFuture(() => this.repository.onSite(this.siteId, 'start-execution', { ...params, requestId: params.requestId ?? mintUlid() }));
  }

  /** The runs that the engine paused because of a version, also after its block was taken back. Read on until `nextCursor` is empty. */
  blocked({ version: { kind, name, version }, ...page }: BlockedExecutionsParams): CaseOperationFuture<WaldeCasePage<BlockedExecution>> {
    return new CaseOperationFuture(() => this.repository.onSite(this.siteId, 'blocked', { ...page, kind, name, version }));
  }

  /**
   * Continues the runs that a version paused, as many as one request has time
   * for. Call it again with `nextCursor` until that is empty. A run that has
   * to stay paused is `held`, with the reason.
   */
  releaseBlocked({ version: { kind, name, version }, ...release }: ReleaseBlockedParams): CaseOperationFuture<WaldeCasePage<ReleasedExecution>> {
    return new CaseOperationFuture(() => this.repository.onSite(this.siteId, 'release-blocked', { ...release, kind, name, version }));
  }

  /**
   * Deletes every case that one person has opened on this site, in any
   * status, with its runs, comments and files. An active run is cancelled
   * first. Nothing brings the cases back. It resolves once the deletion is
   * stored, and the deletion goes on without the caller.
   *
   * @example
   * ```typescript
   * const started = await admin.site({ id }).cases().deleteCustomer({
   *   requester: { external: 'anna@example.com' },
   * }).resolve();
   * ```
   */
  deleteCustomer(params: CustomerDeletionParams): CaseOperationFuture<StartedCustomerDeletion> {
    return new CaseOperationFuture(() => this.repository.onSite(this.siteId, 'delete-customer', params));
  }

  /** How far a deletion is that `deleteCustomer` started. The platform knows it for 12 months after its end. */
  customerDeletion({ id }: { readonly id: string }): CaseOperationFuture<WaldeCustomerDeletion> {
    return new CaseOperationFuture(() => this.repository.onSite(this.siteId, 'customer-deletion', { id }));
  }

  async resolve(): Promise<Result<never, never>> {
    throw new WaldeUsageError('SiteCasesFuture is a navigation future and cannot be resolved directly. Call .list(), .categories(), .people(), .workflows(), .startExecution({ workflow, state }), .blocked({ version }), .releaseBlocked({ version, mode }), .deleteCustomer({ requester }) or .customerDeletion({ id }).');
  }
}
