import { Estimate, EstimateEvent, EstimateEnvelope, EstimateEventType } from '@/sdk/domain/entities/estimate';

export interface AppendEstimateEventParams {
  estimateId?: string;
  /** Required on the creating event; the empty string creates an unlinked estimate. */
  projectId?: string;
  type: EstimateEventType;
  /**
   * The author the client declares. Optional: the server stamps user
   * callers itself (a client must not be able to spoof another person's
   * name) and requires it only for scope-token callers (the agents, which
   * self-identify).
   */
  author?: { name: string };
  payload: Record<string, any>;
}

export interface EstimateRepository {
  appendEvent(params: AppendEstimateEventParams): Promise<Estimate>;

  getById(id: string): Promise<Estimate>;

  getEvents(id: string): Promise<EstimateEvent[]>;

  list(projectId?: string): Promise<EstimateEnvelope[]>;
}
