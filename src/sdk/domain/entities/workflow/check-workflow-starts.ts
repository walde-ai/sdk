import { requesterProblem } from '@/sdk/domain/entities/case/requester-problem';
import { compareJsonSchemasWithDefaults } from '@/sdk/domain/entities/json-schema/compare-json-schemas';
import { describeJsonSchemas } from '@/sdk/domain/entities/json-schema/describe-json-schema';
import type { JsonSchemaDocument } from '@/sdk/domain/entities/json-schema/export-json-schema';
import {
  type JsonSchemaObjectShape, type JsonSchemaPart, branchesOf, hasDefault, objectShapeOfDocument, shapeOf,
} from '@/sdk/domain/entities/json-schema/json-schema-part';

import { CONVERSATION_REQUEST_JSON_SCHEMA } from './conversation-request';
import { CASE_OPENING_MEMBERS, type WaldeCaseOpeningMember } from './walde-case-opening';
import { WHATSAPP_MESSAGE_JSON_SCHEMA } from './whatsapp-message';
import { MAX_TRIGGERS_PER_WORKFLOW } from './workflow-limits';
import type {
  WorkflowConversationTriggerSource, WorkflowEventTriggerSource, WorkflowOpeningSource, WorkflowScheduleTriggerSource, WorkflowTriggerSource,
  WorkflowWhatsAppTriggerSource,
} from './workflow-source';

export interface WorkflowStartsInput {
  readonly triggers: readonly WorkflowTriggerSource[];
  readonly opening: WorkflowOpeningSource;
  readonly state: JsonSchemaObjectShape;
  /** Whether a step has `.repeatOnChange()`. */
  readonly repeatsOnChange: boolean;
  /** How a warning names the workflow. */
  readonly label: string;
}

export interface WorkflowStartsReport {
  /** Whole sentences, which refuse the push. */
  readonly problems: readonly string[];
  readonly warnings: readonly string[];
}

const SOUND: WorkflowStartsReport = Object.freeze({ problems: [], warnings: [] });

const FITTING_FIELD: Readonly<Record<WaldeCaseOpeningMember, string>> = Object.freeze({
  intent: 'string',
  title: 'string',
  requester: 'string or CaseUser',
});

function join(reports: readonly WorkflowStartsReport[]): WorkflowStartsReport {
  return { problems: reports.flatMap(({ problems }) => problems), warnings: reports.flatMap(({ warnings }) => warnings) };
}

/** The fields a run cannot begin without: the platform fills in every other one, or leaves it out. */
function neededFields({ required, fields }: JsonSchemaObjectShape): readonly string[] {
  return [...required].filter((name) => {
    const field = fields.get(name);
    return field === undefined || !hasDefault(field);
  });
}

function leftOutWarning(label: string, id: string, field: string): string {
  return `${label}: the trigger "${id}" provides "${field}", which the state does not declare, so it is left out.`;
}

function missingProblem(id: string, field: string): string {
  return `The trigger "${id}" does not provide "${field}", which the state requires and gives no default.`;
}

function valueAt(state: unknown, path: readonly string[]): unknown {
  return path.reduce<unknown>((value, name) => (typeof value === 'object' && value !== null ? (value as Readonly<Record<string, unknown>>)[name] : undefined), state);
}

function checkSchedule({ id, input, state: initial, issues }: WorkflowScheduleTriggerSource, { state, opening, label }: WorkflowStartsInput): WorkflowStartsReport {
  const provided = Object.keys(input ?? {});
  const { requester } = opening;
  const path = requester?.kind === 'field' ? requester.path : null;
  const unusable = path === null ? null : requesterProblem(valueAt(initial, path));
  return {
    problems: [
      ...neededFields(state).filter((field) => !provided.includes(field)).map((field) => missingProblem(id, field)),
      ...(issues === null ? [] : [`The input of the trigger "${id}" does not fit the state: ${issues}.`]),
    ],
    warnings: [
      ...provided.filter((field) => !state.fields.has(field)).map((field) => leftOutWarning(label, id, field)),
      ...(path === null || unusable === null ? [] : [
        `${label}: every start by the trigger "${id}" will be refused, because "${path.join('.')}" names the requester and ${unusable}.`,
      ]),
    ],
  };
}

/** A field that a trigger provides, and what the state declares under its name. */
interface ProvidedField {
  /** The id of the trigger. */
  readonly id: string;
  readonly field: string;
  readonly provided: JsonSchemaPart;
  readonly declared: JsonSchemaPart;
}

