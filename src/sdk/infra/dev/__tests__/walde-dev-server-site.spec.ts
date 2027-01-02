import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetDefaultWaldeTaskSiteFactory } from '@/sdk/make-walde-cloud';

import { WaldeDevServer } from '../walde-dev-server';
import { freePort } from './free-port';

/** The SDK's public entry, by absolute path: a task file outside the package imports it from here. */
const SDK_ENTRY = path.resolve(__dirname, '../../../../node.ts');

const CHECKOUT = `
import { WaldeApi, WaldeAuth, WaldeInput } from '${SDK_ENTRY}';

export class Checkout extends WaldeApi<undefined, { returnTo: string }> {
  readonly inputSchema = WaldeInput.none();
  readonly auth = WaldeAuth.public();

  async handler(): Promise<{ returnTo: string }> {
    return { returnTo: this.context.site.url + '/thanks' };
  }
}`;

describe('WaldeDevServer: the address of the site', () => {
  let root: string;
  let server: WaldeDevServer | null = null;

  // The first load of the SDK's entry takes seconds, and belongs to no test.
  beforeAll(async () => {
    await import(SDK_ENTRY);
  }, 60_000);

  beforeEach(() => {
    vi.spyOn(console, 'log').mockReturnValue(undefined);
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-dev-server-site-'));
  });

  afterEach(async () => {
    await server?.stop();
    server = null;
    resetDefaultWaldeTaskSiteFactory();
    fs.rmSync(root, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('is the one that walde dev wrote, also when Vite printed it after the dev server started', async () => {
    const cloud = path.join(root, 'dev/cloud');
    fs.mkdirSync(path.join(cloud, 'src/apis'), { recursive: true });
    fs.writeFileSync(path.join(cloud, 'src/apis/checkout.ts'), CHECKOUT);
    const port = await freePort();
    server = new WaldeDevServer({
      port,
      tasksDirectories: [path.join(cloud, 'src/tasks'), path.join(cloud, 'src/apis')],
      storesDirectory: path.join(cloud, 'src/stores'),
      userPoolsDirectory: path.join(cloud, 'src/user-pools'),
      localStoreRoot: path.join(cloud, '.walde/stores'),
      localUserPoolRoot: path.join(cloud, '.walde/user-pools'),
      environmentFile: path.join(cloud, '.env.local'),
    });
    await server.start();
    const returnTo = async (): Promise<string> => {
      const answer = await fetch(`http://127.0.0.1:${port}/_walde/api/checkout`);
      return ((await answer.json()) as { payload: { returnTo: string } }).payload.returnTo;
    };

    expect(await returnTo()).toBe('http://localhost:5173/thanks');

    fs.mkdirSync(path.join(cloud, '.walde'), { recursive: true });
    fs.writeFileSync(path.join(cloud, '.walde/site-url'), 'http://localhost:5174\n');
    expect(await returnTo()).toBe('http://localhost:5174/thanks');
  });
});
