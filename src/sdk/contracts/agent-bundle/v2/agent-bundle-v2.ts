import type { AgentBundleToolV1, AgentBundleV1 } from '@/sdk/contracts/agent-bundle/v1/agent-bundle-v1';
import type { WaldeModelCapability } from '@/sdk/domain/entities/model-capability';

/** The version of the contract below: a date after that of the version before. */
export const AGENT_BUNDLE_V2_API_VERSION = '2026-12-28';

export interface AgentBundleToolV2 extends AgentBundleToolV1 {
  /** What the model must be able to perceive for the tool to be of use. */
  readonly needs: readonly WaldeModelCapability[];
  /** Whether the agent cannot run without the tool. A host leaves out any other tool whose needs the model lacks. */
  readonly required: boolean;
}

/** `AgentBundleV1` with what the agent needs of its model. */
export interface AgentBundleV2 extends Omit<AgentBundleV1, 'apiVersion' | 'tools'> {
  readonly apiVersion: typeof AGENT_BUNDLE_V2_API_VERSION;
  readonly tools: readonly AgentBundleToolV2[];
  /** The parts of the built-in viewing of files that the agent cannot run without. */
  readonly requiredFileViewing: readonly WaldeModelCapability[];
}

/** Every published version. A host reads each of them. */
export type AgentBundle = AgentBundleV1 | AgentBundleV2;
