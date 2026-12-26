import { cloudFileError } from './cloud-class-file';
import {
  type JsonSchemaDocument,
  type JsonSchemaExportMode,
  type JsonSchemaSide,
  MAX_TOOL_JSON_SCHEMA_BYTES,
  exportJsonSchema,
  jsonSchemaBytes,
} from './json-schema/export-json-schema';

/** Which schema is read, and what it must be. */
export interface SchemaMember {
  readonly filePath: string;
  /** The member as a refusal names it: `"inputSchema" of tool "get-order"`. */
  readonly subject: string;
  readonly side: JsonSchemaSide;
  readonly isObject: boolean;
}

function readSchemaAs(schema: unknown, mode: JsonSchemaExportMode, { filePath, subject, side, isObject }: SchemaMember): JsonSchemaDocument {
  const result = exportJsonSchema(schema, side, mode);
  if (result.kind === 'failed') {
    if (result.failure.kind === 'no-export') {
      throw cloudFileError(filePath, `${subject} has no JSON Schema export. Use zod 4.2.0 or later.`);
    }
    throw cloudFileError(filePath, `${subject} cannot be exported completely to JSON Schema: ${result.failure.reason}.`);
  }
  if (isObject && result.schema.type !== 'object') {
    throw cloudFileError(filePath, `${subject} must describe an object.`);
  }
  return result.schema;
}

/** A schema the model is given or answers to: its export is complete, and has at most `MAX_TOOL_JSON_SCHEMA_BYTES`. */
export function readModelSchema(schema: unknown, member: SchemaMember): JsonSchemaDocument {
  const document = readSchemaAs(schema, 'strict', member);
  const bytes = jsonSchemaBytes(document);
  if (bytes > MAX_TOOL_JSON_SCHEMA_BYTES) {
    throw cloudFileError(member.filePath, `${member.subject} is ${bytes} bytes as JSON Schema; the limit is ${MAX_TOOL_JSON_SCHEMA_BYTES}.`);
  }
  return document;
}

/** A schema no model sees: a part that JSON Schema cannot express is left open. */
export function readOpenSchema(schema: unknown, member: SchemaMember): JsonSchemaDocument {
  return readSchemaAs(schema, 'lenient', member);
}
