import { KnowledgeBaseRepository } from '@/sdk/domain/ports/out/knowledge-base-repository';
import {
  KnowledgeBaseAsset,
  KnowledgeBaseAssetBytes,
  KnowledgeBaseFetchResult,
  KnowledgeBaseFolderItem,
  KnowledgeBaseMatch,
  KnowledgeBaseAttachmentUpload,
  KnowledgeBaseAttachmentDownload,
  KnowledgeBaseAttachmentSplit,
  KnowledgeBaseAttachmentView,
  KnowledgeBaseAttachmentViewRequest,
  KnowledgeBaseStructure,
  KnowledgeBaseThingVersion,
  KnowledgeBaseWriteItem,
  KnowledgeBaseWriteResult,
} from '@/sdk/domain/entities/knowledge-base';
import { ApiClient } from '@/sdk/infra/adapters/api-client';

interface SearchApiData {
  matches: KnowledgeBaseMatch[];
}

interface ItemsApiData {
  items: KnowledgeBaseFolderItem[];
}

interface RemoveApiData {
  removed: KnowledgeBaseThingVersion;
}

interface AssetsApiData {
  assets: KnowledgeBaseAsset[];
}

/**
 * HTTP adapter for the Knowledge Base read and write paths.
 */
export class HttpKnowledgeBaseRepository implements KnowledgeBaseRepository {
  private static readonly BASE_PATH = '/v1/projects';

  constructor(private readonly apiClient: ApiClient) {}

  async search(projectId: string, params: { query: string; limit: number }): Promise<KnowledgeBaseMatch[]> {
    const path = `${HttpKnowledgeBaseRepository.BASE_PATH}/${encodeURIComponent(projectId)}/kb/search`;
    const data = await this.apiClient.post<SearchApiData>(path, {
      query: params.query,
      limit: params.limit,
    });
    return data.matches;
  }

  async fetch(projectId: string, params: { id: string; version?: string; chatId?: string }): Promise<KnowledgeBaseFetchResult> {
    const path = `${HttpKnowledgeBaseRepository.BASE_PATH}/${encodeURIComponent(projectId)}/kb/fetch`;
    const body: Record<string, unknown> = { id: params.id };
    if (params.version !== undefined) {
      body.version = params.version;
    }
    if (params.chatId !== undefined) {
      body.chatId = params.chatId;
    }
    return await this.apiClient.post<KnowledgeBaseFetchResult>(path, body);
  }

  async structure(projectId: string): Promise<KnowledgeBaseStructure> {
    const path = `${HttpKnowledgeBaseRepository.BASE_PATH}/${encodeURIComponent(projectId)}/kb/read`;
    return await this.apiClient.post<KnowledgeBaseStructure>(path, { op: 'structure' });
  }

  async items(projectId: string, params: { path: string; kind: string }): Promise<KnowledgeBaseFolderItem[]> {
    const path = `${HttpKnowledgeBaseRepository.BASE_PATH}/${encodeURIComponent(projectId)}/kb/read`;
    const data = await this.apiClient.post<ItemsApiData>(path, {
      op: 'items',
      path: params.path,
      kind: params.kind,
    });
    return data.items;
  }

  async add(projectId: string, params: {
    version: number;
    id?: string;
    item: KnowledgeBaseWriteItem;
    path: string;
    kind: string;
    name: string;
    description: string;
    labels: string[];
    embed: boolean;
    siteId?: string;
  }): Promise<KnowledgeBaseWriteResult> {
    const path = `${HttpKnowledgeBaseRepository.BASE_PATH}/${encodeURIComponent(projectId)}/kb/write`;
    return await this.apiClient.post<KnowledgeBaseWriteResult>(path, {
      op: 'add',
      version: params.version,
      id: params.id,
      item: params.item,
      path: params.path,
      kind: params.kind,
      name: params.name,
      description: params.description,
      labels: params.labels,
      embed: params.embed,
      siteId: params.siteId,
    });
  }

  async remove(projectId: string, params: { id: string }): Promise<KnowledgeBaseThingVersion> {
    const path = `${HttpKnowledgeBaseRepository.BASE_PATH}/${encodeURIComponent(projectId)}/kb/write`;
    const data = await this.apiClient.post<RemoveApiData>(path, { op: 'remove', id: params.id });
    return data.removed;
  }

  async requestAttachmentUpload(projectId: string, params: { chatId: string; fileName: string; contentType: string; sizeBytes?: number }): Promise<KnowledgeBaseAttachmentUpload> {
    const path = `${HttpKnowledgeBaseRepository.BASE_PATH}/${encodeURIComponent(projectId)}/attachments/upload`;
    return await this.apiClient.post<KnowledgeBaseAttachmentUpload>(path, {
      chatId: params.chatId,
      fileName: params.fileName,
      contentType: params.contentType,
      ...(params.sizeBytes === undefined ? {} : { sizeBytes: params.sizeBytes }),
    });
  }

  async listAssets(projectId: string): Promise<KnowledgeBaseAsset[]> {
    const path = `${HttpKnowledgeBaseRepository.BASE_PATH}/${encodeURIComponent(projectId)}/kb/assets`;
    const data = await this.apiClient.post<AssetsApiData>(path, {});
    return data.assets;
  }

  async fetchAssetBytes(projectId: string, params: { id: string; version?: number }): Promise<KnowledgeBaseAssetBytes> {
    const path = `${HttpKnowledgeBaseRepository.BASE_PATH}/${encodeURIComponent(projectId)}/kb/asset-bytes`;
    return await this.apiClient.post<KnowledgeBaseAssetBytes>(path, {
      id: params.id,
      version: params.version,
    });
  }

  async downloadChatAttachment(projectId: string, params: { chatId: string; refKey: string }): Promise<KnowledgeBaseAttachmentDownload> {
    const path = `${HttpKnowledgeBaseRepository.BASE_PATH}/${encodeURIComponent(projectId)}/attachments/download`;
    return await this.apiClient.post<KnowledgeBaseAttachmentDownload>(path, {
      chatId: params.chatId,
      refKey: params.refKey,
    });
  }

  async splitChatAttachment(projectId: string, params: { chatId: string; refKey: string; tileSide: number; overlapPercent: number }): Promise<KnowledgeBaseAttachmentSplit> {
    const path = `${HttpKnowledgeBaseRepository.BASE_PATH}/${encodeURIComponent(projectId)}/attachments/split`;
    return await this.apiClient.post<KnowledgeBaseAttachmentSplit>(path, {
      chatId: params.chatId,
      refKey: params.refKey,
      tileSide: params.tileSide,
      overlapPercent: params.overlapPercent,
    });
  }

  async viewChatAttachment(projectId: string, request: KnowledgeBaseAttachmentViewRequest): Promise<KnowledgeBaseAttachmentView | null> {
    const path = `${HttpKnowledgeBaseRepository.BASE_PATH}/${encodeURIComponent(projectId)}/attachments/split`;
    const answer = await this.apiClient.post<KnowledgeBaseAttachmentSplit | ({ kind: 'view' } & KnowledgeBaseAttachmentView)>(path, { ...request, accepts: ['view'] });
    if (answer.kind !== 'view') {
      return null;
    }
    const { header, next, parts, sections } = answer;
    return { header, parts, sections, next };
  }
}
