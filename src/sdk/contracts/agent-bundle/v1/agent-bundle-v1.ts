import type { JsonSchemaDocument } from '@/sdk/domain/entities/json-schema/export-json-schema';
import type { SchemaFailureCode } from '@/sdk/domain/entities/parse-with-schema';
import type { WaldeToolRun } from '@/sdk/domain/entities/tool-context';
import type { ToolOutcome } from '@/sdk/domain/entities/tool-outcome';

/** The version of the contract below: the date it was written. */
export const AGENT_BUNDLE_API_VERSION = '2026-12-27';

/** What the host answers of a file. The text of a refusal is written for the model, and a failure of the platform rejects. */
export type AgentBundleFileAnswerV1<TAnswer> =
  | { readonly kind: 'done'; readonly answer: TAnswer }
  | { readonly kind: 'refused'; readonly text: string };

/** The files of the run, as the tools reach them. */
export interface AgentBundleFilesV1 {
  readonly open: (id: string) => Promise<AgentBundleFileAnswerV1<{ readonly name: string; readonly contentType: string; readonly bytes: Uint8Array }>>;
  readonly add: (file: { readonly name: string; readonly contentType: string; readonly bytes: Uint8Array }) => Promise<AgentBundleFileAnswerV1<{ readonly id: string }>>;
}

/** What the host passes beside the input of a call. */
export interface AgentBundleCallV1 {
  readonly run: WaldeToolRun;
  /** Fires when the run is stopped. */
  readonly signal: AbortSignal;
  /**
   * The id of the case that the run belongs to, when it runs a step of a
   * workflow. The tool is not told: `this.context` does not show it. A host
   * from before the member sends none, as every host does for a chat.
   */
  readonly ownCaseId?: string;
  /** A host from before the member sends none, and the tool then has no files. */
  readonly files?: AgentBundleFilesV1;
}

/** How a call ended, and the text the model receives for it. */
export interface AgentBundleToolAnswerV1 {
  readonly kind: ToolOutcome<unknown>['kind'];
  readonly text: string;
}

export interface AgentBundleToolV1 {
  /** The name the model sees. */
  readonly name: string;
  readonly description: string;
  /** JSON Schema, draft 2020-12, without `$schema`. */
  readonly inputSchema: JsonSchemaDocument;
  /** Runs the tool. It never throws for what the tool does. */
  readonly invoke: (input: unknown, call: AgentBundleCallV1) => Promise<AgentBundleToolAnswerV1>;
}

export interface AgentBundleSkillV1 {
  readonly name: string;
  readonly description: string;
  /** The texts by file name: the instructions as `SKILL.md`, and each longer text as `<name>.md`. */
  readonly files: Readonly<Record<string, string>>;
}

/**
 * What the step's own schema makes of a value. Of an `invalid` one, `text`
 * names what is wrong as the model reads it, and can quote the value. `paths`
 * names at most ten fields for a log, with `*` for a name the schema does not
 * have. `failed` is a mistake of the schema, and the run ends with it: its
 * `text` can quote the value too, and `errorName` is the name of what the
 * schema threw, empty when it threw nothing.
 */
export type AgentBundleParseV1 =
  | { readonly kind: 'valid'; readonly value: unknown }
  | { readonly kind: 'invalid'; readonly text: string; readonly paths: readonly string[] }
  | { readonly kind: 'failed'; readonly code: SchemaFailureCode; readonly errorName: string; readonly text: string };

/** The step of a workflow a task runs: what the agent has to reach, and the shape of the result. */
export interface AgentBundleStepV1 {
  /** The name of the step's class file. */
  readonly name: string;
  readonly goal: string;
  /** What the model writes as the result: JSON Schema, draft 2020-12, without `$schema`. */
  readonly outputJsonSchema: JsonSchemaDocument;
  /**
   * Neither parser throws. A host must still tolerate an unhandled rejection
   * after `schema/async`: the promise of an asynchronous refinement stays
   * inside the schema's library, so it can reject once the parser has
   * answered, and Node.js ends a process that does not listen for it.
   */
  readonly parseInput: (input: unknown) => AgentBundleParseV1;
  readonly parseOutput: (output: unknown) => AgentBundleParseV1;
}

/**
 * What the bundle of an agent's task exports as `agentBundle`: the tenant's
 * code and texts, without the harness that runs them. The harness is in
 * Walde's container image, which is newer or older than the bundle, so this
 * object is a versioned contract: a published version never changes, and a
 * host accepts every one.
 */
export interface AgentBundleV1 {
  readonly apiVersion: typeof AGENT_BUNDLE_API_VERSION;
  /** The version of the project's SDK, for the logs. */
  readonly sdkVersion: string;
  readonly taskName: string;
  readonly agent: string;
  readonly profile: string;
  readonly model: string;
  readonly instructions: string;
  readonly tools: readonly AgentBundleToolV1[];
  readonly skills: readonly AgentBundleSkillV1[];
  /** The step of a workflow the task runs; null for a chat. */
  readonly step: AgentBundleStepV1 | null;
}
