import type { WaldeAgentClass } from './agent';
import type { WaldeAgentProfileClass } from './agent-profile';
import type { WaldeAgentVoice } from './agent-voice';
import type { ConnectorUse } from './connector-use';
import type { WaldeNoteRecipient } from './inbox';
import type { WaldeModelCapability } from './model-capability';
import type { WaldeSkillClass } from './skill';
import type { ListedTool } from './tool-list-reader';
import type { CloudJobRuntimeDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';

/** A skill of an agent, with its tools under the names their files give them. */
export interface AgentSkill {
  /** The name of the skill's file, which the model loads it by. */
  readonly name: string;
  readonly skillClass: WaldeSkillClass;
  readonly tools: readonly ListedTool[];
  /** Who receives the notes of each note tool on its list; `composeAgent` refuses a second one. */
  readonly notes: readonly WaldeNoteRecipient[];
  /** The parts of the built-in viewing of files that its list requires. */
  readonly fileViewing: readonly WaldeModelCapability[];
}

/** An agent as data, without a model or a runtime. */
export interface AgentDefinition {
  /** The name of the agent's file without its extension. */
  readonly name: string;
  readonly agentClass: WaldeAgentClass;
  readonly instructions: string;
  /** The tools of the agent's own list, in its order. */
  readonly tools: readonly ListedTool[];
  /** As in `AgentSkill`, for the agent's own list. */
  readonly notes: readonly WaldeNoteRecipient[];
  /** The parts of the built-in viewing of files that the agent's own list requires. */
  readonly fileViewing: readonly WaldeModelCapability[];
  /** The agent's skills, in the order of its list. */
  readonly skills: readonly AgentSkill[];
  /** The agent's uses of connectors as it declares them; `resolveRunConnectors` names and checks them. */
  readonly connectors: readonly ConnectorUse[];
}

/** A chat with the handle its name gives it. */
export interface AgentChatDefinition {
  readonly name: string;
  readonly description: string;
  readonly handle: string;
  /** The names of the user pools whose users reach the chat, sorted. Absent without one, and always beside `businessName`. */
  readonly userPools?: readonly string[];
  readonly businessName?: string;
}

/** A profile as data. */
export interface AgentProfileDefinition {
  /** The name of the profile's file without its extension. */
  readonly name: string;
  readonly profileClass: WaldeAgentProfileClass;
  /** The name of the agent it runs. */
  readonly agent: string;
  readonly model: string;
  readonly runtime: CloudJobRuntimeDescriptor;
  /** Null for a profile that only the steps of a workflow use. */
  readonly chat: AgentChatDefinition | null;
  /** As the profile declares it, without the defaults. Absent when it declares none. */
  readonly voice?: WaldeAgentVoice;
}
