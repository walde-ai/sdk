/**
 * A single event to publish to a project's notification topic. The caller
 * supplies only `op` and `data`; the server is authoritative for `version`
 * and `target`.
 */
export interface ProjectEventEmission {
  op: string;
  data: Record<string, unknown>;
}

/**
 * Repository port for emitting project events to the project's notification
 * topic through the Walde HTTP API (`POST /v1/projects/{projectId}/events`).
 *
 * The endpoint publishes all events atomically via a single SNS
 * `PublishBatch`, so the emission is one retry unit: either every event is
 * published or none is.
 */
export interface ProjectEventRepository {
  emit(projectId: string, events: ProjectEventEmission[]): Promise<void>;
}
