import type { WaldeAgentStepClass } from './agent-step';
import type { ConnectorUse } from './connector-use';
import type { WaldeNoteRecipient } from './inbox';
import type { JsonSchemaDocument } from './json-schema/export-json-schema';
import type { WaldeModelCapability } from './model-capability';
import type { ListedTool } from './tool-list-reader';

/** An agent step as data. */
export interface AgentStepDefinition {
  /** The name of the step's file without its extension. */
  readonly name: string;
  readonly stepClass: WaldeAgentStepClass;
  /** The name of the profile that runs it. */
  readonly profile: string;
  /** The name of the profile's agent. */
  readonly agent: string;
  readonly goal: string;
  /** The tools of the step alone, in the order of its list. */
  readonly tools: readonly ListedTool[];
  /** As in `AgentSkill`, for the step's own list. */
  readonly notes: readonly WaldeNoteRecipient[];
  /** The parts of the built-in viewing of files that the step's own list requires. */
  readonly fileViewing: readonly WaldeModelCapability[];
  /** The step's own uses of connectors as it declares them; `resolveRunConnectors` names and checks them. */
  readonly connectors: readonly ConnectorUse[];
  /** The input side of `inputSchema`, which may leave a part open. */
  readonly inputJsonSchema: JsonSchemaDocument;
  /** The input side of `outputSchema`: what the model writes, before the schema's defaults and transforms. */
  readonly outputJsonSchema: JsonSchemaDocument;
}
