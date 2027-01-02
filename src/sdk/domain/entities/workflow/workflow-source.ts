import type { JsonSchemaDocument } from '@/sdk/domain/entities/json-schema/export-json-schema';
import type { DeclaredScheduleTrigger } from '@/sdk/domain/entities/queued-trigger-reader';

import type { WaldeCaseOpeningMember } from './walde-case-opening';
import type { WaldeHumanReplyPart } from './walde-human-step';
import type { WaldeTransitionOutcome } from './walde-transition';
import type { WorkflowUpgradePolicy } from './walde-workflow';
import type { WorkflowConditionPath } from './workflow-condition';
import type { RecordedCondition } from './workflow-state-recorder';

/** One schema of the class a step runs, or that of an event's payload. */
export type WorkflowSchemaSource =
  /** `WaldeInput.none()`: the step reads nothing. */
  | { readonly kind: 'none' }
  /** The class declares no such member. */
  | { readonly kind: 'missing' }
  | { readonly kind: 'not-object' }
  /** `isComplete` is false when part of the schema has no JSON Schema, and is open in `schema`. */
  | { readonly kind: 'object'; readonly schema: JsonSchemaDocument; readonly isComplete: boolean };

/** A setting of a step that stands for a number. */
export interface WorkflowSettingSource {
  /** The number, or null for a value that stands for none. */
  readonly value: number | null;
  /** What the author wrote, as a message shows it. */
  readonly given: string;
}

/** What `retry` was given. */
export type WorkflowRetrySource =
  | { readonly kind: 'not-a-policy' }
  | { readonly kind: 'none' }
  /** `firstDelay` in seconds. */
  | { readonly kind: 'exponential'; readonly retries: WorkflowSettingSource; readonly firstDelay: WorkflowSettingSource };

/** What the workflow can say of every step, a wait included. */
export interface WorkflowStepMark {
  /** Whether the step may run again when a person changes their request. A step without the mark has no member, and so has one of a project whose SDK predates it. */
  readonly repeatsOnChange?: true;
}

/** What the workflow says of a step beside its work. A step without the setting has no member, and so has one of a project whose SDK predates it. */
export interface WorkflowStepSettings extends WorkflowStepMark {
  /** In seconds. */
  readonly timeout?: WorkflowSettingSource;
  readonly retry?: WorkflowRetrySource;
}

/** The field of the state that a callback of a step names. */
export type WorkflowFieldSource =
  | { readonly kind: 'field'; readonly path: WorkflowConditionPath }
  /** The state declares nothing at `path`. */
  | { readonly kind: 'undeclared'; readonly path: WorkflowConditionPath }
  /** The callback answers something else than a field. */
  | { readonly kind: 'refused' };

/** What `collectInto` was given. */
export interface WorkflowCollectSource {
  readonly list: WorkflowFieldSource;
  /** The filter over what the task returns. Without one it always holds. */
  readonly when: RecordedCondition;
}

/** What `forEach` was given, and what becomes of the results. */
export interface WorkflowLoopSource {
  readonly list: WorkflowFieldSource;
  /** Null for a loop whose results the state does not keep. */
  readonly collect: WorkflowCollectSource | null;
}

/** What an entry of `steps` says that names a class of the project, whatever the class extends. */
interface WorkflowClassStepSource extends WorkflowStepSettings {
  readonly key: string;
  /** The task's name; for an agent step, that of the task the push builds from it. */
  readonly task: string;
  readonly input: WorkflowSchemaSource;
  readonly output: WorkflowSchemaSource;
  /** What the step runs over. A step that runs once has no member, and so has one of a project whose SDK predates it. */
  readonly loop?: WorkflowLoopSource;
}

/** One entry of `steps` whose output is what its task or its agent returns. */
export interface WorkflowTaskStepSource extends WorkflowClassStepSource {
  readonly kind: 'task' | 'agent';
  /** Whether its agent talks with a person. A step without a conversation has no member, and so has one of a project whose SDK predates it. */
  readonly hasConversation?: true;
}

/** One entry of `steps` whose output comes from another system. */
export interface WorkflowCallbackStepSource extends WorkflowClassStepSource {
  readonly kind: 'callback';
  readonly callback: WorkflowCallback;
}

/** What a callback step waits for. */
export interface WorkflowCallback {
  /** The JSON Schema of the answer on its input side, by which the platform checks it. */
  readonly outputSchema: JsonSchemaDocument;
}

/** One entry of `steps` whose output is the reply of a person. */
export interface WorkflowHumanStepSource extends WorkflowClassStepSource {
  readonly kind: 'human';
  readonly human: WorkflowHuman;
}

/** How a human step asks, and what becomes of the reply. */
export interface WorkflowHuman {
  /** The JSON Schema of the output on its input side, by which the platform checks what `reply` makes of a reply. */
  readonly outputSchema: JsonSchemaDocument;
  /** Where the person can be asked. */
  readonly channels: readonly 'whatsapp'[];
  /** In the order of the buttons. Empty when the person answers in their own words. */
  readonly choices: readonly WorkflowChoice[];
  /** What fills each field of the output. */
  readonly reply: Readonly<Record<string, WaldeHumanReplyPart>>;
}

/** An answer that a person can choose. The choices are a list and no object, whose names a stored definition sorts. */
export interface WorkflowChoice {
  /** The value of the answer. */
  readonly key: string;
  /** What the button says. */
  readonly label: string;
}

/** What `wait` or `waitUntil` was given. */
export type WorkflowWaitSource =
  /** `duration` in seconds. */
  | { readonly kind: 'duration'; readonly duration: WorkflowSettingSource }
  | { readonly kind: 'until'; readonly time: WorkflowFieldSource };

