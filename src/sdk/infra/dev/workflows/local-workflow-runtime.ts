import { existsSync } from 'fs';
import * as path from 'path';

import { casesNotAvailable } from '@/sdk/domain/entities/case/cases-not-available';
import type { AgentProfileDefinition } from '@/sdk/domain/entities/agent-definition';
import type { WaldeCloudEventEnvelope } from '@/sdk/domain/entities/walde-cloud-event';
import type { StepsOfProject } from '@/sdk/domain/interactors/cloud/read-steps-module';
import { WaldeUsageError } from '@/sdk/domain/errors';
import type { ILocalEngine, LocalEventStart, LocalJsonObject, LocalJsonValue } from '@/sdk/domain/ports/out/local-engine';
import type { LoadedLocalWorkflow } from '@/sdk/infra/dev/local-workflows';
import { WALDE_SDK_VERSION } from '@/sdk/version';

import { LocalEngineLoader } from './local-engine-loader';
import type { LocalStepTask } from './local-step-runner';
import { LocalWorkflowConsole } from './local-workflow-console';
import { LocalWorkflowHost, type LocalWorkflowHostParams } from './local-workflow-host';
import { LOCAL_PROJECT_API_VERSION, LocalWorkflowRoutes } from './local-workflow-routes';

export interface LocalWorkflowRuntimeParams {
  /** The directory of the project, which holds `walde.json`, with every symbolic link resolved. */
  readonly root: string;
  /** `dev/cloud/.walde` of the project. */
  readonly stateFolder: string;
  readonly port: number;
  readonly loader: LocalEngineLoader;
  readonly print: (line: string) => void;
  readonly logRequest: (pathname: string, statusCode: number) => void;
}

/** What the files of the project declare. */
export interface LocalWorkflowProject {
  readonly workflows: readonly LoadedLocalWorkflow[];
  readonly categoryPaths: readonly string[] | null;
  readonly tasks: ReadonlyMap<string, LocalStepTask>;
  readonly steps: StepsOfProject;
  readonly profiles: readonly AgentProfileDefinition[];
  readonly userPools: LocalWorkflowHostParams['userPools'];
}

/**
 * The workflows and cases of the project that a dev server serves. The engine
 * is loaded only for a project that declares a workflow or still has cases,
 * so every other project starts as it did and gets no files.
 */
export class LocalWorkflowRuntime {
  private readonly console: LocalWorkflowConsole;
  private engine: ILocalEngine | null = null;
  private eventNames: readonly string[] = [];

  constructor(private readonly params: LocalWorkflowRuntimeParams) {
    this.console = new LocalWorkflowConsole(params.print);
  }

  /** Whether this copy of the SDK can run what the project declares. */
  get runsWorkflows(): boolean {
    return this.params.loader.isInstalled();
  }

  /** The names of the events that start a workflow. */
  get subscribedEvents(): readonly string[] {
    return this.eventNames;
  }

  /**
   * Reads the cases of the project and says what can be started. Nothing runs
   * before `recover`. A project with a workflow needs the engine, and the
   * loader refuses a copy of the SDK without it.
   */
  open(project: LocalWorkflowProject): void {
    const { loader, port, root, stateFolder } = this.params;
    const compiled = project.workflows.map((workflow) => workflow.compiled);
    const casesFolder = path.join(stateFolder, 'cases');
    if (compiled.length === 0 && (!existsSync(casesFolder) || !loader.isInstalled())) {
      return;
    }
    this.engine = loader.load()(new LocalWorkflowHost({ ...project, root, stateFolder, port, console: this.console }).describe());
    this.eventNames = compiled.flatMap(({ triggers }) => triggers.flatMap((trigger) => (trigger.kind === 'event' ? [trigger.name] : [])));
    this.console.ready(compiled, { summary: this.engine.summary(), casesPath: path.relative(root, casesFolder).split(path.sep).join('/') });
  }

  routes(): LocalWorkflowRoutes {
    const { logRequest, root } = this.params;
    const project = { apiVersion: LOCAL_PROJECT_API_VERSION, root, sdkVersion: WALDE_SDK_VERSION, workflows: this.runsWorkflows };
    return new LocalWorkflowRoutes({ project, engine: this.engine, logRequest });
  }

  /**
   * The engine for the code of the project.
   *
   * @throws WaldeUsageError when this copy of the SDK has none, or the project has no cases
   */
  readonly engineForTasks = (): ILocalEngine => {
    if (this.engine !== null) {
      return this.engine;
    }
    throw this.runsWorkflows
      ? new WaldeUsageError('This project has no workflow, so it has no cases. Only a run of a workflow makes a case.')
      : casesNotAvailable();
  };

  /** Goes on with the runs of the last start. The steps call the server, so it is called when the server listens. */
  async recover(): Promise<void> {
    await this.engine?.recover();
  }

  /** Starts the workflows that subscribe to an event. */
  async deliver(envelope: WaldeCloudEventEnvelope): Promise<readonly LocalEventStart[]> {
    if (this.engine === null) {
      return [];
    }
    const { data, id, op } = envelope;
    return await this.engine.deliverEvent({ name: op, id: id ?? null, data: data as LocalJsonValue, envelope: envelope as unknown as LocalJsonObject });
  }

  /** Fires the signals of the running handlers. The next start runs their steps again. */
  stop(): void {
    this.engine?.stop();
    this.engine = null;
  }
}
