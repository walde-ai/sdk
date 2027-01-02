import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { WaldeUserPool } from '@/sdk/domain/entities/user-pool';
import { readUserPoolModule } from '@/sdk/domain/interactors/cloud/read-user-pool-module';
import type { ICloudDescriptorRunner } from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import type { AdminHttpClient } from '@/sdk/infra/adapters/admin-http-client';
import { ApiClient } from '@/sdk/infra/adapters/api-client';
import { HttpSiteUserPoolRepo } from '@/sdk/infra/adapters/repositories/http-site-user-pool-repo';
import { LocalUserPoolFuture } from '@/sdk/infra/futures/local-user-pool-future';
import { SiteUserPoolFuture } from '@/sdk/infra/futures/site-user-pool-future';

/** The name and the language of a user, from `profile()` to the request of a site and to the file of a local pool. */

const WIRE_USER = { id: 'sub-1', username: 'anna@example.com', email: 'anna@example.com', emailVerified: true, name: 'Anna', status: 'invited', enabled: true, attributes: {}, createdAt: '2026-12-31T10:00:00.000Z', updatedAt: '2026-12-31T10:00:00.000Z' };

const poolOver = (post: ReturnType<typeof vi.fn>) =>
  new SiteUserPoolFuture({ repo: new HttpSiteUserPoolRepo(new ApiClient({ post } as unknown as AdminHttpClient)), siteId: 's-4f2a', poolName: 'members' });

describe('a user of a pool on a site', () => {
  it('sends the members that profile() names, and no other', async () => {
    const post = vi.fn(async () => ({ payload: {}, metadata: {} }));
    const pool = poolOver(post);

    expect((await pool.user({ email: 'anna@example.com' }).profile({ language: 'it' }).update().resolve()).isOk()).toBe(true);
    expect((await pool.user({ id: 'sub-1' }).profile({ name: '' }).profile({ language: 'en' }).update().resolve()).isOk()).toBe(true);

    expect(post.mock.calls.map((call: unknown[]) => call[1])).toEqual([
      { op: 'update', data: { pool: 'members', user: { by: 'email', value: 'anna@example.com' }, language: 'it' } },
      { op: 'update', data: { pool: 'members', user: { by: 'id', value: 'sub-1' }, name: '', language: 'en' } },
    ]);
  });

  it('creates a user with a language, and reads the answer of a platform that knows none', async () => {
    const post = vi.fn(async () => ({ payload: { user: WIRE_USER, groups: [] }, metadata: {} }));
    const anna = poolOver(post).user({ email: 'anna@example.com' });

    await anna.profile({ name: 'Anna', language: 'it' }).create().resolve();
    const created = await anna.profile({ name: 'Anna' }).create().resolve();

    const data = { pool: 'members', email: 'anna@example.com', name: 'Anna', attributes: {}, groups: [] };
    expect(post.mock.calls.map((call: unknown[]) => call[1])).toEqual([{ op: 'create', data: { ...data, language: 'it' } }, { op: 'create', data: { ...data, language: '' } }]);
    expect(created.unwrap().user.language).toBe('');
  });

  it.each([
    ['nothing', {}, 'needs a name or a language'],
    ['an attribute', { language: 'it', attributes: { department: 'Sales' } }, 'cloud code for an attribute'],
    ['another form of a language', { language: 'it-IT' }, 'two small letters'],
  ])('refuses an update with %s before any request', async (_what, profile, sentence) => {
    const post = vi.fn();
    const refused = await poolOver(post).user({ email: 'anna@example.com' }).profile(profile).update().resolve();
    expect(refused.unwrapErr()).toContain(sentence);
    expect(post).not.toHaveBeenCalled();
  });

  it('refuses a group in an update, which would not be written', async () => {
    const refused = await poolOver(vi.fn()).user({ email: 'anna@example.com' }).profile({ name: 'Anna' }).groups('admin').update().resolve();
    expect(refused.unwrapErr()).toContain('group(name).add()');
  });
});

class MembersUserPool extends WaldeUserPool {}

const PROJECT: ICloudDescriptorRunner = {
  run: async () => ({ stores: [], userPools: [readUserPoolModule({ MembersUserPool }, 'members.ts')], tasks: [], taskFiles: {}, userPoolFiles: {}, storeFiles: {}, presetApis: [], presetUserPools: [], failures: [] }),
};

describe('a user of a local pool', () => {
  let root: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-local-profile-'));
    fs.mkdirSync(path.join(root, 'dev/cloud/src/user-pools'), { recursive: true });
    fs.writeFileSync(path.join(root, 'dev/cloud/src/user-pools/members.ts'), '');
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it('keeps the language, and changes only what is named', async () => {
    const pool = new LocalUserPoolFuture({ path: root, name: 'members' }, PROJECT);
    const anna = pool.user({ email: 'anna@example.com' });

    expect((await anna.profile({ name: 'Anna', language: 'it' }).create().resolve()).unwrap().user).toMatchObject({ name: 'Anna', language: 'it' });
    expect((await anna.profile({ name: 'Anna Rossi' }).update().resolve()).isOk()).toBe(true);
    expect((await pool.users().resolve()).unwrap().items[0]).toMatchObject({ name: 'Anna Rossi', language: 'it' });
    expect((await anna.profile({ language: 'Italian' }).update().resolve()).unwrapErr().message).toContain('two small letters');
  });
});
