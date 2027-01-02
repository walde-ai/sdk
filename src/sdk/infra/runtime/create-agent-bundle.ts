import {
  AGENT_BUNDLE_API_VERSION,
  type AgentBundleParseV1,
  type AgentBundleSkillV1,
  type AgentBundleStepV1,
  type AgentBundleToolV1,
} from '@/sdk/contracts/agent-bundle/v1/agent-bundle-v1';
import { AGENT_BUNDLE_V2_API_VERSION, type AgentBundle } from '@/sdk/contracts/agent-bundle/v2/agent-bundle-v2';
import type { WaldeAgentClass } from '@/sdk/domain/entities/agent';
import { AgentDefinitionReader } from '@/sdk/domain/entities/agent-definition-reader';
import type { WaldeAgentProfileClass } from '@/sdk/domain/entities/agent-profile';
import type { WaldeAgentStepClass } from '@/sdk/domain/entities/agent-step';
import type { AgentStepDefinition } from '@/sdk/domain/entities/agent-step-definition';
import { AgentStepDefinitionReader } from '@/sdk/domain/entities/agent-step-definition-reader';
import { AGENT_TASK_KIND } from '@/sdk/domain/entities/agent-task-name';
import { bindOwnCase } from '@/sdk/domain/entities/case/own-case';
import { bindTaskOfToolCall } from '@/sdk/domain/entities/case/task-of-tool-call';
import { type ComposedAgentTool, composeAgent } from '@/sdk/domain/entities/composed-agent';
import { formatIssueSentence } from '@/sdk/domain/entities/input-issues';
import type { JsonSchemaDocument } from '@/sdk/domain/entities/json-schema/export-json-schema';
import { maskedIssuePaths } from '@/sdk/domain/entities/json-schema/masked-issue-path';
import { parseWithSchema } from '@/sdk/domain/entities/parse-with-schema';
import type { NamedToolClass } from '@/sdk/domain/entities/skill-definition-reader';
import type { WaldeSkillClass } from '@/sdk/domain/entities/skill';
import { SKILL_DOCUMENT_FILE } from '@/sdk/domain/entities/skill-document';
import type { ITaskLogger } from '@/sdk/domain/entities/task-context';
import type { WaldeInputSchema } from '@/sdk/domain/entities/task-input';
import type { WaldeToolClass } from '@/sdk/domain/entities/tool';
import type { WaldeToolContext } from '@/sdk/domain/entities/tool-context';
import { toolNameOf } from '@/sdk/domain/entities/tool-name';
import { modelTextOf } from '@/sdk/domain/entities/tool-outcome';
import { ToolDefinitionReader } from '@/sdk/domain/entities/tool-definition-reader';
import { WALDE_SDK_VERSION } from '@/sdk/version';

import { HostToolFiles } from './host-tool-files';
import { JsonTaskLogger, taskLogSiteFromEnvironment } from './json-task-logger';
import { ToolRuntime } from './tool-runtime';

/** The kind of trigger the log lines of an agent's tools carry. */
const AGENT_TRIGGER_KIND = 'agent-run';

/** A tool the bundle imports, with the name of its file, from which the model's name for it derives. */
export interface AgentBundleToolSource {
  readonly toolClass: WaldeToolClass;
  readonly fileName: string;
}

/** A skill the bundle imports, with the texts of its `SKILL.md`, which no module can import. */
export interface AgentBundleSkillSource {
  readonly skillClass: WaldeSkillClass;
  readonly name: string;
  readonly description: string;
  /** The instructions, without the header. */
  readonly text: string;
}

/** The agent step a bundle runs, with the tools of the step alone. */
export interface AgentBundleStepSource {
  readonly name: string;
  readonly stepClass: WaldeAgentStepClass;
  readonly tools: readonly AgentBundleToolSource[];
}

export interface CreateAgentBundleParams {
  readonly taskName: string;
  readonly agent: { readonly name: string; readonly agentClass: WaldeAgentClass };
  readonly profile: { readonly name: string; readonly profileClass: WaldeAgentProfileClass };
  /** The tools of the project the agent uses. */
  readonly tools: readonly AgentBundleToolSource[];
  /** The skills of the project the agent uses. */
  readonly skills: readonly AgentBundleSkillSource[];
  /** The step of a workflow the task runs; absent for a chat. */
  readonly step?: AgentBundleStepSource;
}

/** The logger of one call, whose lines carry the run as their execution, the agent, and the tool. */
function loggerOf({ taskName, runId, agent, tool }: { readonly taskName: string; readonly runId: string; readonly agent: string; readonly tool: string }): ITaskLogger {
  return new JsonTaskLogger(
    { execution: { id: runId, taskName, taskKind: AGENT_TASK_KIND }, triggerKind: AGENT_TRIGGER_KIND, agentTool: { agent, tool } },
    undefined,
    taskLogSiteFromEnvironment(),
  );
}

function namesOf(tools: readonly AgentBundleToolSource[]): readonly NamedToolClass[] {
  return tools.map(({ toolClass, fileName }) => ({ toolClass, toolName: toolNameOf(fileName) }));
}

