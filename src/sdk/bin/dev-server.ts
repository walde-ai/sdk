import * as path from 'path';

import { WaldeDevServer } from '@/sdk/infra/dev/walde-dev-server';

const DEFAULT_PORT = 3001;

function readDirectoryFromArgs(argv: string[], flag: string): string {
  const flagIndex = argv.indexOf(flag);

  if (flagIndex === -1) {
    throw new Error(`Missing required ${flag} argument`);
  }

  const value = argv[flagIndex + 1];
  if (!value || value.startsWith('--')) {
    throw new Error(`Missing value for ${flag}`);
  }

  return path.resolve(value);
}

/** Every value of a flag the command line repeats, as `--tasks-dir` is for the canonical and the legacy directory. */
function readAllDirectoriesFromArgs(argv: string[], flag: string): string[] {
  const values: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] !== flag) {
      continue;
    }
    const value = argv[index + 1];
    if (!value || value.startsWith('--')) {
      throw new Error(`Missing value for ${flag}`);
    }
    values.push(path.resolve(value));
  }
  return values;
}

function readOptionalDirectoryFromArgs(argv: string[], flag: string): string | null {
  const flagIndex = argv.indexOf(flag);
  return flagIndex === -1 ? null : readDirectoryFromArgs(argv, flag);
}

function readPortFromArgs(argv: string[]): number {
  const flagIndex = argv.indexOf('--port');

  if (flagIndex === -1) {
    return DEFAULT_PORT;
  }

  const value = argv[flagIndex + 1];
  if (!value) {
    throw new Error('Missing value for --port');
  }

  const parsed = Number.parseInt(value, 10);
  if (Number.isNaN(parsed)) {
    throw new Error(`Invalid value for --port: ${value}`);
  }

  return parsed;
}

/**
 * Marks the stop before the process ends, so the next start repeats the steps
 * that were running and does not take them for crashed. The watcher sends
 * SIGTERM at every edit, and Ctrl+C sends SIGINT. Nothing waits for a handler.
 */
function endWithTheSignal(server: WaldeDevServer): void {
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => {
      void server.stop();
      process.kill(process.pid, signal);
    });
  }
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  // The task directories: the canonical tasks one and the legacy APIs one,
  // passed as repeated --tasks-dir flags. --apis-dir is the single-directory
  // form earlier callers pass, still accepted.
  const tasksDirectories = readAllDirectoriesFromArgs(argv, '--tasks-dir');
  const legacyApisDirectory = readOptionalDirectoryFromArgs(argv, '--apis-dir');
  if (tasksDirectories.length === 0 && legacyApisDirectory === null) {
    throw new Error('Missing required --tasks-dir or --apis-dir argument');
  }
  // The stores and user-pools directories and their local roots under `.walde/`.
  const storesDirectory = readDirectoryFromArgs(argv, '--stores-dir');
  const localStoreRoot = readDirectoryFromArgs(argv, '--local-store-root');
  const userPoolsDirectory = readDirectoryFromArgs(argv, '--user-pools-dir');
  const localUserPoolRoot = readDirectoryFromArgs(argv, '--local-user-pool-root');
  // The presets directory; `presets` beside the user-pools one when absent.
  // For the integration tests of this repository, which run a build of the SDK that has no engine yet.
  const localEngineFile = readOptionalDirectoryFromArgs(argv, '--local-engine-file') ?? undefined;
  const presetsDirectory = readOptionalDirectoryFromArgs(argv, '--presets-dir') ?? undefined;
  const environmentFile = readDirectoryFromArgs(argv, '--env-file');
  const port = readPortFromArgs(argv);
  const server = new WaldeDevServer(
    legacyApisDirectory !== null && tasksDirectories.length === 0
      ? {
          apisDirectory: legacyApisDirectory,
          storesDirectory,
          localStoreRoot,
          userPoolsDirectory,
          localUserPoolRoot,
          environmentFile,
          port,
        }
      : {
          tasksDirectories,
          storesDirectory,
          localStoreRoot,
          userPoolsDirectory,
          localUserPoolRoot,
          ...(presetsDirectory === undefined ? {} : { presetsDirectory }),
          ...(localEngineFile === undefined ? {} : { localEngineFile }),
          environmentFile,
          port,
        },
  );
  endWithTheSignal(server);
  await server.start();
  console.log(`Walde API server listening on http://localhost:${port}`);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(message);
  process.exit(1);
});
