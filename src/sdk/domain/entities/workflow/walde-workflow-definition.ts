import type {
  CompiledWorkflow,
  CompiledWorkflowStepMembers,
  CompiledWorkflowWaitStep,
} from './compiled-workflow';
import type { WorkflowCallback, WorkflowHuman } from './workflow-source';

/** The task that a step runs, and the version of its code. */
export interface WaldeWorkflowStepTask {
  readonly name: string;
  readonly version: number;
  /** The longest time between the start of an attempt and its result. */
  readonly resultWithinSeconds: number;
}

/** A task of the project, which also says which version of the step messages it understands, or null when it cannot run as a step. */
type ProjectTask = WaldeWorkflowStepTask & { readonly contract: string | null };

/** The agent that a step runs, with its model profile. */
export interface WaldeWorkflowStepAgent {
  readonly name: string;
  readonly version: number;
  readonly profile: string;
  readonly profileVersion: number;
}

/** A step of a version that a push published. */
export type WaldeWorkflowDefinitionStep =
  | (CompiledWorkflowStepMembers & { readonly kind: 'task'; readonly task: ProjectTask })
  | (CompiledWorkflowStepMembers & { readonly kind: 'callback'; readonly task: ProjectTask; readonly callback: WorkflowCallback })
  | (CompiledWorkflowStepMembers & { readonly kind: 'human'; readonly task: ProjectTask; readonly human: WorkflowHuman })
  | (CompiledWorkflowStepMembers & {
      readonly kind: 'agent';
      readonly task: WaldeWorkflowStepTask;
      readonly agent: WaldeWorkflowStepAgent;
      /** Null for an agent that talks with nobody. */
      readonly conversation: { readonly channel: 'hub' | 'whatsapp' | 'telegram' } | null;
      /** What the agent may call of the connectors. */
      readonly connectorTools: readonly { readonly connector: string; readonly tool: string; readonly task: string; readonly version: number }[];
    })
  | (CompiledWorkflowWaitStep & { readonly forEach: null; readonly timeoutSeconds: null; readonly retry: { readonly kind: 'none' } });

/** What a version of a workflow does: its steps in the order the class declares them, with what leads from one to another. */
export type WaldeWorkflowDefinition = Omit<CompiledWorkflow, 'steps' | 'upgrade'> & {
  readonly steps: readonly WaldeWorkflowDefinitionStep[];
  /** The task that turns a state of an older form into one of this version, or null when there is no older one. */
  readonly upgrade: { readonly task: { readonly name: string; readonly version: number }; readonly contract: string } | null;
};

/** A definition with the version it was asked for. */
export interface WaldeWorkflowVersionDefinition {
  readonly workflow: string;
  readonly version: number;
  readonly definition: WaldeWorkflowDefinition;
}
