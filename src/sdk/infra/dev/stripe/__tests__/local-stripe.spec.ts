import Stripe from 'stripe';
import { describe, expect, it } from 'vitest';

import { classifyStripeRequest } from '@/sdk/domain/entities/stripe/classify-stripe-request';
import { KEY_IN_THE_CLIENT, readStripeClientCall } from '@/sdk/domain/entities/stripe/call-of-stripe-client';
import type { StripeAnswer } from '@/sdk/domain/entities/stripe/stripe-answer';
import type { WaldeStripeEvent } from '@/sdk/domain/entities/stripe-events';
import { STRIPE_EVENT_TYPES, type WaldeStripeEventType } from '@/sdk/domain/entities/walde-cloud-event';
import { WaldeConfigurationError, WaldeStripeError, WaldeSystemError } from '@/sdk/domain/errors';
import { stripeFetch } from '@/sdk/infra/adapters/stripe-fetch';

import { LocalStripe } from '../local-stripe';
import { readLocalStripeKeys } from '../local-stripe-keys';
import { FakeStripe, LIVE_KEY, START, PUBLISHABLE_TEST_KEY, TEST_KEY, eventOf } from './fake-stripe';

const keysOf = (entries: Record<string, string>) => readLocalStripeKeys(new Map(Object.entries(entries)));
const BOTH = { STRIPE_SECRET_KEY: TEST_KEY, STRIPE_PUBLISHABLE_KEY: PUBLISHABLE_TEST_KEY };

interface Run {
  readonly stripe: LocalStripe;
  readonly fake: FakeStripe;
  readonly lines: string[];
  readonly heard: WaldeStripeEvent[];
}

/** @param pauses what happens in each pause between two lists; the run stops after the last */
const runOf = ({ entries = BOTH, pauses = [], clockAheadMs = 0 }: { readonly entries?: Record<string, string>; readonly pauses?: readonly ((fake: FakeStripe) => void)[]; readonly clockAheadMs?: number } = {}): Run & {
  readonly start: (types?: readonly WaldeStripeEventType[], tasks?: number) => Promise<void>;
} => {
  const fake = new FakeStripe();
  const lines: string[] = [];
  const heard: WaldeStripeEvent[] = [];
  const left = [...pauses];
  const stripe: LocalStripe = new LocalStripe({
    keys: keysOf(entries), keysFile: 'dev/cloud/.env.local', siteId: 'local-dev-site', address: 'https://stripe.test', fetchImpl: fake.fetchImpl,
    nowMs: () => START * 1_000 + clockAheadMs,
    print: (line) => lines.push(line),
    pause: async (ms) => {
      expect(ms).toBe(2_000);
      const next = left.shift();
      if (next === undefined) stripe.stop();
      else next(fake);
    },
  });
  const start = async (types: readonly WaldeStripeEventType[] = ['checkout.session.completed'], tasks = 1): Promise<void> => await stripe.start({
    startedAtMs: START * 1_000 + clockAheadMs,
    receivers: { tasks, types, deliver: async (event) => { heard.push(event); } },
  });
  return { stripe, fake, lines, heard, start };
};

const clientOf = (stripe: LocalStripe): Stripe => new Stripe(KEY_IN_THE_CLIENT, {
  telemetry: false,
  httpClient: Stripe.createFetchHttpClient(stripeFetch(async (call): Promise<StripeAnswer> => {
    const reading = readStripeClientCall(call);
    if (reading.kind === 'refused') throw new Error(reading.message);
    return await stripe.send(reading.request);
  })),
});

describe('the keys of walde dev', () => {
  it('are those of an account in test mode', () => {
    expect(keysOf(BOTH)).toEqual({ secretKey: TEST_KEY, publishableKey: PUBLISHABLE_TEST_KEY });
    expect(keysOf({ STRIPE_SECRET_KEY: ` ${TEST_KEY} ` })).toEqual({ secretKey: TEST_KEY, publishableKey: '' });
    for (const other of ['', 'changeme', 'rk_test_short', PUBLISHABLE_TEST_KEY]) {
      expect(keysOf({ STRIPE_SECRET_KEY: other }).secretKey).toBe('');
    }
  });

  it.each(['STRIPE_SECRET_KEY', 'STRIPE_PUBLISHABLE_KEY'])('are never live: a live %s stops the start, and the refusal does not repeat it', (name) => {
    const start = (): unknown => keysOf({ ...BOTH, [name]: LIVE_KEY });
    expect(start).toThrow(WaldeConfigurationError);
    expect(start).toThrow(new RegExp(`^${name} is a live key\\. walde dev only accepts a test key\\.$`));
  });
});

