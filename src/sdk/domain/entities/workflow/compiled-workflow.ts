import type { WORKFLOW_UPGRADE_API_VERSION } from '@/sdk/contracts/workflow-upgrade/v1/workflow-upgrade-v1';
import type { JsonSchemaDocument } from '@/sdk/domain/entities/json-schema/export-json-schema';
import type { WaldeScheduleSpec } from '@/sdk/domain/entities/schedule-spec';

import type { WaldeCaseOpeningMember } from './walde-case-opening';
import type { WaldeTransitionOutcome } from './walde-transition';
import type { WorkflowUpgradePolicy } from './walde-workflow';
import type { WorkflowConditionNode, WorkflowConditionPath } from './workflow-condition';
import type { WorkflowCallback, WorkflowHuman } from './workflow-source';

/** The version of the definition's format, which every definition carries as its first member. */
export const WORKFLOW_DEFINITION_API_VERSION = '2027-01-10';

/** A field that a step receives as input. */
export interface CompiledWorkflowRead {
  readonly field: string;
  /** Whether the step's input schema requires it. */
  readonly required: boolean;
  /** The field of the state or of the item with the same name, or the whole item. A step that runs once reads the state alone. */
  readonly source: 'state' | 'item-field' | 'item';
}

/** The results of a loop that the state keeps. */
export interface CompiledWorkflowCollection {
  /** The field of the state whose list gets an element for each result. */
  readonly field: string;
  /** The fields of the output that an element has. */
  readonly fields: readonly string[];
  /** The filter over the output. `always` keeps every result. */
  readonly when: WorkflowConditionNode;
}

/** The list of the state whose items a step runs for, one after another. */
export interface CompiledWorkflowLoop {
  readonly path: WorkflowConditionPath;
  readonly collect: CompiledWorkflowCollection | null;
}

export type CompiledWorkflowTarget =
  | { readonly kind: 'step'; readonly key: string }
  | { readonly kind: 'end' }
  | { readonly kind: 'escalate'; readonly reason: string };

/** One row that leaves a step. Of the rows for one outcome, the first whose condition holds is taken; the last one always holds. */
export interface CompiledWorkflowRoute {
  /** What ended the step. A failure and a timeout count once no attempt follows. */
  readonly on: WaldeTransitionOutcome;
  readonly when: WorkflowConditionNode;
  readonly target: CompiledWorkflowTarget;
}

/** Whether another attempt follows one that failed. */
export type CompiledWorkflowRetry =
  | { readonly kind: 'none' }
  /** `retries` counts the attempts after the first. */
  | { readonly kind: 'exponential'; readonly retries: number; readonly firstDelaySeconds: number };

/** What runs in a step. */
export type CompiledWorkflowWork =
  /** `agent` for an agent step, whose agent and profile the platform adds. */
  | { readonly kind: 'task' | 'agent' }
  /** The task asks another system, whose answer is the output of the step. */
  | { readonly kind: 'callback'; readonly callback: WorkflowCallback }
  /** The task writes a question for a person, whose reply is the output of the step. */
  | { readonly kind: 'human'; readonly human: WorkflowHuman };

/** What ends a wait. */
export type CompiledWorkflowWait =
  /** The time since the run reached the step. */
  | { readonly kind: 'duration'; readonly seconds: number }
  /** The time that the state holds at `path` when the run reaches the step. */
  | { readonly kind: 'until'; readonly path: WorkflowConditionPath };

/** What the steps of every kind have. */
export interface CompiledWorkflowStepMembers {
  readonly key: string;
  readonly reads: readonly CompiledWorkflowRead[];
  /** The output fields the state declares. None for a loop, which only collects. */
  readonly writes: readonly string[];
  /** Null for a step that runs once. */
  readonly forEach: CompiledWorkflowLoop | null;
  /** How long one attempt may take, or null when what the step runs alone limits it. */
  readonly timeoutSeconds: number | null;
  readonly retry: CompiledWorkflowRetry;
  /** Whether the step may run again when a person changes their request. */
  readonly repeatsOnChange: boolean;
  /** Those for a success first, then those for a failure and for a timeout. */
  readonly routes: readonly CompiledWorkflowRoute[];
}