/** One entry of `steps` that runs nothing. */
export interface WorkflowWaitStepSource extends WorkflowStepMark {
  readonly key: string;
  readonly kind: 'wait';
  readonly wait: WorkflowWaitSource;
}

/** One entry of `steps`. */
export type WorkflowStepSource =
  | { readonly key: string; readonly kind: 'not-a-step' }
  | { readonly key: string; readonly kind: 'unknown-class'; readonly className: string }
  | WorkflowTaskStepSource
  | WorkflowCallbackStepSource
  | WorkflowHumanStepSource
  | WorkflowWaitStepSource;

/** The key of a step a transition names, or null for one that is not in `steps`. */
export type WorkflowStepReference = string | null;

/** What `toEscalate` was given. The type replaces a value that is no text, because JSON does not hold every value. */
export type WorkflowEscalationReason =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'missing' }
  | { readonly kind: 'not-text'; readonly type: string };

export type WorkflowTargetSource =
  | { readonly kind: 'step'; readonly key: WorkflowStepReference }
  | { readonly kind: 'end' }
  | { readonly kind: 'escalate'; readonly reason: WorkflowEscalationReason };

export interface WorkflowRowSource {
  /** Empty for a row of `fromAny()`. */
  readonly from: readonly WorkflowStepReference[];
  /** Whether the row is one of `fromAny()`. A project whose SDK predates the member does not send it and has no such row. */
  readonly isForAny?: boolean;
  /** What must have ended the step. A project whose SDK predates the member does not send it: every row is for a success. */
  readonly on?: WaldeTransitionOutcome;
  readonly target: WorkflowTargetSource;
  readonly condition: RecordedCondition;
}

/** A schedule of `triggers`, and the state its runs begin with. */
export interface WorkflowScheduleTriggerSource extends DeclaredScheduleTrigger {
  readonly kind: 'schedule';
  /** The state with its defaults, as the project's own schema answers it, or null when that schema refuses it. */
  readonly state: Readonly<Record<string, unknown>> | null;
  /** What that schema says of the input, or null when it says nothing or only that a field is missing. */
  readonly issues: string | null;
}

export interface WorkflowEventTriggerSource {
  readonly kind: 'event';
  readonly id: string;
  /** The event's name. */
  readonly name: string;
  /** What a subscriber receives. */
  readonly payload: WorkflowSchemaSource;
}

/** A command of `triggers`. What it delivers is the same for every command. */
export interface WorkflowWhatsAppTriggerSource {
  readonly kind: 'whatsapp';
  /** The command without its slash. */
  readonly id: string;
}

/** What lets Walde's agent start the workflow when a person asks for it. */
export interface WorkflowConversationTriggerSource {
  readonly kind: 'conversation';
  readonly id: string;
  readonly title: string;
  readonly description: string;
  /** The fields that the agent fills, on the input side of their schema. */
  readonly input: JsonSchemaDocument;
  readonly timeZone: string;
  readonly confirm: boolean;
}

/** One entry of `triggers`. `problem` is a whole sentence. */
export type WorkflowTriggerSource =
  | { readonly kind: 'refused'; readonly problem: string }
  | WorkflowScheduleTriggerSource
  | WorkflowEventTriggerSource
  | WorkflowWhatsAppTriggerSource
  | WorkflowConversationTriggerSource;

/** One member of `opening`: the field it leads to, or why it leads to none that a start can read. */
export type WorkflowOpeningFieldSource =
  | { readonly kind: 'field'; readonly path: readonly string[] }
  /** It names the field at `path` and what to take without it, such as `s.subject ?? s.message`. */
  | { readonly kind: 'fallback'; readonly path: readonly string[] }
  /** It names no field, or one of a type that does not fit. */
  | { readonly kind: 'refused' };

/** The members that the workflow declares, and no others. */
export type WorkflowOpeningSource = Readonly<Partial<Record<WaldeCaseOpeningMember, WorkflowOpeningFieldSource>>>;

/** A version class of the workflow. */
export interface WorkflowVersionSource {
  readonly version: string;
  /** The name under which the versions file of the workflow exports the class. */
  readonly exportName: string;
  readonly stateSchema: JsonSchemaDocument;
  /** The steps that have another key in the class above. */
  readonly renamedSteps: Readonly<Record<string, string>>;
}

/**
 * A workflow class as plain data: what the push's child process reads from
 * the class, and `CompileWorkflow` checks outside of it. The file itself is
 * in order; the graph may not be.
 */
export interface WorkflowSource {
  readonly name: string;
  readonly filePath: string;
  readonly upgradePolicy: WorkflowUpgradePolicy;
  /** The category of the cases it opens, or null for none. A project whose SDK predates the member does not send it. */
  readonly defaultCategory?: string | null;
  readonly stateSchema: JsonSchemaDocument;
  readonly steps: readonly WorkflowStepSource[];
  /** The target of each `WaldeTransition.start(...)`. */
  readonly starts: readonly WorkflowStepReference[];
  readonly rows: readonly WorkflowRowSource[];
  /** Empty without `triggers`. A project whose SDK predates the member does not send it and has none. */
  readonly triggers?: readonly WorkflowTriggerSource[];
  /** Empty without `opening`. A project whose SDK predates the member does not send it and has none. */
  readonly opening?: WorkflowOpeningSource;
  /** The newest first, whose state schema is `stateSchema`. Absent for a workflow without version classes, and from a project whose SDK predates them. */
  readonly versions?: readonly WorkflowVersionSource[];
}
