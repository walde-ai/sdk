import { BriefRepository, AppendBriefEventParams, BriefAssetBytesResult, BriefAssetUploadRequest, BriefAssetUploadTarget } from '@/sdk/domain/ports/out/brief-repository';
import { Brief, BriefEvent, BriefEventAuthor, BriefEnvelope, Mockup, BriefAsset, BriefTodos, TodoItem } from '@/sdk/domain/entities/brief';
import { ApiClient } from '@/sdk/infra/adapters/api-client';

interface MockupApiData {
  name: string;
  friendlyName: string;
  latestVersion: string;
  versionCount: number;
  state: string;
}

interface BriefAssetApiData {
  name: string;
  latestVersion: string;
  versionCount: number;
  contentType: string;
  sizeBytes: number;
  /**
   * The provenance field (which byte source resolved the `assetAdd`).
   * Additive: an older server never carries it, and the mapper backfills
   * `unrecorded`.
   */
  source?: string;
}

interface TodoItemApiData {
  text: string;
  status: string;
}

/**
 * The wire shape of the brief's materialised todo state. The field is
 * additive: older servers never carry it, so every member is optional and
 * the mapper backfills to the empty state.
 */
interface BriefTodosApiData {
  items?: TodoItemApiData[];
  startedAt?: string;
}

interface BriefEventAuthorApiData {
  name: string;
  /**
   * The hidden user id and the avatar discriminator. Additive: an older
   * server never carries them, and the mapper backfills `userId` to the
   * empty string and `authorType` to `user` (the no-optional-fields
   * discipline — the legacy author is always a person's neutral avatar).
   */
  userId?: string;
  authorType?: string;
}

interface BriefApiData {
  id: string;
  projectId: string;
  tenantId: string;
  title: string;
  state: string;
  createdAt: string;
  sections: Record<string, string>;
  comments: Array<{
    author: BriefEventAuthorApiData;
    content: string;
    timestamp: string;
  }>;
  mockups?: MockupApiData[];
  assets?: BriefAssetApiData[];
  tags?: Record<string, string>;
  costEstimates?: Record<string, number>;
  todos?: BriefTodosApiData;
  /**
   * The derived frozen pre-archive state (the brief progress header
   * series). Additive: an older server never carries it, and the mapper
   * backfills to the empty string.
   */
  stateBeforeArchive?: string;
}

interface BriefEventApiData {
  id: string;
  briefId: string;
  type: string;
  author: BriefEventAuthorApiData;
  timestamp: string;
  payload: Record<string, any>;
}

interface BriefEnvelopeApiData {
  id: string;
  projectId: string;
  tenantId: string;
  title: string;
  state: string;
  createdAt: string;
  tags?: Record<string, string>;
}

interface MockupHtmlApiData {
  html: string;
  contentType: string;
}

export class HttpBriefRepository implements BriefRepository {
  private static readonly BASE_PATH = '/v1/briefs';

  constructor(private readonly apiClient: ApiClient) {}

  async appendEvent(params: AppendBriefEventParams): Promise<Brief> {
    const body: Record<string, any> = {
      type: params.type,
      payload: params.payload,
    };
    if (params.author !== undefined) {
      body.author = params.author;
    }

    if (params.briefId) {
      body.briefId = params.briefId;
    } else {
      if (!params.projectId) {
        throw new Error('projectId is required when creating a Brief');
      }
      body.projectId = params.projectId;
    }

    const data = await this.apiClient.post<BriefApiData>(`${HttpBriefRepository.BASE_PATH}/events`, body);
    return this.mapBriefData(data);
  }

  async getById(id: string): Promise<Brief> {
    const data = await this.apiClient.get<BriefApiData>(`${HttpBriefRepository.BASE_PATH}/${id}`);
    return this.mapBriefData(data);
  }

  async getEvents(id: string): Promise<BriefEvent[]> {
    const events = await this.apiClient.get<BriefEventApiData[]>(`${HttpBriefRepository.BASE_PATH}/${id}/events`);
    return events.map(e => this.mapEventData(e));
  }

