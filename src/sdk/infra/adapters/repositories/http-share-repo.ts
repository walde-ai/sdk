import { Share, ShareCreationResult, ShareResourceType } from '@/sdk/domain/entities/share';
import { ShareRepository, ShareResourceRef, ShareCreateRef } from '@/sdk/domain/ports/out/share-repository';
import { ApiClient } from '@/sdk/infra/adapters/api-client';

interface ShareAuthorApiData {
  name: string;
  userId: string;
  authorType: string;
}

interface ShareApiData {
  slug: string;
  url: string;
  resourceType: string;
  resourceId: string;
  createdBy: ShareAuthorApiData;
  createdAt: string;
  expiresAt: string;
}

/**
 * The HTTP share repository (the shareable-links spec): one
 * `POST /v1/share-operations` call per operation, the op and the
 * resource reference carried in the body's `data`. `create`
 * additionally carries the agent caller's `author` at the body's top
 * level when supplied — the run-token self-identification the server's
 * author resolver requires.
 */
export class HttpShareRepository implements ShareRepository {
  private static readonly ENDPOINT = '/v1/share-operations';

  constructor(private readonly apiClient: ApiClient) {}

  async create(resource: ShareCreateRef): Promise<ShareCreationResult> {
    const body: Record<string, unknown> = {
      op: 'create',
      data: { resourceType: resource.resourceType, resourceId: resource.resourceId },
    };
    if (resource.author !== undefined) {
      // Top-level, beside `op` and `data`: the lambda hands the whole
      // parsed body to the shared DocumentAuthorResolver, which reads the
      // request data's `author` — the append-event bodies' author shape.
      body.author = resource.author;
    }
    const data = await this.apiClient.post<{ share: ShareApiData; created: boolean }>(
      HttpShareRepository.ENDPOINT,
      body
    );
    return { share: this.mapShareData(data.share), created: data.created };
  }

  async get(resource: ShareResourceRef): Promise<Share> {
    const data = await this.apiClient.post<{ share: ShareApiData }>(
      HttpShareRepository.ENDPOINT,
      { op: 'get', data: { resourceType: resource.resourceType, resourceId: resource.resourceId } }
    );
    return this.mapShareData(data.share);
  }

  async revoke(resource: ShareResourceRef): Promise<{ slug: string }> {
    return await this.apiClient.post<{ slug: string }>(
      HttpShareRepository.ENDPOINT,
      { op: 'revoke', data: { resourceType: resource.resourceType, resourceId: resource.resourceId } }
    );
  }

  private mapShareData(data: ShareApiData): Share {
    return {
      slug: data.slug,
      url: data.url,
      resourceType: data.resourceType as ShareResourceType,
      resourceId: data.resourceId,
      createdBy: {
        name: data.createdBy.name,
        userId: data.createdBy.userId,
        authorType: data.createdBy.authorType === 'agent' ? 'agent' : 'user',
      },
      createdAt: data.createdAt,
      expiresAt: data.expiresAt,
    };
  }
}
