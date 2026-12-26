import { promises as fs } from 'fs';
import path from 'path';

import { AGENT_CONTAINER_ENVIRONMENT } from '@/sdk/domain/entities/agent-container-environment';
import type { AgentBundleLoad, IAgentBundleLoader } from '@/sdk/domain/ports/out/agent-bundle-loader';
import { CONNECTOR_MISUSE_SYMBOL } from '@/sdk/infra/adapters/connector-stub-plugin';
import { runNodeChild } from '@/sdk/infra/adapters/run-node-child';

/** How long the module of one agent may take to load; its container would start no faster. */
export const AGENT_BUNDLE_LOAD_TIMEOUT_MS = 30_000;

const TEMP_DIRECTORY_PREFIX = 'walde-agent-bundle-';

/**
 * Loads the bundle and writes how that went. The first misuse of a connector
 * counts before any error, which may only follow from it. A module may leave a
 * timer or a connection open, so the process leaves instead of waiting.
 */
const LOADER_SOURCE = `
const { writeFileSync } = require('node:fs');
let load;
try {
  if (require('./bundle.js').agentBundle === undefined) {
    throw new Error('Its bundle has no agent.');
  }
  load = { kind: 'loaded' };
} catch (error) {
  load = { kind: 'failed', reason: error instanceof Error ? error.message : String(error) };
}
const misuse = globalThis[Symbol.for('${CONNECTOR_MISUSE_SYMBOL}')];
writeFileSync(__dirname + '/load.json', JSON.stringify(misuse === undefined ? load : { kind: 'connector-misused', reason: misuse }));
process.exit(0);
`;

export interface ChildProcessAgentBundleLoaderParams {
  readonly timeoutMs: number;
  /** The Node binary the child runs with: the one executing the push. */
  readonly nodeExecutablePath: string;
  /** The directory each load creates its own temporary directory under; it must exist. */
  readonly temporaryRootDirectory: string;
}

/** The environment of the container, and nothing of the push, whose shell may hold credentials. Windows starts no process without its root. */
function childEnvironment(): NodeJS.ProcessEnv {
  const { SystemRoot } = process.env;
  return { ...AGENT_CONTAINER_ENVIRONMENT, ...(SystemRoot === undefined ? {} : { SystemRoot }) };
}

/** Loads each bundle in a Node process of its own. */
export class ChildProcessAgentBundleLoader implements IAgentBundleLoader {
  constructor(private readonly params: ChildProcessAgentBundleLoaderParams) {}

  async load(bundle: Uint8Array): Promise<AgentBundleLoad> {
    const { timeoutMs, nodeExecutablePath, temporaryRootDirectory } = this.params;
    const directory = await fs.mkdtemp(path.join(temporaryRootDirectory, TEMP_DIRECTORY_PREFIX));
    try {
      await fs.writeFile(path.join(directory, 'bundle.js'), bundle);
      await fs.writeFile(path.join(directory, 'load.js'), LOADER_SOURCE, 'utf8');
      const outcome = await runNodeChild({ nodeExecutablePath, args: ['load.js'], cwd: directory, env: childEnvironment(), timeoutMs });
      if (outcome.timedOut) {
        return { kind: 'failed', reason: `It did not load within ${timeoutMs / 1000} seconds.` };
      }
      const output = await this.readOutput(directory);
      if (output === null) {
        const end = outcome.exitCode === null ? `was ended by ${String(outcome.signal)}` : `exited with status ${outcome.exitCode}`;
        return { kind: 'failed', reason: `Its process ${end} while it loaded.${outcome.stderrTail === '' ? '' : `\n${outcome.stderrTail}`}` };
      }
      return JSON.parse(output) as AgentBundleLoad;
    } finally {
      await fs.rm(directory, { recursive: true, force: true });
    }
  }

  /** What the child wrote, or null when it ended before. */
  private async readOutput(directory: string): Promise<string | null> {
    try {
      return await fs.readFile(path.join(directory, 'load.json'), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return null;
      }
      throw error;
    }
  }
}
