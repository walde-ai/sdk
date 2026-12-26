import { CASE_USER_JSON_SCHEMA } from '@/sdk/domain/entities/case/case-user';
import { formatIssueSentence } from '@/sdk/domain/entities/input-issues';
import { compareJsonSchemas } from '@/sdk/domain/entities/json-schema/compare-json-schemas';
import { type JsonSchemaPart, branchesOf, documentPart, shapeOf } from '@/sdk/domain/entities/json-schema/json-schema-part';
import { type DeclaredTrigger, QueuedTriggerReader, isDeclaredTrigger } from '@/sdk/domain/entities/queued-trigger-reader';
import type { WaldeInputSchema } from '@/sdk/domain/entities/task-input';

import { readConversationTrigger } from './conversation-trigger-reader';
import { type WaldeCaseOpeningMember } from './walde-case-opening';
import type { WorkflowOpeningFieldSource, WorkflowScheduleTriggerSource, WorkflowTriggerSource } from './workflow-source';
import { readWorkflowSchema } from './workflow-schema-reader';
import { isTextPart, recordField } from './workflow-state-recorder';
import { RESERVED_CHANNEL_COMMANDS } from './whatsapp-message';

const NOT_A_LIST = 'triggers must be a list built with WaldeTrigger.schedule(...), WaldeTrigger.event(...), WaldeTrigger.whatsapp(...) and WaldeTrigger.conversation(...).';
const HTTP_TRIGGER = 'A workflow has no http-api trigger. Start it with startExecution, or publish an event from a Cloud API.';

type StateReading = Pick<WorkflowScheduleTriggerSource, 'state' | 'issues'>;

export interface WorkflowTriggersReaderParams {
  /** The state's own schema, of the project's copy of its library. */
  readonly schema: WaldeInputSchema<unknown>;
  /** The fields that the schema declares. */
  readonly fields: ReadonlySet<string>;
  readonly now: () => Date;
}

/**
 * Reads the `triggers` of a workflow into plain data. Every trigger with a
 * problem of its own stays in the list with that problem, for
 * `CompileWorkflow` to list. It runs the state's schema over the static
 * inputs, because only the project has that schema with all its rules.
 */
export class WorkflowTriggersReader {
  constructor(private readonly params: WorkflowTriggersReaderParams) {}

  read(triggers: unknown): readonly WorkflowTriggerSource[] {
    if (!Array.isArray(triggers)) {
      return [{ kind: 'refused', problem: NOT_A_LIST }];
    }
    const rules = new QueuedTriggerReader({ owner: 'workflow', now: this.params.now });
    return triggers.map((entry: unknown) => (isDeclaredTrigger(entry) ? this.readTrigger(entry, rules) : { kind: 'refused', problem: NOT_A_LIST }));
  }

  private readTrigger(entry: DeclaredTrigger, rules: QueuedTriggerReader): WorkflowTriggerSource {
    if (entry.kind === 'schedule') {
      const reading = rules.readSchedule(entry);
      return reading.isErr()
        ? { kind: 'refused', problem: `The workflow ${reading.error.problem}` }
        : { kind: 'schedule', ...reading.value, ...this.stateFrom(reading.value.input ?? {}) };
    }
    if (entry.kind === 'event') {
      const reading = rules.readEvent(entry);
      return reading.isErr()
        ? { kind: 'refused', problem: `The workflow ${reading.error.problem}` }
        : { kind: 'event', id: reading.value.id, name: reading.value.event.name, payload: readWorkflowSchema(reading.value.event.payload, 'output') };
    }
    if (entry.kind === 'whatsapp') {
      return this.readCommand(entry, rules);
    }
    if (entry.kind === 'conversation') {
      return this.readConversation(entry, rules);
    }
    return { kind: 'refused', problem: entry.kind === 'http-api' ? HTTP_TRIGGER : NOT_A_LIST };
  }

  private readCommand(entry: DeclaredTrigger, rules: QueuedTriggerReader): WorkflowTriggerSource {
    const reading = rules.readCommand(entry);
    if (reading.isErr()) {
      return { kind: 'refused', problem: `The workflow ${reading.error.problem}` };
    }
    const command = reading.value;
    return RESERVED_CHANNEL_COMMANDS.includes(command)
      ? { kind: 'refused', problem: `The WhatsApp command "${command}" is reserved. Choose another name.` }
      : { kind: 'whatsapp', id: command };
  }

  private readConversation(entry: DeclaredTrigger, rules: QueuedTriggerReader): WorkflowTriggerSource {
    const id = rules.readConversationId(entry);
    if (id.isErr()) {
      return { kind: 'refused', problem: `The workflow ${id.error.problem}` };
    }
    const reading = readConversationTrigger(id.value, entry);
    return reading.isErr() ? { kind: 'refused', problem: reading.error } : reading.value;
  }

  /** The state a run begins with. A field that the input lacks is no issue here: the check of what a trigger provides names it. */
  private stateFrom(input: Readonly<Record<string, unknown>>): StateReading {
    const provided = Object.fromEntries(Object.entries(input).filter(([name, value]) => value !== undefined && this.params.fields.has(name)));
    const parsed = this.params.schema.safeParse(provided);
    if (parsed.success === true) {
      return { state: parsed.data as Readonly<Record<string, unknown>>, issues: null };
    }
    const issues = (parsed.error?.issues ?? []).filter(({ path }) => path.length !== 1 || Object.hasOwn(provided, String(path[0])));
    return { state: null, issues: issues.length === 0 ? null : formatIssueSentence(issues) };
  }
}

/** Whether a field can name the requester of a case: a text, a `CaseUser`, either of them, or null. */
function isRequesterPart(part: JsonSchemaPart): boolean {
  const branches = branchesOf(part).filter((branch) => {
    const shape = shapeOf(branch);
    return shape.kind !== 'values' || shape.values.some((value) => value !== null);
  });
  const isPerson = (branch: JsonSchemaPart): boolean =>
    shapeOf(branch).kind === 'object' && compareJsonSchemas(branch, documentPart(CASE_USER_JSON_SCHEMA)) !== 'incompatible';
  return branches.length > 0 && branches.every((branch) => isTextPart(branch) || isPerson(branch));
}

const FITS: Readonly<Record<WaldeCaseOpeningMember, (part: JsonSchemaPart) => boolean>> = Object.freeze({
  intent: isTextPart,
  title: isTextPart,
  requester: isRequesterPart,
});

/** The field that a member of `opening` leads to, or why a start could not read it. */
export function readOpeningField(member: WaldeCaseOpeningMember, callback: unknown, state: JsonSchemaPart): WorkflowOpeningFieldSource {
  if (typeof callback !== 'function') {
    return { kind: 'refused' };
  }
  const field = recordField(state, callback as (state: never) => unknown);
  if (field.kind === 'field') {
    return FITS[member](field.part) ? { kind: 'field', path: field.path } : { kind: 'refused' };
  }
  return field.kind === 'fallback' ? { kind: 'fallback', path: field.path } : { kind: 'refused' };
}
