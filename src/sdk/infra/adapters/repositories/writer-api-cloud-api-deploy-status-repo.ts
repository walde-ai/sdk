import { cloudDeployChangesFromWire } from '@/sdk/domain/entities/cloud-deploy-changes';
import type { CloudDeployPlatformState, CloudDeployStatus, CloudDeploySummary } from '@/sdk/domain/entities/cloud-deploy-status';
import { BackendCommunication } from '@/sdk/domain/ports/out/backend-communication';
import type {
  ICloudApiDeployStatusReader,
  ReadCloudApiDeployStatusInput,
} from '@/sdk/domain/ports/out/cloud-api-deploy-status-reader';

/** One deploy as both deploy routes answer it. */
export interface CloudApiDeployWireRow {
  deployId: string;
  state: CloudDeployPlatformState;
  requestedAt: string;
  finishedAt?: string;
  stage?: string;
  reason?: string;
  message?: string;
  storeName?: string;
  userPoolName?: string;
  /** The counts of a completed deploy; an older platform omits the newer counts. */
  changes?: Readonly<Record<string, unknown>>;
  /** Absent on a platform older than task versions. */
  publishedTaskVersions?: readonly string[];
  keptTaskVersions?: readonly string[];
  /** Absent on a platform older than workflows. */
  publishedWorkflows?: readonly string[];
  /** Sentences about the containers of the account, on a completed deploy; an older platform omits them. */
  containerWarnings?: readonly string[];
  /** The same about the workflows of the push. */
  workflowWarnings?: readonly string[];
  /** The same about the agents of the push. */
  agentWarnings?: readonly string[];
}

interface CloudApiDeployWire {
  deploy: CloudApiDeployWireRow;
}

/** Maps one wire row, copying only the fields the platform sent. */
export function cloudDeploySummaryFromWire(wire: CloudApiDeployWireRow): CloudDeploySummary {
  return {
    deployId: wire.deployId,
    state: wire.state,
    requestedAt: wire.requestedAt,
    ...(wire.finishedAt !== undefined ? { finishedAt: wire.finishedAt } : {}),
    ...(wire.stage !== undefined ? { stage: wire.stage } : {}),
    ...(wire.reason !== undefined ? { reason: wire.reason } : {}),
    ...(wire.message !== undefined ? { message: wire.message } : {}),
    ...(wire.storeName !== undefined ? { storeName: wire.storeName } : {}),
    ...(wire.userPoolName !== undefined ? { userPoolName: wire.userPoolName } : {}),
    ...(wire.changes !== undefined && wire.changes !== null && typeof wire.changes === 'object' ? { changes: cloudDeployChangesFromWire(wire.changes) } : {}),
    ...(wire.publishedTaskVersions !== undefined ? { publishedTaskVersions: [...wire.publishedTaskVersions] } : {}),
    ...(wire.keptTaskVersions !== undefined ? { keptTaskVersions: [...wire.keptTaskVersions] } : {}),
    ...(wire.publishedWorkflows !== undefined ? { publishedWorkflows: [...wire.publishedWorkflows] } : {}),
    ...(Array.isArray(wire.containerWarnings) ? { containerWarnings: [...wire.containerWarnings] } : {}),
    ...(Array.isArray(wire.workflowWarnings) ? { workflowWarnings: [...wire.workflowWarnings] } : {}),
    ...(Array.isArray(wire.agentWarnings) ? { agentWarnings: [...wire.agentWarnings] } : {}),
  };
}

/**
 * Whether a failed read means the platform has no deploy status route, as
 * opposed to a Walde handler answering an error. Every Walde handler answers
 * in the `{ payload, metadata }` envelope, so a 404 for an unknown site or
 * deploy id carries it. A route the platform does not have answers without
 * it: API Gateway's `403 {"message":"Missing Authentication Token"}` for a
 * path no resource matches, and the local server's `404 {"error":"Not Found"}`.
 */
export function isMissingDeployStatusRoute(error: unknown): boolean {
  const details = (error as { details?: { statusCode?: unknown; response?: unknown } } | null)?.details;
  if (details === undefined || typeof details.statusCode !== 'number') {
    return false;
  }
  const response = details.response as Record<string, unknown> | null | undefined;
  const enveloped = response !== null && typeof response === 'object' && 'payload' in response && 'metadata' in response;
  if (enveloped) {
    return false;
  }
  if (details.statusCode === 404) {
    return true;
  }
  return details.statusCode === 403
    && typeof response?.message === 'string'
    && /missing authentication token/i.test(response.message);
}

/**
 * `GET /v1/sites/{id}/cloud-api-deploys/{deployId}`. A platform without the
 * route answers the SDK-side state `unconfirmed`, so a newer SDK still pushes
 * to an older API; every other failure propagates.
 */
export class WriterApiCloudApiDeployStatusRepo implements ICloudApiDeployStatusReader {
  constructor(private readonly backend: BackendCommunication) {}

  async read(input: ReadCloudApiDeployStatusInput): Promise<CloudDeployStatus> {
    let response: CloudApiDeployWire;
    try {
      response = await this.backend.get<CloudApiDeployWire>(
        `/v1/sites/${encodeURIComponent(input.siteId)}/cloud-api-deploys/${encodeURIComponent(input.deployId)}`,
      );
    } catch (error) {
      if (isMissingDeployStatusRoute(error)) {
        return { deployId: input.deployId, state: 'unconfirmed' };
      }
      throw error;
    }
    return cloudDeploySummaryFromWire(response.deploy);
  }
}
