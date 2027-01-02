import type { PoolUserStatus } from '@/sdk/domain/entities/pool-user';
import { isWaldeSiteUserAccountErrorReason, WaldeConfigurationError, WaldeSiteUserAccountError } from '@/sdk/domain/errors';
import type { ISiteUserAccounts } from '@/sdk/domain/ports/out/site-user-accounts';
import type {
  SiteUserCreateResult,
  SiteUserPage,
  SiteUserPoolCreateRepoInput,
  SiteUserPoolGroupRepoInput,
  SiteUserPoolListRepoInput,
  SiteUserPoolRepository,
  SiteUserPoolUpdateRepoInput,
  SiteUserPoolUserRepoInput,
  SiteUserSummary,
} from '@/sdk/domain/ports/out/site-user-pool-repository';
import { ApiClient } from '@/sdk/infra/adapters/api-client';
import { HttpSiteUserAccounts } from '@/sdk/infra/adapters/site-user-accounts/http-site-user-accounts';

import { readIntegrationRefusal } from './integration-refusal';
import { isMissingDeployStatusRoute } from './writer-api-cloud-api-deploy-status-repo';

interface SiteUserV1Wire {
  readonly apiVersion?: string;
  readonly id: string;
  readonly username: string;
  readonly email: string;
  readonly emailVerified: boolean;
  readonly name: string;
  /** Missing from a platform that knows no language of a user. */
  readonly language?: string;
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
    language: wire.language ?? '',
    status: wire.status,
    enabled: wire.enabled,
    attributes: Object.freeze({ ...(wire.attributes ?? {}) }),
    createdAt: wire.createdAt,
    updatedAt: wire.updatedAt,
  });
}

/**
 * HTTP adapter implementing `SiteUserPoolRepository` against
 * `POST /v1/sites/{id}/user-operations`, and `POST /v1/people/site-user-accounts`
 * for the linked accounts of a user.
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
        language: input.language,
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

  async update({ language, name, poolName, siteId, user: { by, value } }: SiteUserPoolUpdateRepoInput): Promise<void> {
    await this.apiClient.post<Record<string, never>>(this.endpoint(siteId), {
      op: 'update',
      data: {
        pool: poolName,
        user: { by, value },
        ...(name === undefined ? {} : { name }),
        ...(language === undefined ? {} : { language }),
      },
    });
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

  linkedAccountsOf({ poolName, siteId, user }: SiteUserPoolUserRepoInput): ISiteUserAccounts {
    return new HttpSiteUserAccounts(async (request) => {
      try {
        return await this.apiClient.post<unknown>('/v1/people/site-user-accounts', { ...request, siteId });
      } catch (error) {
        throw refusalOfAccounts(error);
      }
    }, { pool: poolName, user });
  }
}

/** A refusal with a known `site-user-account/<reason>` as its error, a platform without the route as a sentence, and every other failure as it is. */
function refusalOfAccounts(error: unknown): unknown {
  if (isMissingDeployStatusRoute(error)) {
    return new WaldeConfigurationError('This platform version cannot link accounts to the users of a site.');
  }
  const refusal = readIntegrationRefusal(error, 'site-user-account');
  return refusal === null || !isWaldeSiteUserAccountErrorReason(refusal.reason)
    ? error
    : new WaldeSiteUserAccountError(refusal.reason, refusal.message, { ...refusal.details });
}
