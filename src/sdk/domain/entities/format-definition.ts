/**
 * One typed field slot of a custom post format, mirroring the four wire
 * attributes the API stores: `name` (a camelCase identifier), `description`
 * (possibly the empty string), `type` (one of the seven user-selectable
 * tokens), and `defaultValue`.
 *
 * Data-only projection with no behavior: the SDK never validates or mutates
 * a field definition — the server owns all semantics.
 */
export interface FieldDefinition {
  name: string;
  description: string;
  type: 'string' | 'text' | 'markdown' | 'date' | 'number' | 'image' | 'file';
  defaultValue: string | number;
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