function bundleToolOf(tool: ComposedAgentTool, params: CreateAgentBundleParams): AgentBundleToolV1 {
  const { fileName } = [...params.tools, ...(params.step?.tools ?? [])].find((candidate) => candidate.toolClass === tool.toolClass)!;
  const definition = new ToolDefinitionReader().fromClass(tool.toolClass, `dev/cloud/src/tools/${fileName}.ts`);
  const instance = new tool.toolClass();
  const runtime = new ToolRuntime({ toolName: tool.toolName });
  return Object.freeze({
    name: tool.toolName,
    description: definition.description,
    inputSchema: definition.inputJsonSchema,
    invoke: async (input, { files, ownCaseId, run, signal }) => {
      const context: WaldeToolContext = {
        logger: loggerOf({ taskName: params.taskName, runId: run.id, agent: params.agent.name, tool: tool.toolName }),
        signal,
        run,
        files: new HostToolFiles(files),
      };
      bindTaskOfToolCall(context, params.taskName);
      if (ownCaseId !== undefined) {
        bindOwnCase(context, ownCaseId);
      }
      const outcome = await runtime.invoke(instance, input, context);
      return { kind: outcome.kind, text: modelTextOf(outcome) };
    },
  } satisfies AgentBundleToolV1);
}

function bundleSkillOf({ skillClass, name, description, text }: AgentBundleSkillSource): AgentBundleSkillV1 {
  const files = new skillClass().files.map((file): [string, string] => [`${file.name}.md`, file.text]);
  return Object.freeze({ name, description, files: Object.freeze(Object.fromEntries([[SKILL_DOCUMENT_FILE, text], ...files])) });
}

/** The step's class as data, checked as the push checked it. */
function readStep(step: AgentBundleStepSource, { agent, profile }: CreateAgentBundleParams): AgentStepDefinition {
  return new AgentStepDefinitionReader().fromClass(step.stepClass, {
    filePath: `dev/cloud/src/steps/${step.name}.ts`,
    projectTools: namesOf(step.tools),
    projectProfiles: [{ ...profile, agent: agent.name }],
  });
}

function parserOf(schema: WaldeInputSchema<unknown>, jsonSchema: JsonSchemaDocument): (value: unknown) => AgentBundleParseV1 {
  return (value) => {
    const parsed = parseWithSchema(schema, value);
    return parsed.kind === 'invalid'
      ? { kind: 'invalid', text: formatIssueSentence(parsed.issues), paths: maskedIssuePaths(parsed.issues, jsonSchema) }
      : parsed;
  };
}

function bundleStepOf({ name, goal, inputJsonSchema, outputJsonSchema, stepClass }: AgentStepDefinition): AgentBundleStepV1 {
  const { inputSchema, outputSchema } = new stepClass();
  return Object.freeze({ name, goal, outputJsonSchema, parseInput: parserOf(inputSchema, inputJsonSchema), parseOutput: parserOf(outputSchema, outputJsonSchema) });
}

/**
 * Builds the object the bundle of an agent's task exports. The bundle's
 * generated entry calls it once, when the host loads the module, with the
 * classes the entry imports and the texts it holds as literals. It knows no
 * path of the machine that pushed, so an unchanged agent keeps its hash.
 *
 * An agent that needs nothing of its model is written in the first version of
 * the contract, which says all there is to say about it and which the hosts
 * from before the second one read too.
 */
export function createAgentBundle(params: CreateAgentBundleParams): AgentBundle {
  const definition = new AgentDefinitionReader().fromClass(params.agent.agentClass, {
    filePath: `dev/cloud/src/agents/${params.agent.name}.ts`,
    projectTools: namesOf(params.tools),
    projectSkills: params.skills,
  });
  const step = params.step === undefined ? undefined : readStep(params.step, params);
  const composed = composeAgent(definition, step);
  const content = {
    sdkVersion: WALDE_SDK_VERSION,
    taskName: params.taskName,
    agent: params.agent.name,
    profile: params.profile.name,
    model: new params.profile.profileClass().model,
    instructions: definition.instructions,
    skills: Object.freeze(composed.skills.map(({ skillClass }) => bundleSkillOf(params.skills.find((skill) => skill.skillClass === skillClass)!))),
    step: step === undefined ? null : bundleStepOf(step),
  };
  const tools = composed.tools.map((tool) => ({ tool: bundleToolOf(tool, params), needs: tool.needs, required: tool.isRequired }));
  return composed.modelNeeds.length === 0
    ? Object.freeze({ apiVersion: AGENT_BUNDLE_API_VERSION, ...content, tools: Object.freeze(tools.map(({ tool }) => tool)) })
    : Object.freeze({
      apiVersion: AGENT_BUNDLE_V2_API_VERSION,
      ...content,
      tools: Object.freeze(tools.map(({ tool, needs, required }) => Object.freeze({ ...tool, needs, required }))),
      requiredFileViewing: composed.fileViewing,
    });
}
