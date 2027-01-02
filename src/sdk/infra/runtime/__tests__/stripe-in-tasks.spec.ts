import Stripe from 'stripe';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { WaldeApi } from '@/sdk/domain/entities/api';
import { WaldeStripe } from '@/sdk/domain/entities/stripe';
import { type StripeAnswer, type StripeRefusal, stripeAnswerOfRefusal } from '@/sdk/domain/entities/stripe/stripe-answer';
import type { StripeRequest } from '@/sdk/domain/entities/stripe/stripe-request';
import { WaldeTask } from '@/sdk/domain/entities/task';
import { WaldeInput } from '@/sdk/domain/entities/task-input';
import type { ScheduleTriggerSource } from '@/sdk/domain/entities/task-invocation';
import { TRIGGER_BRAND, TRIGGER_PAYLOAD } from '@/sdk/domain/entities/task-trigger';
import { WaldeTool } from '@/sdk/domain/entities/tool';
import type { WaldeError } from '@/sdk/domain/errors';
import { WaldeStripeAccessError, WaldeUsageError } from '@/sdk/domain/errors';
import type { WaldeCloudStripeAccountOperations, WaldeStripeClass } from '@/sdk/domain/ports/in/cloud-stripe-operations';
import { resetDefaultWaldeStripeGatewayFactory, setDefaultWaldeStripeGatewayFactory } from '@/sdk/make-walde-cloud';

import { createTaskContext, invokeTask, RecordingTaskLogger, simulateSchedule } from '../task-testing';
import { ToolRuntime } from '../tool-runtime';
import { createToolRun } from '../tool-testing';

const NIGHTLY = { [TRIGGER_BRAND]: true as const, kind: 'schedule' as const, id: 'nightly', [TRIGGER_PAYLOAD]: undefined };
const ALL = [WaldeStripe.grant().read().write().refund()];
const ACCOUNT = { accountId: 'acct_1', mode: 'test', publishableKey: 'the publishable key' } as const;

interface Cloud {
  stripe<TClient>(stripeClass: WaldeStripeClass<TClient>): TClient;
  stripeAccount(): WaldeCloudStripeAccountOperations;
}
type Work = (cloud: Cloud) => Promise<unknown>;

interface RunOptions {
  /** The same id stands for the same message, delivered again. */
  readonly id?: string;
  readonly taskName?: string;
  readonly permissions?: readonly unknown[];
}

const answered = (value: object, headers: Record<string, string> = {}): StripeAnswer => ({ status: 200, headers: { 'request-id': 'req_1', ...headers }, body: JSON.stringify(value) });
const noAnswer: StripeRefusal = { code: 'walde_no_answer', message: 'Stripe did not answer.' };
const customer = (name: string): Work => async (cloud) => await cloud.stripe(Stripe).customers.create({ name });
const inOrder = (...works: readonly Work[]): Work => async (cloud) => { for (const work of works) await work(cloud); };

/** A client of an earlier version: it repeats requests by the same rules, and gives them no key. */
class WithoutKeys extends Stripe {
  static createFetchHttpClient = (fetchFunction?: typeof fetch) => Stripe.createFetchHttpClient(async (url, init) => {
    const headers = new Headers(init?.headers);
    headers.delete('idempotency-key');
    return await fetchFunction!(url, { ...init, headers });
  });
}

