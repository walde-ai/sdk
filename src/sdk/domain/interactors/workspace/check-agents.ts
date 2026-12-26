import * as path from 'path';

import { type Result, err, ok } from '@/std';
import { WaldeConfigurationError, WaldeError, WaldeUnexpectedError } from '@/sdk/domain/errors';
import { ReadCloudDescriptor } from '@/sdk/domain/interactors/cloud/read-cloud-descriptor';
import type {
  CloudAgentDescriptor,
  CloudAgentProfileDescriptor,
  CloudAgentStepDescriptor,
  CloudAgentStepInput,
  CloudDescriptorFailure,
  ICloudDescriptorRunner,
} from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import type { IScaffoldingRepo } from '@/sdk/domain/ports/out/scaffolding-repo';

import { directSourceFiles } from './direct-source-files';

const CLOUD_SOURCE_PATH = 'dev/cloud/src';

export interface CheckAgentsParams {
  /** Absolute path to the project root (the folder containing walde.json). */
  readonly targetPath: string;
  /** An input that one of the agent steps reads, whose answer is on that step. */
  readonly stepInput?: CloudAgentStepInput;
}

/** The agents of a project, their profiles and the agent steps, each sorted by name, with everything a run would have. */
export interface CheckedAgents {
  readonly agents: readonly CloudAgentDescriptor[];
  readonly profiles: readonly CloudAgentProfileDescriptor[];
  readonly steps: readonly CloudAgentStepDescriptor[];
}

/** The first broken rule as its own message: the push's sentence before it says something that did not happen here. */
function withoutPushPrefix(error: WaldeError): WaldeError {
  const failures = error instanceof WaldeConfigurationError ? error.details?.failures as readonly CloudDescriptorFailure[] | undefined : undefined;
  return failures === undefined || failures.length === 0 ? error : new WaldeConfigurationError(failures[0].message, { failures });
}

/**
 * `CheckAgents` applies every rule of the push to the project's agents and
 * agent steps, and to what they name: their tools, skills and connectors, and
 * the resources the tools are granted. It reads neither the tasks nor the workflows, so a mistake in one
 * does not hide the agents, and it reaches no network. Whether the site offers
 * a model is the deploy's to say.
 */
export class CheckAgents {
  private readonly descriptorReader: ReadCloudDescriptor;

  constructor(
    private readonly scaffoldingRepo: IScaffoldingRepo,
    descriptorRunner: ICloudDescriptorRunner,
  ) {
    this.descriptorReader = new ReadCloudDescriptor(descriptorRunner);
  }

  async execute({ targetPath, stepInput }: CheckAgentsParams): Promise<Result<CheckedAgents, WaldeError>> {
    try {
      const sourceFiles = async (directory: string): Promise<string[]> => {
        const absolute = path.join(targetPath, CLOUD_SOURCE_PATH, directory);
        return directSourceFiles(absolute, await this.scaffoldingRepo.listFiles(absolute));
      };
      const agentFilePaths = await sourceFiles('agents');
      const stepFilePaths = await sourceFiles('steps');
      if (agentFilePaths.length === 0 && stepFilePaths.length === 0) {
        return ok({ agents: [], profiles: [], steps: [] });
      }
      const { agents, agentProfiles, agentSteps } = await this.descriptorReader.execute({
        taskFilePaths: [],
        agentFilePaths,
        stepFilePaths,
        ...(stepInput !== undefined ? { agentStepInput: stepInput } : {}),
        toolFilePaths: await sourceFiles('tools'),
        skillFilePaths: await sourceFiles('skills'),
        connectorFilePaths: await sourceFiles('connectors'),
        storeFilePaths: await sourceFiles('stores'),
        userPoolFilePaths: await sourceFiles('user-pools'),
        presetFilePaths: await sourceFiles('presets'),
        chartFilePaths: await sourceFiles('charts'),
        ledgerFilePaths: await sourceFiles('ledgers'),
        fileFilePaths: await sourceFiles('files'),
        feedFilePaths: await sourceFiles('feeds'),
        storesDirectoryPath: path.join(targetPath, CLOUD_SOURCE_PATH, 'stores'),
      });
      return ok({ agents, profiles: agentProfiles, steps: agentSteps });
    } catch (error) {
      return err(error instanceof WaldeError
        ? withoutPushPrefix(error)
        : new WaldeUnexpectedError('Failed to check the agents', error instanceof Error ? error : new Error(String(error))));
    }
  }
}
