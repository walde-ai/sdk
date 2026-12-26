import type { CloudTaskRuntimeDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import { stepTaskNameOf } from '@/sdk/domain/entities/agent-task-name';
import type { AgentProfileDefinition } from '@/sdk/domain/entities/agent-definition';
import { renderIssuePath } from '@/sdk/domain/entities/input-issues';
import { parseWithSchema } from '@/sdk/domain/entities/parse-with-schema';
import type { WaldeInputSchema } from '@/sdk/domain/entities/task-input';
import type { WaldeUserPoolClass } from '@/sdk/domain/entities/user-pool';
import { CONVERSATION_REQUEST_JSON_SCHEMA } from '@/sdk/domain/entities/workflow/conversation-request';
import { WHATSAPP_MESSAGE_JSON_SCHEMA } from '@/sdk/domain/entities/workflow/whatsapp-message';
import type { AgentStepOfProject, StepsOfProject } from '@/sdk/domain/interactors/cloud/read-steps-module';
import type { ILocalEngineHost, LocalAgentFacts, LocalJsonObject, LocalTaskFacts } from '@/sdk/domain/ports/out/local-engine';
import type { StepInvocationV1 } from '@/sdk/contracts/workflow-step/v1/step-invocation-v1';
import { LOCAL_ACCOUNT_ID, LOCAL_SITE_ID } from '@/sdk/infra/dev/local-trigger-record';
import type { LoadedLocalWorkflow } from '@/sdk/infra/dev/local-workflows';
import { createWorkflowUpgradeHandler } from '@/sdk/infra/runtime/workflow-upgrade-handler';

import { agentResultWithinSecondsOf, resultWithinSecondsOf } from './local-task-limits';
import { LocalStepRunner, type LocalStepTask } from './local-step-runner';
import type { LocalWorkflowConsole } from './local-workflow-console';

/** The one person who acts locally. */
export const LOCAL_DEVELOPER = Object.freeze({ userId: 'local-developer', name: 'Local developer' });

export interface LocalWorkflowHostParams {
  /** The directory of the project, which holds `walde.json`. */
  readonly root: string;
  /** `dev/cloud/.walde` of the project. */
  readonly stateFolder: string;
  readonly port: number;
  readonly workflows: readonly LoadedLocalWorkflow[];
  readonly categoryPaths: readonly string[] | null;
  /** The tasks of the project's files, by name. */
  readonly tasks: ReadonlyMap<string, LocalStepTask>;
  readonly steps: StepsOfProject;
  readonly profiles: readonly AgentProfileDefinition[];
  readonly userPools: ReadonlyMap<string, { readonly poolClass: WaldeUserPoolClass; readonly hasUser: (userId: string) => Promise<boolean> }>;
  readonly console: Pick<LocalWorkflowConsole, 'tell' | 'tellRefusedStart' | 'log'>;
}

/** What the engine reads and calls of the project that `walde dev` serves. */
export class LocalWorkflowHost {
  constructor(private readonly params: LocalWorkflowHostParams) {}

  describe(): ILocalEngineHost {
    const { categoryPaths, console: lines, port, root, stateFolder, userPools, workflows } = this.params;
    const tasks = this.tasksOfSteps();
    const agents = new Map(this.params.steps.agentSteps.map((step) => [stepTaskNameOf(step.definition.name), this.agentFactsOf(step)]));
    const runner = new LocalStepRunner({ userPools: [...userPools.values()].map(({ poolClass }) => poolClass) });
    const upgrades = new Map(workflows.map(({ compiled: { name }, versions }) => [name, versions]));
    return {
      ...{ root, stateFolder, port, categoryPaths },
      origin: `http://localhost:${port}`,
      processId: process.pid,
      site: { tenantId: LOCAL_ACCOUNT_ID, siteId: LOCAL_SITE_ID, name: LOCAL_SITE_ID },
      user: LOCAL_DEVELOPER,
      workflows: workflows.map(({ compiled, versionsText }) => ({ compiled, versionsText })),
      whatsAppMessageSchema: WHATSAPP_MESSAGE_JSON_SCHEMA as LocalJsonObject,
      conversationRequestSchema: CONVERSATION_REQUEST_JSON_SCHEMA as LocalJsonObject,
      now: () => Date.now(),
      taskOf: (name): LocalTaskFacts | null => {
        const task = tasks.get(name);
        return agents.get(name) ?? (task === undefined ? null : { resultWithinSeconds: resultWithinSecondsOf(task.runtime), agent: null });
      },
      hasPool: (pool) => userPools.has(pool),
      hasPoolUser: async ({ pool, userId }) => (await userPools.get(pool)?.hasUser(userId)) ?? false,
      runStep: async (message, signal) => {
        const invocation = message as StepInvocationV1;
        const task = tasks.get(invocation.task.name);
        return task === undefined
          ? { kind: 'crashed', message: `the project has no task "${invocation.task.name}"` }
          : await runner.run({ task, invocation, signal });
      },
      upgrade: async (message) => {
        const { workflow } = message as { readonly workflow: string };
        return await createWorkflowUpgradeHandler({ workflow, versions: upgrades.get(workflow) ?? [] }).handle(message);
      },
      tell: (fact) => lines.tell(fact),
      tellRefusedStart: (refused) => lines.tellRefusedStart(refused),
      log: (entry) => lines.log(entry),
    };
  }

  private tasksOfSteps(): ReadonlyMap<string, LocalStepTask> {
    const { steps: { callbackSteps, humanSteps }, tasks } = this.params;
    return new Map([
      ...tasks,
      ...callbackSteps.map(({ definition: { name, stepClass }, task: { runtime } }) => [name, waitingStep(stepClass, runtime)] as const),
      ...humanSteps.map(({ definition: { name, stepClass }, task: { runtime } }) => [name, waitingStep(stepClass, runtime)] as const),
    ]);
  }

  private agentFactsOf({ definition: { goal, profile, stepClass } }: AgentStepOfProject): LocalTaskFacts {
    const { timeoutSeconds } = this.params.profiles.find(({ name }) => name === profile)!.runtime;
    const step = new stepClass();
    const agent: LocalAgentFacts = {
      ...{ goal, timeoutSeconds, conversation: null },
      issuesOfInput: (input) => issuesOf(step.inputSchema, input),
      issuesOfOutput: (output) => issuesOf(step.outputSchema, output),
    };
    return { resultWithinSeconds: agentResultWithinSecondsOf(timeoutSeconds), agent };
  }
}

function waitingStep(stepClass: unknown, runtime: CloudTaskRuntimeDescriptor): LocalStepTask {
  return { taskConstructor: stepClass as LocalStepTask['taskConstructor'], defaultTaskKind: 'task', runtime };
}

function issuesOf(schema: WaldeInputSchema<unknown>, value: unknown): readonly string[] {
  const parsed = parseWithSchema(schema, value);
  switch (parsed.kind) {
    case 'valid':
      return [];
    case 'invalid':
      return parsed.issues.map((issue) => `${renderIssuePath(issue)}: ${issue.message}`);
    case 'failed':
      return [parsed.text];
  }
}
