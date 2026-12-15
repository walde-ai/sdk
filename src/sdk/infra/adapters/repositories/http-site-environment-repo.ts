import { none, some } from '@/std';
import type {
  SiteEnvironment,
  SiteEnvironmentEntry,
  SiteEnvironmentPropagation,
  SiteEnvironmentSize,
} from '@/sdk/domain/entities/site-environment';
import type {
  DeleteSiteEnvironmentValueInput,
  SetSiteEnvironmentValueInput,
  SiteEnvironmentRepository,
} from '@/sdk/domain/ports/out/site-environment-repository';
import { ApiClient } from '@/sdk/infra/adapters/api-client';

interface SiteEnvironmentEntryApiData {
  readonly name: string;
  readonly kind: 'variable' | 'secret';
  readonly required: boolean;
  readonly usedBy: readonly string[];
  readonly configured: boolean;
  readonly value?: string;
  readonly updatedAt: string;
}

interface SiteEnvironmentApiData {
  readonly siteId: string;
  readonly entries: readonly SiteEnvironmentEntryApiData[];
  readonly propagation: SiteEnvironmentPropagation;
  readonly size: SiteEnvironmentSize;
}

function mapEntry(raw: SiteEnvironmentEntryApiData): SiteEnvironmentEntry {
  if (raw.kind === 'variable') {
    const hasValue = raw.configured && typeof raw.value === 'string';
    return {
      name: raw.name,
      kind: 'variable',
      required: raw.required,
      usedBy: [...raw.usedBy],
      configured: raw.configured,
      value: hasValue ? some(raw.value as string) : none(),
      updatedAt: raw.updatedAt,
    };
  }
  return {
    name: raw.name,
    kind: 'secret',
    required: raw.required,
    usedBy: [...raw.usedBy],
    configured: raw.configured,
    updatedAt: raw.updatedAt,
  };
}

function mapEnvironment(raw: SiteEnvironmentApiData): SiteEnvironment {
  return {
    siteId: raw.siteId,
    entries: raw.entries.map(mapEntry),
    propagation: {
      state: raw.propagation.state,
      revision: raw.propagation.revision,
      appliedRevision: raw.propagation.appliedRevision,
      error: raw.propagation.error,
    },
    size: {
      bytes: raw.size.bytes,
      limit: raw.size.limit,
    },
  };
}

function kindPathSegment(kind: 'variable' | 'secret'): 'variables' | 'secrets' {
  return kind === 'secret' ? 'secrets' : 'variables';
}

export class HttpSiteEnvironmentRepository implements SiteEnvironmentRepository {
  constructor(private readonly apiClient: ApiClient) {}

  async get(siteId: string): Promise<SiteEnvironment> {
    const data = await this.apiClient.get<SiteEnvironmentApiData>(
      `/v1/sites/${encodeURIComponent(siteId)}/environment`,
    );
    return mapEnvironment(data);
  }

  async setValue(input: SetSiteEnvironmentValueInput): Promise<SiteEnvironment> {
    const segment = kindPathSegment(input.kind);
    const data = await this.apiClient.post<SiteEnvironmentApiData>(
      `/v1/sites/${encodeURIComponent(input.siteId)}/environment/${segment}/${encodeURIComponent(input.name)}`,
      { value: input.value },
    );
    return mapEnvironment(data);
  }

  async deleteValue(input: DeleteSiteEnvironmentValueInput): Promise<SiteEnvironment> {
    const segment = kindPathSegment(input.kind);
    const data = await this.apiClient.delete<SiteEnvironmentApiData>(
      `/v1/sites/${encodeURIComponent(input.siteId)}/environment/${segment}/${encodeURIComponent(input.name)}`,
    );
    return mapEnvironment(data);
  }

  async propagate(siteId: string): Promise<SiteEnvironment> {
    const data = await this.apiClient.post<SiteEnvironmentApiData>(
      `/v1/sites/${encodeURIComponent(siteId)}/environment/propagate`,
      {},
    );
    return mapEnvironment(data);
  }

  async rotateKey(siteId: string): Promise<SiteEnvironment> {
    const data = await this.apiClient.post<SiteEnvironmentApiData>(
      `/v1/sites/${encodeURIComponent(siteId)}/environment/rotate-key`,
      {},
    );
    return mapEnvironment(data);
  }
}