  async list(projectId?: string): Promise<BriefEnvelope[]> {
    const query = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
    const envelopes = await this.apiClient.get<BriefEnvelopeApiData[]>(`${HttpBriefRepository.BASE_PATH}${query}`);
    return envelopes.map(e => this.mapEnvelopeData(e));
  }

  async getMockupHtml(briefId: string, name: string, version?: string): Promise<string> {
    const query = version ? `?version=${encodeURIComponent(version)}` : '';
    const data = await this.apiClient.get<MockupHtmlApiData>(
      `${HttpBriefRepository.BASE_PATH}/${briefId}/mockups/${encodeURIComponent(name)}${query}`
    );
    return data.html;
  }

  async getAssetBytes(briefId: string, name: string, version?: string): Promise<BriefAssetBytesResult> {
    const query = version ? `?version=${encodeURIComponent(version)}` : '';
    return await this.apiClient.get<BriefAssetBytesResult>(
      `${HttpBriefRepository.BASE_PATH}/${briefId}/assets/${encodeURIComponent(name)}${query}`
    );
  }

  async requestAssetUpload({ briefId, contentType, sizeBytes }: BriefAssetUploadRequest): Promise<BriefAssetUploadTarget> {
    return await this.apiClient.post<BriefAssetUploadTarget>(
      `${HttpBriefRepository.BASE_PATH}/${briefId}/asset-uploads`,
      { contentType, sizeBytes }
    );
  }

  private mapBriefData(data: BriefApiData): Brief {
    const mockups: Mockup[] = (data.mockups ?? []).map(m => ({
      name: m.name,
      friendlyName: m.friendlyName,
      latestVersion: m.latestVersion,
      versionCount: m.versionCount,
      state: m.state as Mockup['state'],
    }));
    const assets: BriefAsset[] = (data.assets ?? []).map(a => ({
      name: a.name,
      latestVersion: a.latestVersion,
      versionCount: a.versionCount,
      contentType: a.contentType,
      sizeBytes: a.sizeBytes,
      source: a.source === 'chatAttachment' || a.source === 'kbObject' || a.source === 'agentUpload' || a.source === 'unrecorded'
        ? a.source
        : 'unrecorded',
    }));
    const todos: BriefTodos = this.mapTodosData(data.todos);
    return new Brief(
      data.id,
      data.projectId,
      data.tenantId,
      data.title,
      data.state as any,
      data.createdAt,
      data.sections,
      data.comments.map(c => ({
        author: this.mapAuthorData(c.author),
        content: c.content,
        timestamp: c.timestamp,
      })),
      mockups,
      assets,
      data.tags ?? {},
      data.costEstimates ?? {},
      todos,
      data.stateBeforeArchive ?? ''
    );
  }

  /**
   * Backfill the author identity from the wire: an absent `userId` or
   * `authorType` (an older server, or a legacy event stored with only the
   * name) reads back as the neutral user author.
   */
  private mapAuthorData(data: BriefEventAuthorApiData): BriefEventAuthor {
    return {
      name: data.name,
      userId: data.userId ?? '',
      authorType: data.authorType === 'agent' ? 'agent' : 'user',
    };
  }

  /**
   * Backfill the materialised todo state from the wire: an absent or partial
   * `todos` value (an older server never carries it) reads back as the empty
   * state — empty `items`, empty-string `startedAt`.
   */
  private mapTodosData(data: BriefTodosApiData | undefined): BriefTodos {
    const items: TodoItem[] = (data?.items ?? []).map(i => ({
      text: i.text,
      status: i.status as TodoItem['status'],
    }));
    return {
      items,
      startedAt: data?.startedAt ?? '',
    };
  }

  private mapEventData(data: BriefEventApiData): BriefEvent {
    return new BriefEvent(
      data.id,
      data.briefId,
      data.type as any,
      this.mapAuthorData(data.author),
      data.timestamp,
      data.payload
    );
  }

  private mapEnvelopeData(data: BriefEnvelopeApiData): BriefEnvelope {
    return {
      id: data.id,
      projectId: data.projectId,
      tenantId: data.tenantId,
      title: data.title,
      state: data.state as any,
      createdAt: data.createdAt,
      tags: data.tags ?? {},
    };
  }
}
