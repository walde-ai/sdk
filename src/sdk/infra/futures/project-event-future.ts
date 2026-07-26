import { Future, Result, ok, err } from '@/std';
import type { WaldeAdmin } from './walde-admin-future';
import { ProjectEventRepository, ProjectEventEmission } from '@/sdk/domain/ports/out/project-event-repository';

/**
 * Terminal future returned by `ProjectFuture.event(...)`. Resolves by POSTing
 * the events array to `/v1/projects/{projectId}/events`, which publishes them
 * atomically via a single SNS `PublishBatch`.
 */
export class ProjectEventFuture extends Future<void, WaldeAdmin> {
  constructor(private readonly input: {
    parent: WaldeAdmin;
    projectEventRepo: ProjectEventRepository;
    projectId: string;
    events: ProjectEventEmission[];
  }) {
    super({ parent: input.parent });
  }

  async resolve(): Promise<Result<void, string>> {
    try {
      await this.input.projectEventRepo.emit(this.input.projectId, this.input.events);
      return ok(undefined);
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : String(e));
    }
  }
}