function typeProblem({ id, field, provided, declared }: ProvidedField): string {
  const [asProvided, asDeclared] = describeJsonSchemas(provided, declared);
  return `The trigger "${id}" provides "${field}" as ${asProvided}; the state declares it as ${asDeclared}.`;
}

/** Fields of a payload that come from one place. */
interface ProvidedFields {
  readonly shape: Pick<JsonSchemaObjectShape, 'fields' | 'required'>;
  /** Says what is wrong with a field whose type does not fit the state. */
  readonly problemOf: (field: ProvidedField) => string;
  /** Whether the push warns about a field that the state does not declare. */
  readonly undeclaredField: 'warned' | 'silent';
}

interface ProvidedPayload {
  /** The id of the trigger. */
  readonly id: string;
  /** No two of them have a field of the same name. */
  readonly parts: readonly ProvidedFields[];
}

function compareFields(id: string, { shape, problemOf, undeclaredField }: ProvidedFields, { state, label }: WorkflowStartsInput): WorkflowStartsReport {
  return join([...shape.fields].map(([field, part]): WorkflowStartsReport => {
    const declared = state.fields.get(field);
    if (declared === undefined) {
      return undeclaredField === 'silent' ? SOUND : { problems: [], warnings: [leftOutWarning(label, id, field)] };
    }
    const compatibility = compareJsonSchemasWithDefaults(part, declared);
    if (compatibility === 'incompatible') {
      return { problems: [problemOf({ id, field, provided: part, declared })], warnings: [] };
    }
    return compatibility === 'unknown'
      ? { problems: [], warnings: [`${label}: the type of "${field}" provided by the trigger "${id}" could not be checked.`] }
      : SOUND;
  }));
}

function checkPayload({ id, parts }: ProvidedPayload, input: WorkflowStartsInput): WorkflowStartsReport {
  const missing = neededFields(input.state).filter((field) => !parts.some(({ shape }) => shape.required.has(field)));
  return join([
    {
      problems: missing.map((field) => (parts.some(({ shape }) => shape.fields.has(field))
        ? `The trigger "${id}" does not always provide "${field}", which the state requires and gives no default.`
        : missingProblem(id, field))),
      warnings: [],
    },
    ...parts.map((part) => compareFields(id, part, input)),
  ]);
}

function checkEvent({ id, payload }: WorkflowEventTriggerSource, input: WorkflowStartsInput): WorkflowStartsReport {
  const shape = payload.kind === 'object' ? objectShapeOfDocument(payload.schema) : null;
  return shape === null
    ? { problems: [], warnings: [`${input.label}: the payload of the trigger "${id}" is not a z.object({...}), so it could not be checked.`] }
    : checkPayload({ id, parts: [{ shape, problemOf: typeProblem, undeclaredField: 'warned' }] }, input);
}

/** The objects that a part describes: its own, or those of a list. */
function objectsOf(part: JsonSchemaPart, inList: boolean): readonly JsonSchemaObjectShape[] {
  const items = (branch: JsonSchemaPart): readonly JsonSchemaPart[] => {
    const shape = shapeOf(branch);
    return shape.kind === 'array' ? branchesOf(shape.items) : [];
  };
  const parts = inList ? branchesOf(part).flatMap(items) : branchesOf(part);
  return parts.map(shapeOf).filter((shape) => shape.kind === 'object');
}

/** What Walde itself provides is not for the developer to change, so the problem names the members that the state lacks. */
function platformFieldProblem(field: ProvidedField): string {
  const inList = shapeOf(field.provided).kind === 'array';
  const members = objectsOf(field.provided, inList).flatMap(({ fields }) => [...fields.keys()]);
  const objects = objectsOf(field.declared, inList);
  const lacksMembers = objects.length > 0 && objects.every(({ fields, others }) => others === 'refused' && members.some((member) => !fields.has(member)));
  return lacksMembers
    ? `The trigger "${field.id}" provides "${field.field}" with the members ${members.join(', ')}; the state must declare all of them.`
    : typeProblem(field);
}

function objectOf(document: JsonSchemaDocument): JsonSchemaObjectShape {
  const shape = objectShapeOfDocument(document);
  if (shape === null) {
    throw new Error('A trigger passed the checks without an object.');
  }
  return shape;
}

/** The fields that Walde fills in. Every start has the same ones, so a warning about one could never be resolved. */
function platformFields(document: JsonSchemaDocument): ProvidedFields {
  return { shape: objectOf(document), problemOf: platformFieldProblem, undeclaredField: 'silent' };
}

