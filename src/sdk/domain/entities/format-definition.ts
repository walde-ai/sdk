/**
 * The field-type tokens a custom format's field may carry: the seven scalar
 * types, `select` (a closed list of options), and the two reference types
 * (`reference` holds one content id, `referenceList` many).
 */
export type FieldType = 'string' | 'text' | 'markdown' | 'date' | 'number' | 'image' | 'file' | 'select' | 'reference' | 'referenceList';

/**
 * The default value of a field: a string for most types, a JSON number for
 * `number`, and an array of content ids for `referenceList`.
 */
export type FieldDefaultValue = string | number | string[];

/**
 * One typed field slot of a custom post format as returned by the formats
 * API, mirroring the seven wire attributes the server stores: `name` (the
 * camelCase identifier the server derives from the label), `friendlyName`
 * (the user-authored label), `description` (possibly the empty string),
 * `type` (one of the ten user-selectable tokens), `defaultValue`, and the two
 * authored attributes of the reference and select types — `referenceFormatId`
 * (the target format of a reference field, `''` on every other type) and
 * `options` (the allowed values of a select field, `[]` on every other type).
 *
 * Data-only projection with no behavior: the SDK never validates or mutates
 * a field definition — the server owns all semantics.
 */
export interface FieldDefinition {
  name: string;
  friendlyName: string;
  description: string;
  type: FieldType;
  defaultValue: FieldDefaultValue;
  referenceFormatId: string;
  options: string[];
}

/**
 * The authored shape of one field slot in a create or edit request: the
 * `friendlyName` label (required), the optional `description` (omitting it
 * is equivalent to the empty string), the `type` token, the `defaultValue`,
 * and — on the types that use them — `referenceFormatId` and `options`, both
 * optional everywhere else (an omitted attribute equals the empty value).
 * The `name` identifier is never authored — the server derives it from the
 * label.
 */
export interface FieldDefinitionInput {
  friendlyName: string;
  description?: string;
  type: FieldType;
  defaultValue: FieldDefaultValue;
  referenceFormatId?: string;
  options?: string[];
}

/**
 * A custom post format as returned by the formats API: the opaque
 * server-generated `id`, the owning `projectId`, the display `name`, the
 * ordered field list, and the `createdAt` / `updatedAt` timestamps.
 *
 * A read-only data mirror of the API record in the style of the Knowledge
 * Base entities — deliberately not a class, because the SDK adds no behavior
 * over the wire shape. Distinct from the legacy `Format` entity, the local
 * parts-based validation harness used by the workspace push flow.
 */
export interface FormatDefinition {
  id: string;
  projectId: string;
  name: string;
  fields: FieldDefinition[];
  createdAt: string;
  updatedAt: string;
}