/** A step that runs a task. */
export type CompiledWorkflowWorkStep = CompiledWorkflowWork & CompiledWorkflowStepMembers & {
  /** The task that runs. The platform adds its version when it publishes the workflow. */
  readonly task: { readonly name: string };
};

/** A step that only waits. It has no task, and says of everything else that there is none. */
export interface CompiledWorkflowWaitStep extends CompiledWorkflowStepMembers {
  readonly kind: 'wait';
  readonly wait: CompiledWorkflowWait;
}

export type CompiledWorkflowStep = CompiledWorkflowWorkStep | CompiledWorkflowWaitStep;

/** A request in a conversation with Walde's agent. */
export interface CompiledWorkflowConversationTrigger {
  readonly id: string;
  readonly kind: 'conversation';
  /** What a person reads. */
  readonly title: string;
  /** What the agent compares with a message. */
  readonly description: string;
  /** The JSON Schema of what the agent fills in. */
  readonly input: JsonSchemaDocument;
  /** The IANA name of the time zone that a time of the person is meant in. */
  readonly timeZone: string;
  /** Whether the person must say yes before the run starts. */
  readonly confirm: boolean;
}

/** What starts a run without a request. */
export type CompiledWorkflowTrigger =
  /** `input` fills the state of every run the schedule starts. */
  | { readonly id: string; readonly kind: 'schedule'; readonly schedule: WaldeScheduleSpec; readonly input: Readonly<Record<string, unknown>> | null }
  /** `name` is the event's. */
  | { readonly id: string; readonly kind: 'event'; readonly name: string }
  /** `id` is the command, without its slash. */
  | { readonly id: string; readonly kind: 'whatsapp' }
  | CompiledWorkflowConversationTrigger;

/** The path of the field behind each member of `opening`, or null for a member the workflow leaves out. */
export type CompiledWorkflowOpening = Readonly<Record<WaldeCaseOpeningMember, readonly string[] | null>>;

/** One form that the state of the workflow has, or had. */
export interface CompiledWorkflowVersion {
  /** The name of the version class, or null for a workflow without any. */
  readonly version: string | null;
  /** The hash of the state schema of this form, by `hashStateSchema`. */
  readonly stateSchemaHash: string;
  /** The steps that have another key in the form above. */
  readonly renamedSteps: Readonly<Record<string, string>>;
}

/** A workflow as the manifest carries it: the definition, before the platform names the version of each task. */
export interface CompiledWorkflow {
  readonly apiVersion: typeof WORKFLOW_DEFINITION_API_VERSION;
  readonly name: string;
  readonly upgradePolicy: WorkflowUpgradePolicy;
  /** The category of the cases it opens, one the manifest declares, or null for none. */
  readonly defaultCategory: string | null;
  /** The JSON Schema of the state, its output side. */
  readonly stateSchema: JsonSchemaDocument;
  readonly startStep: string;
  /** In the order the class declares them. */
  readonly steps: readonly CompiledWorkflowStep[];
  /** Sorted by id. */
  readonly triggers: readonly CompiledWorkflowTrigger[];
  readonly opening: CompiledWorkflowOpening;
  /** The name of the form that the state has now, that of the first entry of `versionChain`. */
  readonly versionClass: string | null;
  /** The newest first, never empty. */
  readonly versionChain: readonly CompiledWorkflowVersion[];
  /** The task that turns a state of an older form into one of today, or null when there is no older one. */
  readonly upgrade: {
    readonly task: { readonly name: string };
    /** The version of the messages that the task understands. */
    readonly contract: typeof WORKFLOW_UPGRADE_API_VERSION;
  } | null;
}
