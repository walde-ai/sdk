import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { WaldeUserPool } from '@/sdk/domain/entities/user-pool';
import { UserPoolDefinitionReader } from '@/sdk/domain/entities/user-pool-definition-reader';
import { WaldeSiteUserAccountError } from '@/sdk/domain/errors';

import { LocalLinkPage } from '../local-link-page';
import { businessNameOfPool, LocalSiteUserAccounts } from '../local-site-user-accounts';
import { LocalUserPoolStore } from '../local-user-pool-store';

class MembersUserPool extends WaldeUserPool {}

const DAY_MS = 24 * 60 * 60 * 1_000;
const NOBODY_ELSE = { srp: { salt: '', verifier: '' }, codes: [], totp: { state: 'none' as const, secret: '' }, sessions: [] };

describe('the linked accounts of a local pool', () => {
  let root: string;
  let users: LocalUserPoolStore;
  let page: LocalLinkPage;
  let businessName: string | null;
  let nowMs: number;
  let anna: string;

  const now = (): Date => new Date(nowMs);
  const accountsOf = (user: { readonly by: 'email' | 'id'; readonly value: string }) =>
    new LocalSiteUserAccounts({ users, businessName: async () => businessName, port: 3001, now }, user);
  const addUser = async (email: string, { attributes = { email_verified: 'true' } as Record<string, string>, enabled = true } = {}): Promise<string> =>
    (await users.createUser({ email, attributes, enabled, status: 'CONFIRMED', groups: [], ...NOBODY_ELSE })).sub;
  const refusalOf = async (work: Promise<unknown>): Promise<unknown> => {
    const error = await work.then(() => null, (reason: unknown) => reason);
    expect(error).toBeInstanceOf(WaldeSiteUserAccountError);
    return (error as WaldeSiteUserAccountError).reason;
  };

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-local-accounts-'));
    users = new LocalUserPoolStore(path.join(root, 'members'), new UserPoolDefinitionReader().fromClass(MembersUserPool));
    await users.reconcile();
    [businessName, nowMs] = ['Riverside Tennis', Date.parse('2026-12-31T09:30:00.000Z')];
    page = new LocalLinkPage({ pools: () => [users], businessName: async () => businessName, now });
    anna = await addUser('anna@example.com', { attributes: { email_verified: 'true', name: 'Anna <Rossi>' } });
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it('makes a code whose address is a page of walde dev, and links an account when the page opens', async () => {
    const accounts = accountsOf({ by: 'email', value: 'anna@example.com' });
    const code = await accounts.createCode('whatsapp');
    expect(code).toEqual({
      channel: 'whatsapp',
      code: expect.stringMatching(/^LINK-[2-9A-HJ-NP-Z]{5}-[2-9A-HJ-NP-Z]{5}$/),
      url: `http://localhost:3001/_walde/link/${code.code}`,
      expiresAt: '2027-01-07T09:30:00.000Z',
    });
    expect(await accounts.list()).toEqual([]);

    nowMs += 60_000;
    const opened = await page.open(code.code.toLowerCase());
    expect(opened.status).toBe(200);
    expect(opened.html).toContain('This WhatsApp account now belongs to Anna &lt;Rossi&gt; at Riverside Tennis.');
    const [account, ...others] = await accountsOf({ by: 'id', value: anna }).list();
    expect(others).toEqual([]);
    expect(account).toEqual({ id: expect.stringMatching(/^[0-9A-Z]{26}$/), channel: 'whatsapp', linkedAt: '2026-12-31T09:31:00.000Z', lastMessageAt: '2026-12-31T09:31:00.000Z' });
  });

  it('takes a code once, until its end, and only the last one of a channel', async () => {
    const accounts = accountsOf({ by: 'id', value: anna });
    const [replaced, whatsapp, telegram] = [await accounts.createCode('whatsapp'), await accounts.createCode('whatsapp'), await accounts.createCode('telegram')];
    const statusOf = async (code: string): Promise<number> => (await page.open(code)).status;
    expect(await statusOf(replaced.code)).toBe(410);
    expect(await statusOf(whatsapp.code)).toBe(200);
    expect(await statusOf(whatsapp.code)).toBe(410);
    expect((await page.open('LINK-AAAAA-AAAAA')).html).toContain('This code is not valid any more. Ask for a new one where you got it.');
    nowMs += 7 * DAY_MS;
    expect(await statusOf(telegram.code)).toBe(410);
    expect((await accounts.list()).map(({ channel }) => channel)).toEqual(['whatsapp']);
  });

  it('gives a user one account on each channel, and ends the one that is named', async () => {
    const accounts = accountsOf({ by: 'id', value: anna });
    const link = async (channel: 'telegram' | 'whatsapp'): Promise<string> => {
      await page.open((await accounts.createCode(channel)).code);
      return (await accounts.list()).find((account) => account.channel === channel)!.id;
    };
    const [first, second, telegram] = [await link('whatsapp'), await link('whatsapp'), await link('telegram')];
    expect(second).not.toBe(first);
    expect((await accounts.unlink(second)).map(({ id }) => id)).toEqual([telegram]);
    expect(await refusalOf(accounts.unlink(first))).toBe('account-not-found');
  });

  it('keeps the code itself nowhere', async () => {
    const { code } = await accountsOf({ by: 'id', value: anna }).createCode('whatsapp');
    const files = fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => fs.readFileSync(path.join(entry.parentPath, entry.name), 'utf8'));
    expect(files.length).toBeGreaterThan(1);
    expect(files.join('\n')).not.toContain(code.slice('LINK-'.length));
  });

  it('refuses what the platform refuses', async () => {
    const [disabled, unverified] = [await addUser('ben@example.com', { enabled: false }), await addUser('cleo@example.com', { attributes: {} })];
    const codeFor = async (value: string) => await accountsOf({ by: 'id', value }).createCode('whatsapp');
    expect(await refusalOf(codeFor('nobody'))).toBe('user-not-found');
    expect(await refusalOf(accountsOf({ by: 'email', value: 'nobody@example.com' }).list())).toBe('user-not-found');
    expect(await refusalOf(codeFor(disabled))).toBe('user-not-usable');
    expect(await refusalOf(codeFor(unverified))).toBe('user-not-usable');
    businessName = null;
    await expect(codeFor(anna)).rejects.toMatchObject({
      reason: 'no-agent',
      message: 'No agent of this project answers the users of the pool "members". Name the pool in chat.userPools of a profile.',
    });
  });

  it('links nobody whom no agent answers any more', async () => {
    const accounts = accountsOf({ by: 'id', value: anna });
    const { code } = await accounts.createCode('whatsapp');
    businessName = null;
    const opened = await page.open(code);
    expect(opened).toMatchObject({ status: 409, html: expect.stringContaining('This link does not work at the moment. Ask where you got it.') });
    businessName = 'Riverside Tennis';
    await users.deleteUser(anna);
    expect((await page.open(code)).status).toBe(410);
  });

  it('reads the business from the profile whose chat names the pool', () => {
    const chat = { name: 'Desk', description: 'Helps.', handle: 'desk' };
    const profiles = [{ chat: null }, { chat }, { chat: { ...chat, userPools: ['guests', 'members'], businessName: 'Riverside Tennis' } }];
    expect(businessNameOfPool(profiles, 'members')).toBe('Riverside Tennis');
    expect(businessNameOfPool(profiles, 'staff')).toBeNull();
  });
});
