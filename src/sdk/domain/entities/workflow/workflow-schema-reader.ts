import { type JsonSchemaSide, exportJsonSchema } from '@/sdk/domain/entities/json-schema/export-json-schema';
import { objectShapeOfDocument } from '@/sdk/domain/entities/json-schema/json-schema-part';
import { isNoInputSchema } from '@/sdk/domain/entities/task-input';

import type { WorkflowSchemaSource } from './workflow-source';

/** One side of a schema that a workflow meets beside its state: of a step, or of an event. */
export function readWorkflowSchema(schema: unknown, side: JsonSchemaSide): WorkflowSchemaSource {
  if (schema === undefined) {
    return { kind: 'missing' };
  }
  if (side === 'input' && isNoInputSchema(schema)) {
    return { kind: 'none' };
  }
  const result = exportJsonSchema(schema, side, 'lenient');
  if (result.kind === 'failed' || objectShapeOfDocument(result.schema) === null) {
    return { kind: 'not-object' };
  }
  return { kind: 'object', schema: result.schema, isComplete: result.warnings.length === 0 };
}