function checkCommand({ id }: WorkflowWhatsAppTriggerSource, input: WorkflowStartsInput): WorkflowStartsReport {
  return checkPayload({ id, parts: [platformFields(WHATSAPP_MESSAGE_JSON_SCHEMA)] }, input);
}

/** The agent fills the fields of `input`, and Walde the others, so no name can be in both. */
function checkConversation({ id, input: declared }: WorkflowConversationTriggerSource, input: WorkflowStartsInput): WorkflowStartsReport {
  const platform = platformFields(CONVERSATION_REQUEST_JSON_SCHEMA);
  const { fields, required } = objectOf(declared);
  const own = new Map([...fields].filter(([field]) => !platform.shape.fields.has(field)));
  return join([
    {
      problems: [...fields.keys()].filter((field) => !own.has(field))
        .map((field) => `The input of the trigger "${id}" declares "${field}", which Walde fills in itself. Rename the field.`),
      warnings: [],
    },
    checkPayload({ id, parts: [{ shape: { fields: own, required }, problemOf: typeProblem, undeclaredField: 'warned' }, platform] }, input),
  ]);
}

/** Why no start could read a member of `opening`, and what to write instead. */
function openingProblems(opening: WorkflowOpeningSource): readonly string[] {
  return CASE_OPENING_MEMBERS.flatMap((member) => {
    const source = opening[member];
    if (source === undefined || source.kind === 'field') {
      return [];
    }
    const rule = `opening.${member} must point to one ${FITTING_FIELD[member]} field of the state, such as s => s.<field>.`;
    if (source.kind === 'refused') {
      return [rule];
    }
    const field = source.path.join('.');
    return [`${rule} It names something else for when "${field}" is missing, and a start reads one field only: give "${field}" a default in the state, or point to a field that is always there.`];
  });
}

function checkTrigger(trigger: WorkflowTriggerSource, input: WorkflowStartsInput): WorkflowStartsReport {
  switch (trigger.kind) {
    case 'refused':
      return { problems: [trigger.problem], warnings: [] };
    case 'schedule':
      return checkSchedule(trigger, input);
    case 'event':
      return checkEvent(trigger, input);
    case 'whatsapp':
      return checkCommand(trigger, input);
    case 'conversation':
      return checkConversation(trigger, input);
  }
}

/** The platform finds the triggers of an event by its name, so a second one would start every run twice. */
function sharedEventProblems(triggers: readonly WorkflowTriggerSource[]): readonly string[] {
  const events = triggers.filter((trigger) => trigger.kind === 'event');
  return events.flatMap((trigger, index) => {
    const first = events.findIndex(({ name }) => name === trigger.name);
    return first === index ? [] : [`The triggers "${events[first].id}" and "${trigger.id}" subscribe to the same event "${trigger.name}".`];
  });
}

/** An agent starts a workflow by its name, so a second trigger would leave open which of the two it means. */
function secondConversationProblems(triggers: readonly WorkflowTriggerSource[]): readonly string[] {
  const [first, ...others] = triggers.filter((trigger) => trigger.kind === 'conversation');
  return others.map(({ id }) => `The triggers "${first.id}" and "${id}" both let an agent start the workflow. Keep one.`);
}

/** Only a conversation can change a request. A refused trigger may have been meant as one, and its own problem says what to do. */
function markProblems({ triggers, repeatsOnChange }: WorkflowStartsInput): readonly string[] {
  return !repeatsOnChange || triggers.some(({ kind }) => kind === 'conversation' || kind === 'refused')
    ? []
    : ['.repeatOnChange() needs a trigger WaldeTrigger.conversation(...), because a person changes a request in a conversation.'];
}

/**
 * What is wrong with the `triggers` and the `opening` of a workflow, and
 * what may be. A trigger must provide every field that a run cannot begin
 * without, each in a type that the state accepts once its defaults are
 * filled in.
 */
export function checkWorkflowStarts(input: WorkflowStartsInput): WorkflowStartsReport {
  const { triggers, opening } = input;
  const count = triggers.length;
  return join([
    { problems: count > MAX_TRIGGERS_PER_WORKFLOW ? [`The workflow declares ${count} triggers, exceeding the limit of ${MAX_TRIGGERS_PER_WORKFLOW}.`] : [], warnings: [] },
    ...triggers.map((trigger) => checkTrigger(trigger, input)),
    { problems: sharedEventProblems(triggers), warnings: [] },
    { problems: secondConversationProblems(triggers), warnings: [] },
    { problems: openingProblems(opening), warnings: [] },
    { problems: markProblems(input), warnings: [] },
  ]);
}
