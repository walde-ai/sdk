import { type JsonSchemaDocument, exportJsonSchema, patternWithLostFlags } from '@/sdk/domain/entities/json-schema/export-json-schema';
import { foldJoins } from '@/sdk/domain/entities/json-schema/fold-joins';
import { objectShapeOfDocument } from '@/sdk/domain/entities/json-schema/json-schema-part';

import { refuseWorkflowFile, withoutPeriod } from './workflow-refusal';
import { versionWithoutObjectSchema } from './workflow-version-chain';

/** Where a state schema is declared. `version` is the name of a version class, or null for the workflow itself. */
export interface StateSchemaPlace {
  readonly filePath: string;
  readonly version: string | null;
}

/** The output side of a state schema as a JSON Schema document. */
export function readStateSchema(schema: unknown, { filePath, version }: StateSchemaPlace): JsonSchemaDocument {
  const declares = version === null ? 'declares' : `declares in the version "${version}"`;
  const result = exportJsonSchema(schema, 'output', 'strict');
  if (result.kind === 'failed' && result.failure.kind === 'unrepresentable') {
    throw refuseWorkflowFile(filePath, `${declares} a stateSchema that cannot be stored as JSON: ${withoutPeriod(result.failure.reason)}. Use strings, numbers, booleans, arrays and objects.`);
  }
  if (result.kind === 'failed' || objectShapeOfDocument(result.schema) === null) {
    throw version === null ? refuseWorkflowFile(filePath, 'declares a stateSchema that is not a z.object({...}).') : versionWithoutObjectSchema(version);
  }
  const pattern = patternWithLostFlags(schema, 'output');
  if (pattern !== null) {
    throw refuseWorkflowFile(filePath, `${declares} a stateSchema with the regular expression ${pattern}, and JSON Schema cannot hold its flags. Write it without the flags i, m, s, v, and y, for example [A-Za-z] for a letter of either case.`);
  }
  // The engine checks each state with this document, so a join has to take the fields of all its sides.
  return foldJoins(result.schema);
}
