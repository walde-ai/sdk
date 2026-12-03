import { FormatRepository } from '@/sdk/domain/ports/out/format-repository';
import { FieldDefinitionInput, FormatDefinition } from '@/sdk/domain/entities/format-definition';
import { ApiClient } from '@/sdk/infra/adapters/api-client';

interface FormatApiData {
  format: FormatDefinition;
}

interface FormatListApiData {
  formats: FormatDefinition[];
}

/**
 * HTTP adapter for the custom post formats surface over the shared ApiClient.
 *
 * Adds no error wrapping of its own: HTTP failures arrive as WaldeError
 * subclasses from AdminHttpClient.handleHttpError and propagate untouched, so
 * server validation messages (including the delete-protection message naming
 * the referencing posts) reach the futures verbatim.
 */
export class HttpFormatRepository implements FormatRepository {
  private static readonly BASE_PATH = '/v1/projects';

  constructor(private readonly apiClient: ApiClient) {}

  async list(projectId: string): Promise<FormatDefinition[]> {
    const path = `${HttpFormatRepository.BASE_PATH}/${encodeURIComponent(projectId)}/formats`;
    const data = await this.apiClient.get<FormatListApiData>(path);
    return data.formats;
  }

  async create(projectId: string, params: { name: string; fields: FieldDefinitionInput[] }): Promise<FormatDefinition> {
    const path = `${HttpFormatRepository.BASE_PATH}/${encodeURIComponent(projectId)}/formats`;
    const data = await this.apiClient.post<FormatApiData>(path, {
      name: params.name,
      fields: params.fields,
    });
    return data.format;
  }

  async get(projectId: string, params: { formatId: string }): Promise<FormatDefinition> {
    const path = `${HttpFormatRepository.BASE_PATH}/${encodeURIComponent(projectId)}/formats/${encodeURIComponent(params.formatId)}`;
    const data = await this.apiClient.get<FormatApiData>(path);
    return data.format;
  }

  async edit(projectId: string, params: { formatId: string; name: string; fields: FieldDefinitionInput[] }): Promise<FormatDefinition> {
    const path = `${HttpFormatRepository.BASE_PATH}/${encodeURIComponent(projectId)}/formats/${encodeURIComponent(params.formatId)}`;
    const data = await this.apiClient.post<FormatApiData>(path, {
      name: params.name,
      fields: params.fields,
    });
    return data.format;
  }

  async delete(projectId: string, params: { formatId: string }): Promise<void> {
    const path = `${HttpFormatRepository.BASE_PATH}/${encodeURIComponent(projectId)}/formats/${encodeURIComponent(params.formatId)}`;
    await this.apiClient.delete<Record<string, never>>(path);
  }
}
