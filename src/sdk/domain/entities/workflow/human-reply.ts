import { compareJsonSchemas } from '@/sdk/domain/entities/json-schema/compare-json-schemas';
import type { JsonSchemaDocument } from '@/sdk/domain/entities/json-schema/export-json-schema';
import { type JsonSchemaPart, documentPart, objectShapeOfDocument } from '@/sdk/domain/entities/json-schema/json-schema-part';
import { parseWithSchema } from '@/sdk/domain/entities/parse-with-schema';
import type { WaldeInputSchema } from '@/sdk/domain/entities/task-input';

import type { WaldeHumanReplyPart } from './walde-human-step';
import type { WorkflowChoice, WorkflowHuman } from './workflow-source';

export interface ReadHumanReplyInput extends Pick<WorkflowHuman, 'choices' | 'outputSchema'> {
  /** What the class declares as `reply`, which nobody has checked. */
  readonly declared: unknown;
  /** The schema that `outputSchema` was exported from. */
  readonly schema: WaldeInputSchema<unknown>;
  /** The step, such as `human step "approve-refund"`. */
  readonly label: string;
}

export type ReadHumanReply =
  | { readonly ok: true; readonly reply: WorkflowHuman['reply'] }
  /** `problem` is a whole sentence. */
  | { readonly ok: false; readonly problem: string };

const TEXT: JsonSchemaDocument = Object.freeze({ type: 'string' });

/** The files of a reply, as `WaldeWhatsAppFile` types each of them. */
const FILES: JsonSchemaDocument = Object.freeze({
  type: 'array',
  items: {
    type: 'object',
    properties: { id: TEXT, name: TEXT, contentType: TEXT },
    required: ['id', 'name', 'contentType'],
  },
});

/** Reads what fills each field of the output of a human step, and checks that every field can hold it. */
export function readHumanReply(input: ReadHumanReplyInput): ReadHumanReply {
  const { declared, label, outputSchema } = input;
  const fields = objectShapeOfDocument(outputSchema)?.fields;
  if (fields === undefined) {
    throw new Error(`The outputSchema of the ${label} was read as an object and is none.`);
  }
  const parts = new Map(typeof declared === 'object' && declared !== null ? Object.entries(declared) : []);
  for (const [field, part] of parts) {
    if (!fields.has(field)) {
      return refused(`The reply of the ${label} names "${field}", which outputSchema does not have.`);
    }
    if (!isReplyPart(part)) {
      return refused(`The reply of the ${label} fills "${field}" with ${typeof part === 'string' ? `"${part}"` : String(part)}; use 'answer' or 'files'.`);
    }
  }
  const missing = [...fields.keys()].find((field) => !parts.has(field));
  if (missing !== undefined) {
    return refused(`The ${label} does not say what fills "${missing}"; add it to reply.`);
  }
  const reply = Object.fromEntries(parts) as WorkflowHuman['reply'];
  for (const [field, schema] of fields) {
    const unfit = whatDoesNotFit({ field, schema, part: reply[field] }, { ...input, reply });
    if (unfit !== null) {
      return refused(`The field "${field}" of the ${label} cannot hold ${unfit}.`);
    }
  }
  return { ok: true, reply };
}

function isReplyPart(value: unknown): value is WaldeHumanReplyPart {
  return value === 'answer' || value === 'files';
}

interface FilledField {
  readonly field: string;
  readonly schema: JsonSchemaPart;
  readonly part: WaldeHumanReplyPart;
}

type ReplyContext = Pick<ReadHumanReplyInput, 'choices' | 'schema'> & Pick<WorkflowHuman, 'reply'>;

/** What the field would get and refuses, as the end of a sentence, or null. */
function whatDoesNotFit(filled: FilledField, context: ReplyContext): string | null {
  const { part, schema } = filled;
  if (part === 'files') {
    return isHeldBy(schema, FILES) ? null : 'a list of files';
  }
  if (context.choices.length === 0) {
    return isHeldBy(schema, TEXT) ? null : 'a text';
  }
  const unfit = context.choices.find((choice) => !isChoiceHeldBy(filled, choice, context));
  return unfit === undefined ? null : `the choice "${unfit.key}"`;
}

/** By type and not by the limits on values. A schema that does not tell counts as one that takes it. */
function isHeldBy(field: JsonSchemaPart, value: JsonSchemaDocument): boolean {
  return compareJsonSchemas(documentPart(value), field) !== 'incompatible';
}

/** A choice is known now, so the schema itself says whether its field takes it, limits included. */
function isChoiceHeldBy({ field, schema: fieldSchema }: FilledField, { key }: WorkflowChoice, { reply, schema }: ReplyContext): boolean {
  if (!isHeldBy(fieldSchema, { const: key })) {
    return false;
  }
  const answer = Object.fromEntries(Object.entries(reply).map(([name, part]) => [name, part === 'answer' ? key : []]));
  const parsed = parseWithSchema(schema, answer);
  return parsed.kind !== 'invalid' || !parsed.issues.some(({ path }) => path[0] === field);
}

function refused(problem: string): ReadHumanReply {
  return { ok: false, problem };
}
