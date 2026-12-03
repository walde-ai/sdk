import { FieldDefinition, FieldDefinitionInput, FormatDefinition } from '@/sdk/domain/entities/format-definition';

/**
 * Port for the custom post formats surface. Backs the
 * `formats({ projectId })` resource on both admin clients and is implemented
 * by {@link HttpFormatRepository}, which calls the project-scoped
 * `/v1/projects/{projectId}/formats` endpoints.
 */
export interface FormatRepository {
  list(projectId: string): Promise<FormatDefinition[]>;

  create(projectId: string, params: { name: string; fields: FieldDefinitionInput[] }): Promise<FormatDefinition>;

  get(projectId: string, params: { formatId: string }): Promise<FormatDefinition>;

  edit(projectId: string, params: { formatId: string; name: string; fields: FieldDefinitionInput[] }): Promise<FormatDefinition>;

  delete(projectId: string, params: { formatId: string }): Promise<void>;
}
