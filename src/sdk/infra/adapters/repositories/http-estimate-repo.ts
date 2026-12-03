import { EstimateRepository, AppendEstimateEventParams } from '@/sdk/domain/ports/out/estimate-repository';
import {
  Estimate,
  EstimateEvent,
  EstimateEventAuthor,
  EstimateEnvelope,
  EstimateScopeModule,
  EstimateLifecyclePhase,
  EstimateFinancialLine,
  EstimateRequirementEntry,
} from '@/sdk/domain/entities/estimate';
import { ApiClient } from '@/sdk/infra/adapters/api-client';

interface EstimateEventAuthorApiData {
  name: string;
  /**
   * The hidden user id and the avatar discriminator. Additive: an older
   * server never carries them, and the mapper backfills `userId` to the
   * empty string and `authorType` to `user` (the no-optional-fields
   * discipline the brief's mapper established).
   */
  userId?: string;
  authorType?: string;
}

interface EstimateRiskApiData {
  level: string;
  note: string;
}

interface EstimateScopeModuleApiData {
  moduleId: string;
  title: string;
  description: string;
  category: string;
  inclusion: string;
  opportunity: boolean;
  risk?: EstimateRiskApiData;
}

interface EstimateLifecyclePhaseApiData {
  name: string;
  durationWeeks: number;
  description: string;
  gateway: string;
}

interface EstimateFinancialLineApiData {
  moduleId: string;
  cadence: string;
  priceCents: number;
  costCents?: number;
}

interface EstimateRequirementEntryApiData {
  sentence: string;
  solutions: string[];
}

interface EstimateApiData {
  id: string;
  tenantId: string;
  projectId: string;
  title: string;
  state: string;
  language: string;
  currency: string;
  createdAt: string;
  methodology: string;
  executiveSummary: string;
  requirements: EstimateRequirementEntryApiData[];
  scope: EstimateScopeModuleApiData[];
  lifecycle: EstimateLifecyclePhaseApiData[];
  financials: EstimateFinancialLineApiData[];
  comments: Array<{
    author: EstimateEventAuthorApiData;
    content: string;
    timestamp: string;
  }>;
}

interface EstimateEventApiData {
  id: string;
  estimateId: string;
  type: string;
  author: EstimateEventAuthorApiData;
  timestamp: string;
  payload: Record<string, any>;
}

interface EstimateEnvelopeApiData {
  id: string;
  tenantId: string;
  projectId: string;
  title: string;
  state: string;
  createdAt: string;
}

export class HttpEstimateRepository implements EstimateRepository {
  private static readonly BASE_PATH = '/v1/estimates';

  constructor(private readonly apiClient: ApiClient) {}

  async appendEvent(params: AppendEstimateEventParams): Promise<Estimate> {
    const body: Record<string, any> = {
      type: params.type,
      payload: params.payload,
    };
    if (params.author !== undefined) {
      body.author = params.author;
    }

    if (params.estimateId) {
      body.estimateId = params.estimateId;
    } else {
      // The creating event: the empty projectId is a valid value (the
      // unlinked estimate), so the check is presence, not truthiness.
      if (params.projectId === undefined) {
        throw new Error('projectId is required when creating an Estimate (the empty string creates an unlinked estimate)');
      }
      body.projectId = params.projectId;
    }

    const data = await this.apiClient.post<EstimateApiData>(`${HttpEstimateRepository.BASE_PATH}/events`, body);
    return this.mapEstimateData(data);
  }

  async getById(id: string): Promise<Estimate> {
    const data = await this.apiClient.get<EstimateApiData>(`${HttpEstimateRepository.BASE_PATH}/${id}`);
    return this.mapEstimateData(data);
  }

  async getEvents(id: string): Promise<EstimateEvent[]> {
    const events = await this.apiClient.get<EstimateEventApiData[]>(`${HttpEstimateRepository.BASE_PATH}/${id}/events`);
    return events.map(e => this.mapEventData(e));
  }

  async list(projectId?: string): Promise<EstimateEnvelope[]> {
    const query = projectId !== undefined ? `?projectId=${encodeURIComponent(projectId)}` : '';
    const envelopes = await this.apiClient.get<EstimateEnvelopeApiData[]>(`${HttpEstimateRepository.BASE_PATH}${query}`);
    return envelopes.map(e => this.mapEnvelopeData(e));
  }

  private mapEstimateData(data: EstimateApiData): Estimate {
    const requirements: EstimateRequirementEntry[] = (data.requirements ?? []).map(entry => ({
      sentence: entry.sentence,
      solutions: entry.solutions ?? [],
    }));
    const scope: EstimateScopeModule[] = (data.scope ?? []).map(module => {
      const mapped: EstimateScopeModule = {
        moduleId: module.moduleId,
        title: module.title,
        description: module.description,
        category: module.category,
        inclusion: module.inclusion as EstimateScopeModule['inclusion'],
        opportunity: module.opportunity,
      };
      if (module.risk !== undefined && module.risk !== null) {
        mapped.risk = { level: module.risk.level as NonNullable<EstimateScopeModule['risk']>['level'], note: module.risk.note };
      }
      return mapped;
    });
    const lifecycle: EstimateLifecyclePhase[] = (data.lifecycle ?? []).map(phase => ({
      name: phase.name,
      durationWeeks: phase.durationWeeks,
      description: phase.description,
      gateway: phase.gateway,
    }));
    const financials: EstimateFinancialLine[] = (data.financials ?? []).map(line => {
      const mapped: EstimateFinancialLine = {
        moduleId: line.moduleId,
        cadence: line.cadence as EstimateFinancialLine['cadence'],
        priceCents: line.priceCents,
      };
      if (line.costCents !== undefined && line.costCents !== null) {
        mapped.costCents = line.costCents;
      }
      return mapped;
    });

    return new Estimate(
      data.id,
      data.tenantId,
      data.projectId,
      data.title,
      data.state as Estimate['state'],
      data.language,
      data.currency,
      data.createdAt,
      data.methodology ?? '',
      data.executiveSummary ?? '',
      requirements,
      scope,
      lifecycle,
      financials,
      (data.comments ?? []).map(c => ({
        author: this.mapAuthorData(c.author),
        content: c.content,
        timestamp: c.timestamp,
      })),
    );
  }

  private mapAuthorData(author: EstimateEventAuthorApiData): EstimateEventAuthor {
    return {
      name: author.name,
      userId: author.userId ?? '',
      authorType: author.authorType === 'agent' ? 'agent' : 'user',
    };
  }

  private mapEventData(e: EstimateEventApiData): EstimateEvent {
    return new EstimateEvent(
      e.id,
      e.estimateId,
      e.type as EstimateEvent['type'],
      this.mapAuthorData(e.author),
      e.timestamp,
      e.payload,
    );
  }

  private mapEnvelopeData(e: EstimateEnvelopeApiData): EstimateEnvelope {
    return {
      id: e.id,
      tenantId: e.tenantId,
      projectId: e.projectId,
      title: e.title,
      state: e.state as EstimateEnvelope['state'],
      createdAt: e.createdAt,
    };
  }
}
