import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SiteUserAccount, SiteUserLinkCode } from '@/sdk/domain/entities/site-user-account';
import { WaldeUserPool } from '@/sdk/domain/entities/user-pool';
import { readUserPoolModule } from '@/sdk/domain/interactors/cloud/read-user-pool-module';
import type { CheckedAgents } from '@/sdk/domain/interactors/workspace/check-agents';
import type { ICloudDescriptorRunner } from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import { LocalUserPoolFuture } from '@/sdk/infra/futures/local-user-pool-future';
import { ok } from '@/std';

import { WaldeDevServer } from '../walde-dev-server';
import { freePort } from './free-port';

const SDK_ENTRY = path.resolve(__dirname, '../../../../node.ts');

const POOL = `
import { WaldeUserPool } from '${SDK_ENTRY}';
export class MembersUserPool extends WaldeUserPool {}`;

/** What an administration page of a site calls. */
const ACCOUNTS = `
import { WaldeApi, WaldeAuth } from '${SDK_ENTRY}';
import { MembersUserPool } from '../user-pools/members';
export class MemberAccounts extends WaldeApi<{ email: string; op: string; id: string }, unknown> {
  readonly auth = WaldeAuth.public();
  readonly inputSchema = { safeParse: (raw: unknown) => ({ success: true as const, data: raw as { email: string; op: string; id: string } }) };
  readonly permissions = [MembersUserPool.grant().linkAccounts()] as const;
  async handler({ email, op, id }: { email: string; op: string; id: string }): Promise<unknown> {
    const accounts = this.cloud().userPool(MembersUserPool).user({ email }).linkedAccounts();
    const answer = op === 'code' ? await accounts.createCode({ channel: 'whatsapp' }).resolve() : op === 'list' ? await accounts.list().resolve() : await accounts.unlink({ id }).resolve();
    return answer.isOk() ? answer.unwrap() : { refused: (answer.unwrapErr() as unknown as { reason: string }).reason };
  }
}`;

const AGENT = `
import { WaldeAgent } from '${SDK_ENTRY}';
export class ClubDesk extends WaldeAgent {
  readonly instructions = 'You help.';
}`;

const PROFILE = `
import { WaldeAgentProfile, WaldeRuntime } from '${SDK_ENTRY}';
import { ClubDesk } from './club-desk';
import { MembersUserPool } from '../user-pools/members';
export class ClubDeskChat extends WaldeAgentProfile {
  readonly agent = ClubDesk;
  readonly model = 'anthropic/claude-opus-5-5';
  readonly runtime = WaldeRuntime.job({ size: 'c1.medium' });
  readonly chat = { name: 'Club desk', description: 'Helps.', userPools: [MembersUserPool], businessName: 'Riverside Tennis' };
}`;

class MembersUserPool extends WaldeUserPool {}

/** What `walde user --local` reads of the project. The process that reads the files needs an installed SDK, and has a spec of its own. */
const PROJECT: ICloudDescriptorRunner = {
  run: async () => ({ stores: [], userPools: [readUserPoolModule({ MembersUserPool }, 'members.ts')], tasks: [], taskFiles: {}, userPoolFiles: {}, storeFiles: {}, presetApis: [], presetUserPools: [], failures: [] }),
};

describe('WaldeDevServer: the linked accounts of a pool user', () => {
  let root: string;
  let port: number;
  let server: WaldeDevServer;
  const lines: string[] = [];

  const write = (relativePath: string, content: string): void => {
    const filePath = path.join(root, 'dev/cloud/src', relativePath);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content);
  };
  const call = async <T>(op: string, id = ''): Promise<T> => {
    const response = await fetch(`http://127.0.0.1:${port}/_walde/api/member-accounts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'anna@example.com', op, id }) });
    return ((await response.json()) as { payload: T }).payload;
  };
  /** The chain of `walde user --local`, in a project whose profiles name the pool or not. */
  const localUser = (isAnswered: boolean) => {
    const chat = { name: 'Club desk', description: 'Helps.', ...(isAnswered ? { userPools: ['members'], businessName: 'Riverside Tennis' } : {}) };
    const agents = { execute: async () => ok({ agents: [], profiles: [{ chat }], steps: [] } as unknown as CheckedAgents) };
    return new LocalUserPoolFuture({ path: root, name: 'members', port }, PROJECT, agents).user({ email: 'anna@example.com' });
  };

  beforeEach(async () => {
    lines.length = 0;
    vi.spyOn(console, 'log').mockImplementation((line: string) => { lines.push(String(line)); });
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-dev-server-accounts-'));
    write('user-pools/members.ts', POOL);
    write('tasks/member-accounts.ts', ACCOUNTS);
    const cloud = path.join(root, 'dev/cloud');
    port = await freePort();
    server = new WaldeDevServer({
      port,
      tasksDirectories: [path.join(cloud, 'src/tasks')],
      storesDirectory: path.join(cloud, 'src/stores'),
      userPoolsDirectory: path.join(cloud, 'src/user-pools'),
      localStoreRoot: path.join(cloud, '.walde/stores'),
      localUserPoolRoot: path.join(cloud, '.walde/user-pools'),
      environmentFile: path.join(cloud, '.env.local'),
      localEngineFile: path.resolve(__dirname, '../../../../../../local-engine/dist/local-engine.cjs'),
    });
  });
  afterEach(async () => {
    await server.stop();
    fs.rmSync(root, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('links an account from the page of the code, for the code of a task and for walde user --local', async () => {
    write('agents/club-desk.ts', AGENT);
    write('agents/club-desk-chat.ts', PROFILE);
    expect((await localUser(true).create().resolve()).isOk()).toBe(true);
    await server.start();

    const code = await call<SiteUserLinkCode>('code');
    expect(code.url).toBe(`http://localhost:${port}/_walde/link/${code.code}`);
    const opened = await fetch(code.url.replace('localhost', '127.0.0.1'));
    expect([opened.status, opened.headers.get('content-type'), opened.headers.get('cache-control')]).toEqual([200, 'text/html; charset=utf-8', 'no-store']);
    expect(await opened.text()).toContain('This WhatsApp account now belongs to anna@example.com at Riverside Tennis.');
    expect((await fetch(code.url.replace('localhost', '127.0.0.1'))).status).toBe(410);

    const [linked] = await call<SiteUserAccount[]>('list');
    expect(linked).toMatchObject({ channel: 'whatsapp' });
    expect((await localUser(true).linkedAccounts().list().resolve()).unwrap()).toEqual([linked]);

    const other = (await localUser(true).linkedAccounts().createCode({ channel: 'telegram' }).resolve()).unwrap();
    expect((await fetch(other.url.replace('localhost', '127.0.0.1'))).status).toBe(200);
    expect((await call<SiteUserAccount[]>('unlink', linked!.id)).map(({ channel }) => channel)).toEqual(['telegram']);
    // A line of the terminal can be copied into an issue, so it holds no code.
    expect(lines.join('\n')).not.toContain('LINK-');
    // The start bundles the whole SDK.
  }, 90_000);

  it('says that no agent answers the pool, as the site would', async () => {
    expect((await localUser(false).create().resolve()).isOk()).toBe(true);
    await server.start();
    expect(await call('code')).toEqual({ refused: 'no-agent' });
    expect((await localUser(false).linkedAccounts().createCode({ channel: 'whatsapp' }).resolve()).unwrapErr()).toMatchObject({ reason: 'no-agent' });
  }, 90_000);
});