describe('a call to Stripe under walde dev', () => {
  it('goes to the test account with the key of the file, marked as an object of this run', async () => {
    const { stripe, fake } = runOf();
    const created = await clientOf(stripe).customers.create({ name: 'Ada' }, { idempotencyKey: 'order-42' });
    expect(created.id).toBe('obj_1');
    expect(fake.asked).toHaveLength(1);
    const [{ method, path, body, headers }] = fake.asked;
    expect([method, path, body.toString()]).toEqual(['POST', '/v1/customers', 'name=Ada&metadata%5Bwalde_site%5D=local-dev-site']);
    expect(headers).toMatchObject({ authorization: `Bearer ${TEST_KEY}`, 'idempotency-key': 'order-42', 'content-type': 'application/x-www-form-urlencoded' });
    expect(headers['stripe-version']).toMatch(/^\d{4}-/);
  });

  it('is held to the list and to the check of card numbers of the platform', async () => {
    const { stripe, fake } = runOf();
    const client = clientOf(stripe);
    await expect(client.payouts.create({ amount: 1, currency: 'eur' })).rejects.toMatchObject({ code: 'walde_not_supported' });
    await expect(client.paymentMethods.create({ type: 'card', card: { number: '1', exp_month: 1, exp_year: 2030 } as never })).rejects.toMatchObject({ code: 'walde_card_data' });
    expect(classifyStripeRequest({ method: 'POST', path: '/v1/payouts', query: '', body: '' }).kind).toBe('refused');
    expect(fake.asked).toEqual([]);
  });

  it('names the two lines of the file when there is no key', async () => {
    const { stripe, fake } = runOf({ entries: {} });
    await expect(clientOf(stripe).customers.create({})).rejects.toMatchObject({
      type: 'StripeInvalidRequestError', code: 'walde_no_account',
      message: 'walde dev has no Stripe account. Put the keys of one in test mode into dev/cloud/.env.local, as STRIPE_SECRET_KEY=rk_test_... and STRIPE_PUBLISHABLE_KEY=pk_test_..., and start walde dev again.',
    });
    await expect(stripe.account()).rejects.toMatchObject({ reason: 'no-account' });
    expect(fake.asked).toEqual([]);
  });

  it('tells of a key that Stripe refuses, and of an answer that never came, without the key', async () => {
    const { stripe, fake } = runOf();
    fake.account = { status: 401, body: { error: { message: `Invalid API Key provided: ${TEST_KEY}` } } };
    await expect(stripe.account()).rejects.toMatchObject({ reason: 'not-active', message: expect.stringContaining('Stripe does not take the STRIPE_SECRET_KEY of dev/cloud/.env.local.') });

    fake.account = { status: 403, body: { error: { message: `The provided key '${TEST_KEY}' does not have the required permissions.` } } };
    const refused = await stripe.account().catch((error: unknown) => error as Error);
    expect(refused).toBeInstanceOf(WaldeSystemError);
    expect((refused as Error).message).toContain("The provided key '[key]' does not have the required permissions.");

    const silent = new LocalStripe({
      keys: keysOf(BOTH), keysFile: 'f', siteId: 's', address: 'https://stripe.test', nowMs: () => 0, print: () => undefined, pause: async () => undefined,
      fetchImpl: async (_, init) => { throw new TypeError(`fetch failed with ${JSON.stringify(init?.headers)}`); },
    });
    const answer = await silent.send({ method: 'POST', path: '/v1/customers', query: '', body: '', idempotencyKey: 'k', stripeVersion: '' });
    expect([answer.status, JSON.parse(answer.body).error.code, answer.headers['stripe-should-retry']]).toEqual([504, 'walde_no_answer', 'true']);
    expect(answer.body).not.toContain(TEST_KEY);
  });

  it('knows the account for a page with payment fields', async () => {
    const { stripe } = runOf();
    expect(await stripe.account()).toEqual({ accountId: 'acct_1', mode: 'test', publishableKey: PUBLISHABLE_TEST_KEY });
    const without = runOf({ entries: { STRIPE_SECRET_KEY: TEST_KEY } }).stripe.account();
    await expect(without).rejects.toBeInstanceOf(WaldeStripeError);
    await expect(without).rejects.toMatchObject({ reason: 'no-account', message: expect.stringContaining('Add STRIPE_PUBLISHABLE_KEY=pk_test_... to dev/cloud/.env.local') });
  });
});

