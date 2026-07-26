import { ProjectEventRepository, ProjectEventEmission } from '@/sdk/domain/ports/out/project-event-repository';
import { AdminHttpClient } from '@/sdk/infra/adapters/admin-http-client';

/**
 * HTTP implementation of {@link ProjectEventRepository}.
 *
 * POSTs `{ events: [{ op, data }, ...] }` to
 * `/v1/projects/{projectId}/events`. The endpoint publishes them atomically
 * via a single SNS `PublishBatch` and returns 204 (No Content) on success.
 *
 * Uses {@link AdminHttpClient} directly (rather than `ApiClient`) so the empty
 * 204 body is tolerated, while 4xx/5xx responses still surface as typed
 * `WaldeError`s.
 */
export class HttpProjectEventRepository implements ProjectEventRepository {
  private static readonly BASE_PATH = '/v1/projects';

  constructor(private readonly httpClient: AdminHttpClient) {}

  async emit(projectId: string, events: ProjectEventEmission[]): Promise<void> {
    const path = `${HttpProjectEventRepository.BASE_PATH}/${encodeURIComponent(projectId)}/events`;
    // A 204 returns an empty body; the request handler resolves it to null.
    // 4xx/5xx responses throw a typed WaldeError before reaching here.
    await this.httpClient.post(path, { events });
  }
}
