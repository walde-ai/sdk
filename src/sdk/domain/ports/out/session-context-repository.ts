import { SessionContext } from '@/sdk/domain/entities/profile';

/**
 * The session-context repository (spec
 * issues/2026-10-25-agent-session-context): the flat conversation-scoped
 * aggregate read behind `GET /v1/session-context`, the container's
 * boot-time fetch.
 */
export interface SessionContextRepository {
  get(): Promise<SessionContext>;
}
