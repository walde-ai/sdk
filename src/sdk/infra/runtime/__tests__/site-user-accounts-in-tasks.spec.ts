import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { bindTaskOfToolCall } from '@/sdk/domain/entities/case/task-of-tool-call';
import { WaldeTask } from '@/sdk/domain/entities/task';
import { WaldeInput } from '@/sdk/domain/entities/task-input';
import type { ScheduleTriggerSource } from '@/sdk/domain/entities/task-invocation';
import { TRIGGER_BRAND, TRIGGER_PAYLOAD } from '@/sdk/domain/entities/task-trigger';
import { WaldeTool } from '@/sdk/domain/entities/tool';
import type { WaldeToolContext } from '@/sdk/domain/entities/tool-context';
import type { UserPoolIdentity } from '@/sdk/domain/entities/pool-user';
import { WaldeUserPool } from '@/sdk/domain/entities/user-pool';
import type { WaldeError } from '@/sdk/domain/errors';
import { WaldeSiteUserAccountError, WaldeUsageError, WaldeUserPoolAccessError, WaldeValidationError } from '@/sdk/domain/errors';
import type { SiteUserAccountOperations } from '@/sdk/domain/ports/in/site-user-account-operations';
import type { SiteUserAccountsAddress } from '@/sdk/domain/ports/out/site-user-accounts';
import { resetDefaultSiteUserAccountsFactory, setDefaultSiteUserAccountsFactory } from '@/sdk/make-walde-cloud';

import { invokeTask, RecordingTaskLogger, simulateSchedule } from '../task-testing';
import { ToolRuntime } from '../tool-runtime';
import { createToolRun } from '../tool-testing';

class MembersUserPool extends WaldeUserPool {}
class StaffUserPool extends WaldeUserPool {}

const NIGHTLY = { [TRIGGER_BRAND]: true as const, kind: 'schedule' as const, id: 'nightly', [TRIGGER_PAYLOAD]: undefined };
const CODE = { channel: 'whatsapp' as const, code: 'LINK-K7M4Q-2XH9P', url: 'https://wa.me/391234567890?text=LINK-K7M4Q-2XH9P', expiresAt: '2027-01-07T09:30:00.000Z' };
const ACCOUNT = { id: '01KDR6M8Q4T0V6X2Y9ZABCDEFG', channel: 'whatsapp' as const, linkedAt: '2026-12-31T09:41:12.000Z', lastMessageAt: '2027-01-02T17:05:40.000Z' };
const ANNA = { id: '6f1c0f0e-5b0e-4c57-9d0f-3f9f5a1c2b7d' };

type Work = (accounts: SiteUserAccountOperations) => Promise<void>;
interface MembersCloud {
  userPool(pool: typeof WaldeUserPool): { user(identity: UserPoolIdentity): { linkedAccounts(): SiteUserAccountOperations } };
}

