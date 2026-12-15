import type { PoolUserStatus } from '@/sdk/domain/entities/pool-user';
import type {
  SiteUserCreateResult,
  SiteUserPage,
  SiteUserPoolCreateRepoInput,
  SiteUserPoolGroupRepoInput,
  SiteUserPoolListRepoInput,
  SiteUserPoolRepository,
  SiteUserPoolUserRepoInput,
  SiteUserSummary,
} from '@/sdk/domain/ports/out/site-user-pool-repository';
import { ApiClient } from '@/sdk/infra/adapters/api-client';

interface SiteUserV1Wire {
  readonly apiVersion?: string;
  readonly id: string;
  readonly username: string;
  readonly email: string;
  readonly emailVerified: boolean;
  readonly name: string;
  readonly status: PoolUserStatus;
  readonly enabled: boolean;
  readonly attributes: Record<string, string>;
  readonly createdAt: string;
  readonly updatedAt: string;
}

function mapWireUser(wire: SiteUserV1Wire): SiteUserSummary {
  return Object.freeze({
    id: wire.id,
    username: wire.username,
    email: wire.email,
    emailVerified: wire.emailVerified,
    name: wire.name,
    status: wire.status,
    enabled: wire.enabled,
    attributes: Object.freeze({ ...(wire.attributes ?? {}) }),
    createdAt: wire.createdAt,
    updatedAt: wire.updatedAt,
  });
}

/**
 * HTTP adapter implementing `SiteUserPoolRepository` against
 * `POST /v1/sites/{id}/user-operations`.
 */
export class HttpSiteUserPoolRepo implements SiteUserPoolRepository {
  constructor(private readonly apiClient: ApiClient) {}

  private endpoint(siteId: string): string {
    return `/v1/sites/${encodeURIComponent(siteId)}/user-operations`;
  }

  async create(input: SiteUserPoolCreateRepoInput): Promise<SiteUserCreateResult> {
    const payload = await this.apiClient.post<{
      user: SiteUserV1Wire;
      groups: string[];
    }>(this.endpoint(input.siteId), {
      op: 'create',
      data: {
        pool: input.poolName,
        email: input.email,
        name: input.name,
        attributes: input.attributes,
        groups: [...input.groups],
      },
    });
    return {
      user: mapWireUser(payload.user),
      groups: Object.freeze([...payload.groups]),
    };
  }

  async list(input: SiteUserPoolListRepoInput): Promise<SiteUserPage> {
    const payload = await this.apiClient.post<{
      items: SiteUserV1Wire[];
      nextCursor: string;
    }>(this.endpoint(input.siteId), {
      op: 'list',
      data: {
        pool: input.poolName,
        cursor: input.cursor,
      },
    });
    return {
      items: Object.freeze(payload.items.map(mapWireUser)),
      nextCursor: payload.nextCursor,
    };
  }

  async addGroup(input: SiteUserPoolGroupRepoInput): Promise<void> {
    await this.apiClient.post<Record<string, never>>(this.endpoint(input.siteId), {
      op: 'addGroup',
      data: {
        pool: input.poolName,
        user: { by: input.user.by, value: input.user.value },
        group: input.group,
      },
    });
  }

  async removeGroup(input: SiteUserPoolGroupRepoInput): Promise<void> {
    await this.apiClient.post<Record<string, never>>(this.endpoint(input.siteId), {
      op: 'removeGroup',
      data: {
        pool: input.poolName,
        user: { by: input.user.by, value: input.user.value },
        group: input.group,
      },
    });
  }

  async disable(input: SiteUserPoolUserRepoInput): Promise<void> {
    await this.apiClient.post<Record<string, never>>(this.endpoint(input.siteId), {
      op: 'disable',
      data: {
        pool: input.poolName,
        user: { by: input.user.by, value: input.user.value },
      },
    });
  }

  async enable(input: SiteUserPoolUserRepoInput): Promise<void> {
    await this.apiClient.post<Record<string, never>>(this.endpoint(input.siteId), {
      op: 'enable',
      data: {
        pool: input.poolName,
        user: { by: input.user.by, value: input.user.value },
      },
    });
  }

  async resetPassword(input: SiteUserPoolUserRepoInput): Promise<void> {
    await this.apiClient.post<Record<string, never>>(this.endpoint(input.siteId), {
      op: 'resetPassword',
      data: {
        pool: input.poolName,
        user: { by: input.user.by, value: input.user.value },
      },
    });
  }

  async delete(input: SiteUserPoolUserRepoInput): Promise<void> {
    await this.apiClient.post<Record<string, never>>(this.endpoint(input.siteId), {
      op: 'delete',
      data: {
        pool: input.poolName,
        user: { by: input.user.by, value: input.user.value },
      },
    });
  }
}
