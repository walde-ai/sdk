import type { SiteVersion, SiteVersionBlockParams, SiteVersionListParams, SiteVersionRef } from '@/sdk/domain/entities/case/site-version';
import type { WaldeCasePage } from '@/sdk/domain/entities/case/walde-case-page';
import { WaldeUsageError } from '@/sdk/domain/errors';
import type { SiteVersionsRepository } from '@/sdk/domain/ports/out/site-versions-repository';
import { Future, Result } from '@/std';
import { CaseOperationFuture } from './case-operation-future';

/**
 * `site({ id }).cloud().versions()`: the versions of the tasks and agents that
 * the steps of workflows run. A refusal resolves to a `WaldeWorkflowError`.
 */
export class SiteCloudVersionsFuture extends Future<never, never> {
  constructor(private readonly repository: SiteVersionsRepository, private readonly siteId: string) {
    super({ parent: undefined as never });
  }

  /** By name, the newest version of each first. Read on until `nextCursor` is empty. */
  list(params: SiteVersionListParams = {}): CaseOperationFuture<WaldeCasePage<SiteVersion>> {
    return new CaseOperationFuture(() => this.repository.list(this.siteId, params));
  }

  /**
   * Keeps every step from starting the version. A run that needs it is paused
   * with the reason. What runs already goes on, and so do the Cloud APIs, the
   * schedules and the events of the task. It needs `version:block`.
   */
  block(params: SiteVersionBlockParams): CaseOperationFuture<SiteVersion> {
    return new CaseOperationFuture(() => this.repository.block(this.siteId, params));
  }

  /** Takes the block back. The runs that it paused stay paused until `cases().releaseBlocked` continues them. */
  unblock(version: SiteVersionRef): CaseOperationFuture<SiteVersion> {
    return new CaseOperationFuture(() => this.repository.unblock(this.siteId, version));
  }

  async resolve(): Promise<Result<never, never>> {
    throw new WaldeUsageError('SiteCloudVersionsFuture is a navigation future and cannot be resolved directly. Call .list(), .block({ kind, name, version, reason }) or .unblock({ kind, name, version }).');
  }
}
