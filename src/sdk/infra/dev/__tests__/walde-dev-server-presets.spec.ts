import * as fs from 'fs';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { WaldeDevServer } from '../walde-dev-server';

const ENTITIES_DIR = path.resolve(__dirname, '../../../domain/entities');
const AUTH_PRESET_MODULE = path.resolve(__dirname, '../../../presets/auth/auth-preset.ts');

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

describe('WaldeDevServer presets', () => {
  let rootDir: string;
  let server: WaldeDevServer | null = null;

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-dev-server-presets-'));
    for (const dir of ['tasks', 'stores', 'user-pools', 'presets']) {
      fs.mkdirSync(path.join(rootDir, dir), { recursive: true });
    }
    fs.writeFileSync(
      path.join(rootDir, 'presets', 'auth.ts'),
      [
        `import { WaldeAuthPreset } from ${JSON.stringify(AUTH_PRESET_MODULE)};`,
        'export class Auth extends WaldeAuthPreset {}',
      ].join('\n'),
    );
  });

  afterEach(async () => {
    if (server !== null) {
      await server.stop();
      server = null;
    }
    fs.rmSync(rootDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  function makeServer(port: number): WaldeDevServer {
    return new WaldeDevServer({
      tasksDirectories: [path.join(rootDir, 'tasks')],
      storesDirectory: path.join(rootDir, 'stores'),
      localStoreRoot: path.join(rootDir, '.walde/stores'),
      userPoolsDirectory: path.join(rootDir, 'user-pools'),
      localUserPoolRoot: path.join(rootDir, '.walde/user-pools'),
      environmentFile: path.join(rootDir, '.env.local'),
      port,
    });
  }

  it('mounts the preset API at /_walde/api/auth-me, guarded by the preset pool, and serves the pool locally', async () => {
    const port = await getFreePort();
    server = makeServer(port);
    await server.start();

    const anonymous = await fetch(`http://127.0.0.1:${port}/_walde/api/auth-me`);
    expect(anonymous.status).toBe(401);

    const manifest = await fetch(`http://127.0.0.1:${port}/_walde/manifests/user-pools.json`);
    const body = (await manifest.json()) as { pools?: Record<string, unknown> };
    expect(JSON.stringify(body)).toContain('users');
  });

  it('refuses to start when a pool file declares the preset pool "users" too, naming both files', async () => {
    fs.writeFileSync(
      path.join(rootDir, 'user-pools', 'users.ts'),
      [
        `import { WaldeUserPool } from ${JSON.stringify(path.join(ENTITIES_DIR, 'user-pool.ts'))};`,
        'export class UsersUserPool extends WaldeUserPool {}',
      ].join('\n'),
    );
    const port = await getFreePort();
    server = makeServer(port);
    await expect(server.start()).rejects.toThrow(/both declare the user pool "users"/);
    server = null;
  });
});
