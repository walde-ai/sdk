import { ApiClient } from '@/sdk/infra/adapters/api-client';
import { SessionContextRepository } from '@/sdk/domain/ports/out/session-context-repository';
import { SessionContext } from '@/sdk/domain/entities/profile';

/**
 * The HTTP session-context repository (spec
 * issues/2026-10-25-agent-session-context): the boot-time aggregate read
 * behind `GET /v1/session-context` — the tenant description and the
 * conversation opener's email plus profile fields, resolved server-side
 * from the chat-bound run credential.
 */
export class HttpSessionContextRepository implements SessionContextRepository {
  private static readonly ENDPOINT = '/v1/session-context';

  constructor(private readonly apiClient: ApiClient) {}

  async get(): Promise<SessionContext> {
    const context = await this.apiClient.get<SessionContext>(HttpSessionContextRepository.ENDPOINT);
    // An API that was deployed before a member does not send it.
    return {
      ...context,
      businessAgents: context.businessAgents ?? [],
      workflows: (context.workflows ?? []).map((workflow) => ({ ...workflow, takesChanges: workflow.takesChanges ?? false })),
    };
  }
}
