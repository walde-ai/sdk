/**
 * The side of a schema that is exported: `input` is what the schema accepts,
 * before its defaults and transforms, and `output` is the value it parses to.
 */
export type JsonSchemaSide = 'input' | 'output';

/**
 * What happens to a part that JSON Schema cannot express: `strict` fails the
 * export with the reason, and `lenient` gives the part an empty schema, which
 * accepts everything, and answers a warning.
 */
export type JsonSchemaExportMode = 'strict' | 'lenient';

/** A JSON Schema document, without its `$schema` member. */
export type JsonSchemaDocument = Readonly<Record<string, unknown>>;

/** Why a schema has no export: its library lacks the interface, or a part of it cannot be expressed. */
export type JsonSchemaExportFailure =
  | { readonly kind: 'no-export' }
  /** `reason` is the schema library's own text. */
  | { readonly kind: 'unrepresentable'; readonly reason: string };

/**
 * The answer of `exportJsonSchema`. `warnings` is empty for a complete
 * export; only the mode `lenient` fills it, with the reason why the export is
 * incomplete.
 */
export type JsonSchemaExport =
  | { readonly kind: 'exported'; readonly schema: JsonSchemaDocument; readonly warnings: readonly string[] }
  | { readonly kind: 'failed'; readonly failure: JsonSchemaExportFailure };

/** The most bytes a tool's exported schema may have, as UTF-8 JSON. */
export const MAX_TOOL_JSON_SCHEMA_BYTES = 65_536;

const JSON_SCHEMA_TARGET = 'draft-2020-12';

type JsonSchemaConverter = (options: {
  readonly target: string;
  readonly libraryOptions: Readonly<Record<string, unknown>>;
}) => unknown;

type ConversionResult =
  | { readonly ok: true; readonly schema: JsonSchemaDocument }
  | { readonly ok: false; readonly reason: string };

function converterOf(schema: unknown, side: JsonSchemaSide): JsonSchemaConverter | null {
  if ((typeof schema !== 'object' && typeof schema !== 'function') || schema === null) {
    return null;
  }
  const standard = (schema as { readonly '~standard'?: { readonly jsonSchema?: Record<string, unknown> } })['~standard'];
  const converter = standard?.jsonSchema?.[side];
  return typeof converter === 'function' ? (converter as JsonSchemaConverter) : null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function convert(converter: JsonSchemaConverter, unrepresentable: 'throw' | 'any'): ConversionResult {
  try {
    const raw = converter({ target: JSON_SCHEMA_TARGET, libraryOptions: { unrepresentable } });
    // The library's document may carry members JSON drops; what is answered is
    // exactly what a manifest or a model would receive.
    const document: unknown = isPlainObject(raw) ? JSON.parse(JSON.stringify(raw)) : raw;
    if (!isPlainObject(document)) {
      return { ok: false, reason: 'the schema library answered no JSON Schema document' };
    }
    const { $schema: _dialect, ...schema } = document;
    return { ok: true, schema: Object.freeze(schema) };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

function exported(schema: JsonSchemaDocument, warnings: readonly string[]): JsonSchemaExport {
  return Object.freeze({ kind: 'exported', schema, warnings: Object.freeze([...warnings]) });
}

function failed(failure: JsonSchemaExportFailure): JsonSchemaExport {
  return Object.freeze({ kind: 'failed', failure: Object.freeze(failure) });
}

/**
 * Exports one side of a schema to JSON Schema draft 2020-12, through the
 * `~standard.jsonSchema` interface of the schema's own library (zod 4.2.0 or
 * later). It never throws: it answers the schema, or why there is none.
 */
export function exportJsonSchema(schema: unknown, side: JsonSchemaSide, mode: JsonSchemaExportMode): JsonSchemaExport {
  const converter = converterOf(schema, side);
  if (converter === null) {
    return failed({ kind: 'no-export' });
  }
  const complete = convert(converter, 'throw');
  if (complete.ok) {
    return exported(complete.schema, []);
  }
  if (mode === 'strict') {
    return failed({ kind: 'unrepresentable', reason: complete.reason });
  }
  if (mode === 'lenient') {
    const open = convert(converter, 'any');
    return open.ok
      ? exported(open.schema, [complete.reason])
      : failed({ kind: 'unrepresentable', reason: open.reason });
  }
  throw new Error(`Unknown JSON Schema export mode: ${String(mode)}`);
}

/** The size of an exported schema as UTF-8 JSON, which `MAX_TOOL_JSON_SCHEMA_BYTES` limits for a tool. */
export function jsonSchemaBytes(schema: JsonSchemaDocument): number {
  return new TextEncoder().encode(JSON.stringify(schema)).length;
}
