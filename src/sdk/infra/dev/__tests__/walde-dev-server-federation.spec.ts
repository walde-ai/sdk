import * as fs from 'fs';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { WaldeDevServer } from '../walde-dev-server';

const ENTITIES_DIR = path.resolve(__dirname, '../../../domain/entities');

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

describe('WaldeDevServer local user-pools manifest federation', () => {
  let rootDir: string;
  let server: WaldeDevServer | null = null;

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-dev-server-federation-'));
    for (const dir of ['apis', 'stores', 'user-pools']) {
      fs.mkdirSync(path.join(rootDir, dir), { recursive: true });
    }
    fs.writeFileSync(
      path.join(rootDir, 'user-pools', 'members.ts'),
      [
        `import { WaldeIdentityProvider } from ${JSON.stringify(path.join(ENTITIES_DIR, 'identity-provider.ts'))};`,
        `import { WaldeUserPool } from ${JSON.stringify(path.join(ENTITIES_DIR, 'user-pool.ts'))};`,
        'export class MembersUserPool extends WaldeUserPool {',
        '  static readonly selfSignUp = true;',
        '  static readonly default = true;',
        "  static readonly identityProviders = [WaldeIdentityProvider.google({ clientIdVariable: 'GOOGLE_CLIENT_ID', clientSecretSecret: 'GOOGLE_CLIENT_SECRET' })];",
        "  static readonly oauthCallbackPath = '/welcome/back';",
        '}',
      ].join('\n'),
    );
    fs.writeFileSync(
      path.join(rootDir, 'user-pools', 'staff.ts'),
      [
        `import { WaldeUserPool } from ${JSON.stringify(path.join(ENTITIES_DIR, 'user-pool.ts'))};`,
        'export class StaffUserPool extends WaldeUserPool {}',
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

  it('points a federated pool at the local OAuth endpoints and lists no provider for the others', async () => {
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

    const response = await fetch(`http://127.0.0.1:${port}/_walde/manifests/user-pools.json`);
    const manifest = (await response.json()) as { pools: Array<Record<string, unknown>> };
    const byName = Object.fromEntries(manifest.pools.map((pool) => [pool['name'], pool]));
    expect(byName['members']['federation']).toEqual([
      {
        provider: 'google',
        authorizeUrl: '/_walde/auth/members/oauth2/authorize',
        tokenUrl: '/_walde/auth/members/oauth2/token',
        callbackPath: '/welcome/back',
      },
    ]);
    expect(byName['staff']['federation']).toEqual([]);

    const authorize = await fetch(`http://127.0.0.1:${port}/_walde/auth/members/oauth2/authorize`);
    expect(authorize.status).toBe(400);
    const staffAuthorize = await fetch(`http://127.0.0.1:${port}/_walde/auth/staff/oauth2/authorize`);
    expect(staffAuthorize.status).toBe(404);
  });
});