describe('the linked accounts of a pool user in the code of a task', () => {
  let asked: unknown[];
  let refusal: Error | null;

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    [asked, refusal] = [[], null];
    const answer = <T>(address: SiteUserAccountsAddress & { readonly task: string }, call: unknown, value: T): T => {
      asked.push([address, call]);
      if (refusal !== null) throw refusal;
      return value;
    };
    setDefaultSiteUserAccountsFactory({
      create: (address) => ({
        createCode: async (channel) => answer(address, ['createCode', channel], CODE),
        list: async () => answer(address, ['list'], [ACCOUNT]),
        unlink: async (accountId) => answer(address, ['unlink', accountId], []),
      }),
    });
  });
  afterEach(() => {
    resetDefaultSiteUserAccountsFactory();
    vi.restoreAllMocks();
  });

  const run = async (work: Work, { identity = ANNA as UserPoolIdentity, permissions = [MembersUserPool.grant().linkAccounts()] as readonly unknown[] } = {}): Promise<void> => {
    class ConnectWhatsApp extends WaldeTask<undefined, void, ScheduleTriggerSource> {
      readonly triggers = [NIGHTLY];
      readonly inputSchema = WaldeInput.none();
      readonly permissions = permissions as never;
      async handler(): Promise<void> {
        await work((this.cloud() as unknown as MembersCloud).userPool(MembersUserPool).user(identity).linkedAccounts());
      }
    }
    await invokeTask(new ConnectWhatsApp(), { context: simulateSchedule({ triggerId: NIGHTLY.id, taskName: 'connect-whats-app' }).context, input: undefined });
  };
  const errorOf = async (call: (accounts: SiteUserAccountOperations) => { resolve(): Promise<{ unwrapErr(): WaldeError }> }, options = {}): Promise<WaldeError> => {
    let error: WaldeError | null = null;
    await run(async (accounts) => { error = (await call(accounts).resolve()).unwrapErr(); }, options);
    return error!;
  };

  it('makes a code, lists the accounts and ends a link, for the user and the pool that the code names', async () => {
    const answers: unknown[] = [];
    await run(async (accounts) => {
      answers.push((await accounts.createCode({ channel: 'whatsapp' }).resolve()).unwrap());
      answers.push((await accounts.list().resolve()).unwrap());
      answers.push((await accounts.unlink({ id: ACCOUNT.id }).resolve()).unwrap());
    });
    expect(answers).toEqual([CODE, [ACCOUNT], []]);
    const address = { task: 'connect-whats-app', pool: 'members', user: { by: 'id', value: ANNA.id } };
    expect(asked).toEqual([
      [address, ['createCode', 'whatsapp']],
      [address, ['list']],
      [address, ['unlink', ACCOUNT.id]],
    ]);
  });

  it('names a user by the address too, in the letters that the pool keeps', async () => {
    await run(async (accounts) => { await accounts.list().resolve(); }, { identity: { email: 'Anna@Example.com' } });
    expect(asked).toEqual([[{ task: 'connect-whats-app', pool: 'members', user: { by: 'email', value: 'anna@example.com' } }, ['list']]]);
  });

  it('works in a tool under the name of the task that runs it', async () => {
    class OfferWhatsApp extends WaldeTool<unknown, { readonly url: string }> {
      readonly description = 'Offers WhatsApp to a member.';
      readonly inputSchema = z.object({});
      readonly outputSchema = z.object({ url: z.string() });
      readonly permissions = [MembersUserPool.grant().linkAccounts()] as const;
      async handler(): Promise<{ readonly url: string }> {
        return { url: (await this.cloud().userPool(MembersUserPool).user(ANNA).linkedAccounts().createCode({ channel: 'whatsapp' }).resolve()).unwrap().url };
      }
    }
    const context: WaldeToolContext = { logger: new RecordingTaskLogger(), signal: new AbortController().signal, run: createToolRun() };
    bindTaskOfToolCall(context, 'walde-chat-support');
    expect(await new ToolRuntime({ toolName: 'offer-whats-app' }).invoke(new OfferWhatsApp(), {}, context)).toMatchObject({ kind: 'succeeded', output: { url: CODE.url } });
    expect(asked).toMatchObject([[{ task: 'walde-chat-support' }, ['createCode', 'whatsapp']]]);
  });

  it('answers a refusal with its reason', async () => {
    refusal = new WaldeSiteUserAccountError('no-agent', 'No agent of this site answers the users of the pool "members".');
    const error = await errorOf((accounts) => accounts.createCode({ channel: 'telegram' }));
    expect(error).toBe(refusal);
    expect(error).toMatchObject({ reason: 'no-agent', retryAfterSeconds: 0 });
  });

  it.each([
    ['a channel that nobody has', (accounts: SiteUserAccountOperations) => accounts.createCode({ channel: 'sms' as never }), 'linkedAccounts().createCode(): the channel is "whatsapp" or "telegram".'],
    ['no account', (accounts: SiteUserAccountOperations) => accounts.unlink({ id: ' ' }), 'linkedAccounts().unlink(): the account needs its id, as list() answers it.'],
  ])('refuses %s before any request', async (_, call, message) => {
    const error = await errorOf(call);
    expect(error).toBeInstanceOf(WaldeValidationError);
    expect(error.message).toBe(message);
    expect(asked).toEqual([]);
  });

  it.each([
    ['no grant', []],
    ['the grant of another pool', [StaffUserPool.grant().linkAccounts()]],
    ['another capability of the pool', [MembersUserPool.grant().read()]],
  ])('refuses a handler with %s before any request', async (_, permissions) => {
    const error = await errorOf((accounts) => accounts.list(), { permissions });
    expect(error).toBeInstanceOf(WaldeUserPoolAccessError);
    expect(error.message).toBe('The Cloud API handler ConnectWhatsApp does not grant link-accounts on the user pool "members". Add MembersUserPool.grant().linkAccounts() to its readonly permissions.');
    expect(asked).toEqual([]);
  });

  it('is not there on a machine that the platform does not run', async () => {
    resetDefaultSiteUserAccountsFactory();
    const error = await errorOf((accounts) => accounts.list());
    expect(error).toBeInstanceOf(WaldeUsageError);
    expect(error.message).toBe('The linked accounts of a pool user cannot be reached from here. Run this task with walde dev, or push it and call it on the site.');
  });
});
