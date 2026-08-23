import * as path from 'path';

import { WaldeDevServer } from '@/sdk/infra/dev/walde-dev-server';

const DEFAULT_PORT = 3001;

function readApisDirFromArgs(argv: string[]): string {
  const flagIndex = argv.indexOf('--apis-dir');

  if (flagIndex === -1) {
    throw new Error('Missing required --apis-dir argument');
  }

  const value = argv[flagIndex + 1];
  if (!value) {
    throw new Error('Missing value for --apis-dir');
  }

  return path.resolve(value);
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

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const apisDirectory = readApisDirFromArgs(argv);
  const port = readPortFromArgs(argv);
  const server = new WaldeDevServer({ apisDirectory, port });
  await server.start();
  console.log(`Walde API server listening on http://localhost:${port}`);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(message);
  process.exit(1);
});