describe('the events of the test account', () => {
  it('reach the tasks once each, the oldest first, and those before the start not at all', async () => {
    const { fake, heard, lines, start } = runOf({ pauses: [
      (stripe) => { stripe.events = [eventOf('evt_2', START + 5), eventOf('evt_1', START + 4), ...stripe.events]; },
      // It appears later than two that Stripe made after it.
      (stripe) => { stripe.events = [eventOf('evt_2', START + 5), eventOf('evt_1', START + 4), eventOf('evt_late', START + 3), ...stripe.events.slice(2)]; },
      () => undefined,
    ] });
    fake.events = [eventOf('evt_old', START - 1)];
    await start();
    expect(heard.map(({ id }) => id)).toEqual(['evt_1', 'evt_2', 'evt_late']);
    expect(heard[0]).toEqual({
      id: 'evt_1', type: 'checkout.session.completed', createdAt: new Date((START + 4) * 1_000).toISOString(), mode: 'test', site: 'local-dev-site',
      objectId: 'cs_evt_1', objectType: 'checkout.session', metadata: { order: '42', walde_site: 'local-dev-site' },
    });
    expect(lines).toEqual(['Stripe: test account Panificio Borvano, 1 task receives its events']);
  });

  it('are asked for by the types that a task waits for, from a minute before the newest one on', async () => {
    const { fake, start } = runOf({ pauses: [(stripe) => { stripe.events = [eventOf('evt_1', START + 300)]; }, () => undefined] });
    await start(['checkout.session.completed', 'invoice.paid'], 2);
    expect(fake.lists().map((query) => [query.get('created[gte]'), query.getAll('types[]')])).toEqual([
      [String(START), ['checkout.session.completed', 'invoice.paid']], [String(START), ['checkout.session.completed', 'invoice.paid']], [String(START + 240), ['checkout.session.completed', 'invoice.paid']],
    ]);
  });

  it('come page by page, and are chosen here when Stripe takes no more types', async () => {
    const { fake, heard, start } = runOf();
    fake.pageSize = 2;
    fake.events = [eventOf('evt_4', START + 4), eventOf('evt_3', START + 3, { type: 'payout.paid' }), eventOf('evt_2', START + 2, { livemode: true }), eventOf('evt_1', START + 1)];
    await start(STRIPE_EVENT_TYPES);
    expect(heard.map(({ id }) => id)).toEqual(['evt_1', 'evt_4']);
    expect(fake.lists().map((query) => [query.get('starting_after'), query.getAll('types[]')])).toEqual([[null, []], ['evt_3', []]]);
  });

  it('are dated by the clock of Stripe, also when the one of this machine is wrong', async () => {
    const { fake, heard, start } = runOf({ clockAheadMs: 3_600_000 });
    fake.events = [eventOf('evt_1', START + 1)];
    await start();
    expect(heard.map(({ id }) => id)).toEqual(['evt_1']);
  });

  it('come again after an answer that never came, which is told once', async () => {
    const { fake, heard, lines, start } = runOf({ pauses: [() => undefined, () => undefined, () => undefined] });
    fake.eventAnswers.push(null, { status: 429, body: {} }, { status: 500, body: {} });
    fake.events = [eventOf('evt_1', START + 1)];
    await start();
    expect(heard.map(({ id }) => id)).toEqual(['evt_1']);
    expect(lines.slice(1)).toEqual(['Stripe: no answer. walde dev goes on asking for events.', 'Stripe: answers again.']);
  });

  it('end with a line when the key may not read them, or when Stripe refuses it', async () => {
    const restricted = runOf({ pauses: [() => undefined] });
    restricted.fake.eventAnswers.push({ status: 403, body: { error: { message: `The provided key '${TEST_KEY}' does not have the permission 'event_read'.` } } });
    await restricted.start();
    expect(restricted.lines.at(-1)).toBe("Stripe: no task hears of an event, because Stripe refuses its list of events: The provided key '[key]' does not have the permission 'event_read'.");
    expect(restricted.fake.lists()).toHaveLength(1);

    const refused = runOf();
    refused.fake.account = { status: 401, body: {} };
    await refused.start();
    expect(refused.lines).toEqual(['Stripe does not take the STRIPE_SECRET_KEY of dev/cloud/.env.local. Put another test key there and start walde dev again.']);
    expect(refused.fake.lists()).toEqual([]);
  });

  it('are not asked for without a task, and nothing is asked without a key', async () => {
    const idle = runOf();
    idle.fake.account = { status: 403, body: {} };
    await idle.start([], 0);
    expect(idle.lines).toEqual(['Stripe: test account, no task receives its events']);
    expect(idle.fake.lists()).toEqual([]);

    const without = runOf({ entries: {} });
    await without.start();
    expect([without.lines, without.fake.asked]).toEqual([[], []]);
  });

  it('end with the run, also when it stops while Stripe is asked for the account', async () => {
    const { stripe, fake, start } = runOf();
    const started = start();
    stripe.stop();
    await started;
    expect(fake.lists()).toEqual([]);
  });
});