describe('Stripe in the code of a task', () => {
  let sent: (StripeRequest & { readonly task: string })[];
  let answers: StripeAnswer[];

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.stubEnv('WALDE_SITE_ID', 'site-1');
    [sent, answers] = [[], []];
    setDefaultWaldeStripeGatewayFactory({
      create: ({ task }) => ({
        send: async (request) => {
          sent.push({ ...request, task });
          return answers.shift() ?? answered({ id: `obj_${sent.length}`, object: 'customer' });
        },
        account: async () => ACCOUNT,
      }),
    });
  });
  afterEach(() => {
    resetDefaultWaldeStripeGatewayFactory();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  /** Runs `work` in a task that a schedule started, and answers what it returned. */
  const run = async <T>(work: (cloud: Cloud) => Promise<T>, { id = 'event-1', taskName = 'charge', permissions = ALL }: RunOptions = {}): Promise<T> => {
    let returned: { readonly value: T } | { readonly error: unknown } | null = null;
    class Charge extends WaldeTask<undefined, void, ScheduleTriggerSource> {
      readonly triggers = [NIGHTLY];
      readonly inputSchema = WaldeInput.none();
      readonly permissions = permissions as never;
      async handler(): Promise<void> {
        try {
          returned = { value: await work(this.cloud() as unknown as Cloud) };
        } catch (error) {
          returned = { error };
        }
      }
    }
    const { context } = simulateSchedule({ triggerId: NIGHTLY.id, taskName });
    await invokeTask(new Charge(), { context: { ...context, event: { ...context.event, id } }, input: undefined });
    const outcome = returned as { readonly value: T } | { readonly error: unknown } | null;
    if (outcome === null || 'error' in outcome) {
      throw outcome?.error ?? new Error('the handler did not run');
    }
    return outcome.value;
  };
  const errorOf = async (work: Work, options: RunOptions = {}): Promise<Stripe.errors.StripeError> => await run(work, options).then(
    () => { throw new Error('it did not fail'); },
    (error: Stripe.errors.StripeError) => error,
  );
  const keys = (): readonly string[] => sent.map(({ idempotencyKey }) => idempotencyKey);

  it("is Stripe's own client, whose requests go out without a key and without anything that the platform does not pass on", async () => {
    answers = [answered({ id: 'cs_1', object: 'checkout.session', url: 'https://checkout.stripe.com/c/pay/1' })];
    const session = await run(async (cloud) => {
      const stripe = cloud.stripe(Stripe);
      expect(stripe).toBeInstanceOf(Stripe);
      return await stripe.checkout.sessions.create({ mode: 'payment', line_items: [{ price: 'price_1', quantity: 1 }], success_url: 'https://shop.example/thanks' });
    });
    expect(session).toMatchObject({ id: 'cs_1', url: 'https://checkout.stripe.com/c/pay/1' });
    expect(session.lastResponse.requestId).toBe('req_1');
    expect(sent).toEqual([{
      task: 'charge', method: 'POST', path: '/v1/checkout/sessions', query: '', stripeVersion: Stripe.API_VERSION,
      body: 'mode=payment&line_items[0][price]=price_1&line_items[0][quantity]=1&success_url=https%3A%2F%2Fshop.example%2Fthanks',
      idempotencyKey: expect.stringMatching(/^walde-[0-9a-f]{64}-1$/),
    }]);
  });

  it('reads page after page, and deletes', async () => {
    answers = [
      answered({ object: 'list', has_more: true, url: '/v1/customers', data: [{ id: 'cus_1' }] }),
      answered({ object: 'list', has_more: false, url: '/v1/customers', data: [{ id: 'cus_2' }] }),
    ];
    const ids = await run(async (cloud) => {
      const stripe = cloud.stripe(Stripe);
      const found = (await stripe.customers.list({ limit: 1, email: 'ada@example.com' }).autoPagingToArray({ limit: 10 })).map(({ id }) => id);
      await stripe.customers.del('cus_1');
      return found;
    });
    expect(ids).toEqual(['cus_1', 'cus_2']);
    expect(sent.map(({ method, path, query, idempotencyKey }) => [method, path, query, idempotencyKey])).toEqual([
      ['GET', '/v1/customers', 'limit=1&email=ada%40example.com', ''],
      ['GET', '/v1/customers', 'limit=1&email=ada%40example.com&starting_after=cus_1', ''],
      ['DELETE', '/v1/customers/cus_1', '', ''],
    ]);
  });

  it("throws Stripe's errors for what Stripe refuses", async () => {
    answers = [{ status: 402, headers: { 'request-id': 'req_9' }, body: JSON.stringify({ error: { type: 'card_error', code: 'card_declined', message: 'Your card was declined.' } }) }];
    const error = await errorOf(async (cloud) => await cloud.stripe(Stripe).paymentIntents.confirm('pi_1'));
    expect(error).toBeInstanceOf(Stripe.errors.StripeCardError);
    expect(error).toMatchObject({ code: 'card_declined', message: '[req_9] Your card was declined.', requestId: 'req_9' });
    expect(sent).toHaveLength(1);
  });

  it.each<readonly [string, StripeRefusal['code'], abstract new (...args: never[]) => Error]>([
    ['a stage without an account', 'walde_no_account', Stripe.errors.StripeInvalidRequestError],
    ['an account that needs attention', 'walde_not_active', Stripe.errors.StripeInvalidRequestError],
    ['a grant that the last push did not have', 'walde_not_granted', Stripe.errors.StripePermissionError],
    ['a task that nobody knows', 'walde_not_identified', Stripe.errors.StripeAuthenticationError],
  ])('throws an error of Stripe with a code of Walde for %s, and asks once', async (_, code, type) => {
    answers = [stripeAnswerOfRefusal({ code, message: 'No.' })];
    const error = await errorOf(customer('Ada'));
    expect(error).toBeInstanceOf(type);
    expect(error).toMatchObject({ code, message: 'No.' });
    expect(sent).toHaveLength(1);
  });

  it.each<readonly [string, Work, StripeRefusal['code'], string]>([
    ['a refund', async (cloud) => await cloud.stripe(Stripe).refunds.create({ payment_intent: 'pi_1' }), 'walde_not_granted', 'The handler Charge does not grant refund on Stripe. Add WaldeStripe.grant().refund() to its readonly permissions.'],
    ['the cancellation of a payment', async (cloud) => await cloud.stripe(Stripe).paymentIntents.cancel('pi_1'), 'walde_not_granted', 'The handler Charge does not grant refund on Stripe. Add WaldeStripe.grant().refund() to its readonly permissions.'],
    ['a read', async (cloud) => await cloud.stripe(Stripe).customers.retrieve('cus_1'), 'walde_not_granted', 'The handler Charge does not grant read on Stripe. Add WaldeStripe.grant().read() to its readonly permissions.'],
    ['a payout', async (cloud) => await cloud.stripe(Stripe).payouts.create({ amount: 1, currency: 'eur' }), 'walde_not_supported', 'Walde does not send this request to Stripe.'],
    ['a card number', async (cloud) => await cloud.stripe(Stripe).paymentMethods.create({ type: 'card', card: { number: '4242', exp_month: 1, exp_year: 2030 } }), 'walde_card_data', 'The request holds a card number.'],
    ['another account', async (cloud) => await cloud.stripe(Stripe).customers.create({}, { stripeAccount: 'acct_2' }), 'walde_not_supported', 'the Stripe account of the stage alone'],
    ['a key of its own', async (cloud) => await cloud.stripe(Stripe).customers.create({}, { apiKey: 'another' }), 'walde_not_supported', 'Leave out apiKey.'],
    ['a file', async (cloud) => await cloud.stripe(Stripe).files.create({ purpose: 'dispute_evidence', file: { data: Buffer.from('a'), name: 'a.txt', type: 'text/plain' } }), 'walde_not_supported', 'and no files.'],
  ])('refuses %s before any request', async (_, work, code, message) => {
    const error = await errorOf(work, { permissions: [WaldeStripe.grant().write()] });
    expect(error).toBeInstanceOf(Stripe.errors.StripeError);
    expect(error.code).toBe(code);
    expect(error.message).toContain(message);
    expect(sent).toEqual([]);
  });

  describe('when the same work runs again', () => {
    it('has the same keys, so that nobody pays twice', async () => {
      const work = inOrder(customer('Ada'), customer('Grace'), customer('Ada'));
      await run(work);
      await run(work);
      const [first, again] = [keys().slice(0, 3), keys().slice(3)];
      expect(again).toEqual(first);
      expect(new Set(first).size).toBe(3);
    });

    it('has the same keys for requests at the same time', async () => {
      const work: Work = async (cloud) => await Promise.all([customer('Ada')(cloud), customer('Ada')(cloud)]);
      await run(work);
      await run(work);
      expect(new Set(keys()).size).toBe(2);
    });

    it('has other keys for another event, task, site and request', async () => {
      await run(customer('Ada'));
      await run(customer('Ada'), { id: 'event-2' });
      await run(customer('Ada'), { taskName: 'archive' });
      await run(customer('Grace'));
      vi.stubEnv('WALDE_SITE_ID', 'site-2');
      await run(customer('Ada'));
      expect(new Set(keys()).size).toBe(5);
    });

    it('keeps a key that the code chose, and gives one to a request without any', async () => {
      const work = inOrder(
        async (cloud) => await cloud.stripe(Stripe).customers.create({ name: 'Ada' }, { idempotencyKey: 'order-7' }),
        async (cloud) => await cloud.stripe(WithoutKeys).customers.create({ name: 'Ada' }),
      );
      await run(work);
      await run(work);
      expect(keys()).toEqual(['order-7', expect.stringMatching(/^walde-/), 'order-7', keys()[1]]);
    });

    it('sends a request that came without a key once, because a repeat of the client could not be told from another request', async () => {
      answers = [stripeAnswerOfRefusal(noAnswer), stripeAnswerOfRefusal(noAnswer)];
      const error = await errorOf(async (cloud) => await cloud.stripe(WithoutKeys).paymentIntents.create({ amount: 100, currency: 'eur' }, { maxNetworkRetries: 2 }));
      expect(error.code).toBe('walde_no_answer');
      expect(keys()).toEqual([expect.stringMatching(/^walde-[0-9a-f]{64}-1$/)]);
    });

    it("sends a request that Stripe's client repeats under the key of the first attempt, and counts it once", async () => {
      answers = [stripeAnswerOfRefusal(noAnswer), stripeAnswerOfRefusal({ code: 'walde_rate_limited', message: 'Wait.' })];
      await run(inOrder(customer('Ada'), customer('Ada')));
      const [first, second, third, other] = keys();
      expect([second, third]).toEqual([first, first]);
      expect(other).toBe(first!.replace(/-1$/, '-2'));
    });
  });

  describe('in an API, which nothing runs again', () => {
    const inApi = async (work: Work): Promise<unknown> => {
      let error: unknown = new Error('the handler did not run');
      class Checkout extends WaldeApi<undefined, null> {
        readonly inputSchema = WaldeInput.none();
        readonly permissions = ALL as never;
        async handler(): Promise<null> {
          error = await work(this.cloud() as unknown as Cloud).then(() => null, (failure: unknown) => failure);
          return null;
        }
      }
      const source = { kind: 'http-api', method: 'POST', path: '/api/checkout', requestId: 'r-1', sourceIp: '', userAgent: '' } as const;
      await invokeTask(new Checkout(), { context: createTaskContext({ taskName: 'checkout', taskKind: 'api', source }) as never, input: undefined });
      return error;
    };

    it("leaves the keys of Stripe's client alone, and the client repeats under them", async () => {
      answers = [stripeAnswerOfRefusal(noAnswer)];
      expect(await inApi(customer('Ada'))).toBeNull();
      expect(keys()).toEqual([expect.stringMatching(/^stripe-node-retry-/), keys()[0]]);
    });

    it.each<readonly [string, StripeAnswer]>([
      ['nobody answers', stripeAnswerOfRefusal(noAnswer)],
      ['Walde has too many calls', stripeAnswerOfRefusal({ code: 'walde_rate_limited', message: 'Wait.' })],
      ['Stripe fails and asks for a repeat', { status: 500, headers: { 'stripe-should-retry': 'true' }, body: JSON.stringify({ error: { type: 'api_error', message: 'Oops.' } }) }],
      ['Stripe fails', { status: 503, headers: {}, body: JSON.stringify({ error: { type: 'api_error', message: 'Oops.' } }) }],
      ['Stripe has a conflict', { status: 409, headers: {}, body: JSON.stringify({ error: { type: 'idempotency_error', message: 'Oops.' } }) }],
    ])('never sends a POST without a key twice, when %s', async (_, answer) => {
      answers = [answer, answer, answer];
      expect(await inApi(async (cloud) => await cloud.stripe(WithoutKeys).paymentIntents.create({ amount: 100, currency: 'eur' }, { maxNetworkRetries: 2 }))).toBeInstanceOf(Stripe.errors.StripeError);
      expect(keys()).toEqual(['']);
    });

    it('sends a read again, which changes nothing', async () => {
      answers = [stripeAnswerOfRefusal(noAnswer)];
      expect(await inApi(async (cloud) => await cloud.stripe(WithoutKeys).customers.retrieve('cus_1'))).toBeNull();
      expect(sent).toHaveLength(2);
    });
  });

  it('tells which account the stage uses to a task that may read', async () => {
    expect((await run(async (cloud) => await cloud.stripeAccount().get().resolve())).unwrap()).toEqual(ACCOUNT);
    const refused = await run(async (cloud) => (await cloud.stripeAccount().get().resolve()).unwrapErr() as WaldeError, { permissions: [WaldeStripe.grant().write()] });
    expect(refused).toBeInstanceOf(WaldeStripeAccessError);
    expect(refused.message).toBe('The handler Charge does not grant read on Stripe, which stripeAccount().get needs. Add WaldeStripe.grant().read() to its readonly permissions.');
  });

  it('is not for a tool of an agent', async () => {
    const failures: string[] = [];
    class Refund extends WaldeTool<unknown, { readonly done: boolean }> {
      readonly description = 'Pays back.';
      readonly inputSchema = z.object({});
      readonly outputSchema = z.object({ done: z.boolean() });
      readonly permissions = ALL as never;
      async handler(): Promise<{ readonly done: boolean }> {
        const cloud = this.cloud() as unknown as Cloud;
        await cloud.stripe(Stripe).refunds.create({ payment_intent: 'pi_1' }).catch((error: Error) => failures.push(error.message));
        failures.push((await cloud.stripeAccount().get().resolve()).unwrapErr().message);
        return { done: false };
      }
    }
    await new ToolRuntime({ toolName: 'refund' }).invoke(new Refund(), {}, { logger: new RecordingTaskLogger(), signal: new AbortController().signal, run: createToolRun() });
    expect(failures).toEqual(Array(2).fill('A tool of an agent cannot use the Stripe account of the stage. Call Stripe from a task or an API.'));
    expect(sent).toEqual([]);
  });

  it('is not there on a machine that the platform does not run', async () => {
    resetDefaultWaldeStripeGatewayFactory();
    const error = await errorOf(customer('Ada'));
    expect(error).toMatchObject({ code: 'walde_not_supported', message: 'Stripe is not available here. Push this task, and call it on the site.' });
  });

  it('needs the class of the package', async () => {
    const error = await run(async (cloud) => cloud.stripe({} as never)).catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(WaldeUsageError);
    expect((error as Error).message).toBe("stripe() needs the class of the package stripe: import Stripe from 'stripe', and call this.cloud().stripe(Stripe).");
  });
});
