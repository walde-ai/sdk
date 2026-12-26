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

/**
 * The flags of a regular expression that do not change which texts it
 * matches: `d` and `g` only change what a match reports, and whoever reads a
 * document compiles its patterns with `u`, as JSON Schema recommends.
 */
const HARMLESS_FLAGS = 'dgu';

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

/** The regular expressions of a zod schema, from its own definition and from its checks. */
function patternsOf(zodSchema: unknown): readonly RegExp[] {
  const internals = (zodSchema as { readonly _zod?: { readonly def?: { readonly pattern?: unknown; readonly checks?: readonly unknown[] }; readonly bag?: { readonly patterns?: Iterable<unknown> } } })._zod;
  const checks = (internals?.def?.checks ?? []).map((check) => (check as { readonly _zod?: { readonly def?: { readonly pattern?: unknown } } })._zod?.def?.pattern);
  return [internals?.def?.pattern, ...checks, ...(internals?.bag?.patterns ?? [])].filter((pattern) => pattern instanceof RegExp);
}

/**
 * JSON Schema has no place for the flags of a regular expression, and without
 * them `/^ab$/i` refuses `AB`. Such a pattern is left out, so the exported
 * schema accepts more, and the schema itself decides. zod calls this for each
 * part of a schema.
 */
function withoutFlaggedPatterns({ zodSchema, jsonSchema }: { readonly zodSchema: unknown; readonly jsonSchema: Record<string, unknown> }): void {
  const flagged = new Set(patternsOf(zodSchema).filter(({ flags }) => flags !== '').map(({ source }) => source));
  if (flagged.size === 0) {
    return;
  }
  if (flagged.has(jsonSchema.pattern as string)) {
    delete jsonSchema.pattern;
  }
  if (Array.isArray(jsonSchema.allOf)) {
    const parts = jsonSchema.allOf.filter((part) => !(isPlainObject(part) && flagged.has(part.pattern as string)));
    if (parts.length === 0) {
      delete jsonSchema.allOf;
    } else {
      jsonSchema.allOf = parts;
    }
  }
}

function convert(converter: JsonSchemaConverter, unrepresentable: 'throw' | 'any'): ConversionResult {
  try {
    const raw = converter({ target: JSON_SCHEMA_TARGET, libraryOptions: { unrepresentable, override: withoutFlaggedPatterns } });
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

function memberOf(value: unknown, name: string): unknown {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[name] : undefined;
}

/** A part of a schema as the export goes through it. */
export interface ExportedPart {
  /** The part itself, an object of the schema library. */
  readonly schema: unknown;
  /** What the part is exported as. The library still changes it until the export has ended. */
  readonly document: Readonly<Record<string, unknown>>;
  /** The keywords and names that lead to it in the exported document. */
  readonly path: readonly (string | number)[];
}

/** Shows every part of a schema, also one that JSON Schema cannot express. A schema without an export shows none. */
export function forEachExportedPart(schema: unknown, side: JsonSchemaSide, visit: (part: ExportedPart) => void): void {
  const override = ({ zodSchema, jsonSchema, path }: { readonly zodSchema: unknown; readonly jsonSchema: Record<string, unknown>; readonly path: readonly (string | number)[] }): void => {
    visit({ schema: zodSchema, document: jsonSchema, path });
  };
  converterOf(schema, side)?.({ target: JSON_SCHEMA_TARGET, libraryOptions: { unrepresentable: 'any', override } });
}

/** The regular expressions of one part of a schema: that of its format, and those of its checks. */
function patternsOfPart(part: unknown): readonly RegExp[] {
  const definition = memberOf(memberOf(part, '_zod'), 'def');
  const checks = memberOf(definition, 'checks');
  const checkDefinitions = Array.isArray(checks) ? checks.map((check: unknown) => memberOf(memberOf(check, '_zod'), 'def')) : [];
  return [definition, ...checkDefinitions].map((holder) => memberOf(holder, 'pattern')).filter((pattern) => pattern instanceof RegExp);
}

/**
 * A regular expression of the schema that matches other texts without its
 * flags, as JavaScript writes it, or null when there is none. An export
 * holds the pattern alone and says nothing about the flags it left out.
 */
export function patternWithLostFlags(schema: unknown, side: JsonSchemaSide): string | null {
  const patterns: RegExp[] = [];
  forEachExportedPart(schema, side, (part) => {
    patterns.push(...patternsOfPart(part.schema));
  });
  const changed = patterns.find(({ flags }) => [...flags].some((flag) => !HARMLESS_FLAGS.includes(flag)));
  return changed === undefined ? null : String(changed);
}

/** The size of an exported schema as UTF-8 JSON, which `MAX_TOOL_JSON_SCHEMA_BYTES` limits for a tool. */
export function jsonSchemaBytes(schema: JsonSchemaDocument): number {
  return new TextEncoder().encode(JSON.stringify(schema)).length;
}
