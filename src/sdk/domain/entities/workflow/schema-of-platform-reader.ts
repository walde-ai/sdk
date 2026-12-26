import { type JsonSchemaDocument, type JsonSchemaSide, exportJsonSchema, patternWithLostFlags } from '@/sdk/domain/entities/json-schema/export-json-schema';
import { objectShapeOfDocument } from '@/sdk/domain/entities/json-schema/json-schema-part';
import { placeOfChangedValue, placeOfDroppedFields } from '@/sdk/domain/entities/json-schema/lost-in-export';
import { isRawRequestSchema } from '@/sdk/domain/entities/raw-request';
import { isNoInputSchema } from '@/sdk/domain/entities/task-input';
import { type Result, err, ok } from '@/std';

const NOT_AN_OBJECT = 'is not an object.';

/**
 * The input side of a schema whose values the platform checks itself, because
 * no code of the project runs when they arrive. It has this export alone, so
 * what the export cannot say is refused. `checked` is the word for the value,
 * such as `callback`. A problem is the rest of a sentence about the schema.
 */
export function readSchemaOfPlatform(schema: unknown, checked: string): Result<JsonSchemaDocument, string> {
  if (isNoInputSchema(schema) || isRawRequestSchema(schema)) {
    return err(NOT_AN_OBJECT);
  }
  const problem = problemOfExport(schema, checked);
  if (problem !== null) {
    return err(problem);
  }
  const document = exportedSide(schema, 'input', checked);
  if (document.isErr()) {
    return document;
  }
  // A transform that a schema library other than zod makes shows here alone.
  const output = exportedSide(schema, 'output', checked);
  if (output.isErr()) {
    return output;
  }
  return [document.value, output.value].some((side) => objectShapeOfDocument(side) === null) ? err(NOT_AN_OBJECT) : document;
}

/** What the schema does and its export does not say, or null. The export itself succeeds. */
function problemOfExport(schema: unknown, checked: string): string | null {
  const changed = placeOfChangedValue(schema);
  if (changed !== null) {
    return notAsJsonSchema(`a transform or a pipe changes ${changed === '' ? 'the value' : `"${changed}"`}`, checked);
  }
  const pattern = patternWithLostFlags(schema, 'input');
  if (pattern !== null) {
    return `has the regular expression ${pattern}, and JSON Schema cannot hold its flags. Write it without the flags i, m, s, v, and y, for example [A-Za-z] for a letter of either case.`;
  }
  const dropped = placeOfDroppedFields(schema);
  return dropped === null ? null : `combines${dropped === '' ? '' : `, at "${dropped}",`} an object with one that accepts extra fields (z.looseObject or .catchall). `
    + 'Walde would drop those extra fields. Write one z.object({...}), or one z.looseObject({...}) to keep every field.';
}

function exportedSide(schema: unknown, side: JsonSchemaSide, checked: string): Result<JsonSchemaDocument, string> {
  const result = exportJsonSchema(schema, side, 'strict');
  if (result.kind === 'exported') {
    return ok(result.schema);
  }
  return err(result.failure.kind === 'no-export' ? 'has no JSON Schema export. Use zod 4.2.0 or later.' : notAsJsonSchema(result.failure.reason, checked));
}

function notAsJsonSchema(reason: string, checked: string): string {
  return `cannot be written as JSON Schema: ${reason.trimEnd().replace(/\.$/, '')}. `
    + `Walde checks the ${checked} itself, so transforms and dates are not possible; use z.iso.datetime() for a time.`;
}
