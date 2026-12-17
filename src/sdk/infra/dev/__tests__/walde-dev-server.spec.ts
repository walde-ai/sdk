import * as fs from 'fs';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { WaldeDevServer } from '../walde-dev-server';

async function getFreePort(): Promise<number> {
  return await new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address === null || typeof address === 'string') {
        server.close();
        reject(new Error('Failed to allocate port'));
        return;
      }
      const { port } = address;
      server.close(() => resolve(port));
    });
  });
}

describe('WaldeDevServer response headers', () => {
  let rootDir: string;
  let server: WaldeDevServer | null = null;

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-dev-server-unit-'));
    fs.mkdirSync(path.join(rootDir, 'apis'), { recursive: true });
    fs.mkdirSync(path.join(rootDir, 'stores'), { recursive: true });
    fs.mkdirSync(path.join(rootDir, 'user-pools'), { recursive: true });
  });

  afterEach(async () => {
    if (server !== null) {
      await server.stop();
      server = null;
    }
    fs.rmSync(rootDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('sets Cache-Control: no-store on writeJsonResponse answers (404)', async () => {
    const port = await getFreePort();
    server = new WaldeDevServer({
      apisDirectory: path.join(rootDir, 'apis'),
      storesDirectory: path.join(rootDir, 'stores'),
      localStoreRoot: path.join(rootDir, '.walde/stores'),
      userPoolsDirectory: path.join(rootDir, 'user-pools'),
      localUserPoolRoot: path.join(rootDir, '.walde/user-pools'),
      environmentFile: path.join(rootDir, '.env.local'),
      port,
    });
    await server.start();

    const notFound = await fetch(`http://127.0.0.1:${port}/_walde/api/missing-route`);
    expect(notFound.status).toBe(404);
    expect(notFound.headers.get('cache-control')).toBe('no-store');
    expect(notFound.headers.get('content-type')).toContain('application/json');
    expect(notFound.headers.get('access-control-allow-origin')).toBe('*');
  });

  it('refuses to start when an API task takes a route API Gateway reserves, as the push refuses it (#1763)', async () => {
    fs.writeFileSync(
      path.join(rootDir, 'apis', 'ping.ts'),
      'export class Ping { readonly inputSchema = undefined; async handler() { return { revision: 1 }; } }\n',
      'utf8',
    );
    const port = await getFreePort();
    server = new WaldeDevServer({
      apisDirectory: path.join(rootDir, 'apis'),
      storesDirectory: path.join(rootDir, 'stores'),
      localStoreRoot: path.join(rootDir, '.walde/stores'),
      userPoolsDirectory: path.join(rootDir, 'user-pools'),
      localUserPoolRoot: path.join(rootDir, '.walde/user-pools'),
      environmentFile: path.join(rootDir, '.env.local'),
      port,
    });

    await expect(server.start()).rejects.toThrow(/route name "ping" is reserved/);
    server = null;
  });
});
