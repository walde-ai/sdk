import { describe, expect, it, vi } from 'vitest';

import { WaldeConfigurationError, WaldeStripeAccessError, WaldeStripeError, WaldeSystemError, WaldeUsageError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import { DeployedStripeGatewayFactory } from '../deployed-stripe-gateway-factory';
import { DeployedTaskAccess } from '../deployed-task-access';
import { HttpStripeGateway } from '../http-stripe-gateway';
import { ENDPOINT, json, network, type Reply, text, unreachable } from './task-call-fixtures';

const REQUEST = { method: 'POST', path: '/v1/customers', query: '', body: 'name=Ada', idempotencyKey: 'key-1', stripeVersion: '2026-11-19.clover' } as const;
const ACCOUNT = { accountId: 'acct_1', mode: 'live', publishableKey: 'the publishable key' } as const;
const STRIPE_ANSWER = { status: 402, headers: { 'request-id': 'req_1' }, body: '{"error":{"type":"card_error"}}' };
const refused = (status: number, code: string): Reply => json(status, { message: `stripe/${code}: No.`, error: { code, message: 'No.' } });

function gateway(replies: readonly Reply[], tokenOf: () => Promise<string> = async () => 'secret-token') {
  const net = network(replies);
  const tokens = { token: vi.fn(tokenOf), forget: vi.fn() };
  return { ...net, tokens, stripe: new HttpStripeGateway({ ...net.dependencies, endpoint: ENDPOINT, tokens }, { task: 'charge' }) };
}
const told = (answer: { readonly status: number; readonly headers: Readonly<Record<string, string>>; readonly body: string }) => {
  const { error } = JSON.parse(answer.body) as { readonly error: { readonly code: string; readonly message: string } };
  return { status: answer.status, retry: answer.headers['stripe-should-retry'], code: error.code, message: error.message };
};
const UNKNOWN = 'Whether Stripe did what was asked is unknown.';

describe('HttpStripeGateway', () => {
  it('names the task and the token, and never the site or the account', async () => {
    const { stripe, sent } = gateway([json(200, { payload: STRIPE_ANSWER }), json(200, { payload: ACCOUNT })]);
    expect(await stripe.send(REQUEST)).toEqual(STRIPE_ANSWER);
    expect(await stripe.account()).toEqual(ACCOUNT);
    const headers = { 'Content-Type': 'application/json', 'Authorization': 'Bearer secret-token', 'Walde-Task': 'charge' };
    const url = `${ENDPOINT}/v1/task/stripe/requests`;
    expect(sent.map(({ url: address, body, headers: given }) => ({ url: address, body, headers: given }))).toEqual([
      { url, headers, body: { apiVersion: '2026-12-30', operation: 'forward', payload: REQUEST } },
      { url, headers, body: { apiVersion: '2026-12-30', operation: 'account' } },
    ]);
  });

  it.each<readonly [string, Reply, object]>([
    ['nobody answers', unreachable, { status: 504, retry: 'true', code: 'walde_no_answer', message: `Walde did not confirm the request to Stripe: it could not be reached (ECONNRESET). ${UNKNOWN}` }],
    ['the gateway of AWS gives up', json(504, { message: 'Endpoint request timed out' }), { status: 504, retry: 'true', code: 'walde_no_answer', message: `Walde did not confirm the request to Stripe: it answered 504. ${UNKNOWN}` }],
    ['the answer is no answer of Stripe', json(200, { payload: { status: 'ok' } }), { status: 504, retry: 'true', code: 'walde_no_answer', message: `Walde did not confirm the request to Stripe: its answer could not be read. ${UNKNOWN}` }],
    ['the platform has no such route', json(404, { message: 'Not Found' }), { status: 504, retry: 'true', code: 'walde_no_answer', message: `Walde did not confirm the request to Stripe: it answered 404. ${UNKNOWN}` }],
    ['the platform gives a reason', refused(424, 'walde_no_answer'), { status: 504, retry: 'true', code: 'walde_no_answer', message: 'No.' }],
    ['the site has too many calls', refused(429, 'walde_rate_limited'), { status: 429, retry: 'true', code: 'walde_rate_limited', message: 'No.' }],
    ['all sites have too many calls', json(429, { message: 'Too Many Requests' }), { status: 429, retry: 'true', code: 'walde_rate_limited', message: 'Walde has too many calls to Stripe at the moment.' }],
    ['the stage has no account', refused(404, 'walde_no_account'), { status: 400, retry: 'false', code: 'walde_no_account', message: 'No.' }],
    ['the grant is missing', refused(403, 'walde_not_granted'), { status: 403, retry: 'false', code: 'walde_not_granted', message: 'No.' }],
    ['the platform refuses without a code', json(403, { message: 'Forbidden' }), { status: 403, retry: 'false', code: 'walde_not_granted', message: 'Forbidden' }],
  ])('sends once and answers as Stripe would, when %s', async (_, reply, expected) => {
    const { stripe, sent } = gateway([reply]);
    const answer = await stripe.send(REQUEST);
    expect(told(answer)).toEqual(expected);
    expect(JSON.stringify(answer)).not.toContain('secret-token');
    expect(sent).toHaveLength(1);
  });

  it('renews a token that the platform does not take, because nothing was done, and gives up on the second', async () => {
    const renewed = gateway([text(401, '{}'), json(200, { payload: STRIPE_ANSWER })]);
    expect(await renewed.stripe.send(REQUEST)).toEqual(STRIPE_ANSWER);
    expect(renewed.tokens.forget).toHaveBeenCalledWith('secret-token');
    expect(told(await gateway([text(401, '{}'), text(401, '{}')]).stripe.send(REQUEST))).toEqual({
      status: 401, retry: 'false', code: 'walde_not_identified', message: 'This task could not be identified. Push the site again.',
    });
  });

  it('answers as Stripe would when the task cannot identify itself, and sends nothing', async () => {
    const lost = gateway([], async () => { throw new WaldeSystemError('Walde did not answer.', undefined); });
    expect(told(await lost.stripe.send(REQUEST))).toMatchObject({ status: 504, code: 'walde_no_answer', message: 'Walde did not answer.' });
    const unknown = gateway([], async () => { throw new WaldeConfigurationError('Push the site again.'); });
    expect(told(await unknown.stripe.send(REQUEST))).toMatchObject({ status: 401, code: 'walde_not_identified', message: 'Push the site again.' });
    expect([...lost.sent, ...unknown.sent]).toEqual([]);
  });

  it.each<readonly [string, Reply, new (...args: never[]) => WaldeError, object]>([
    ['a stage without an account', refused(404, 'walde_no_account'), WaldeStripeError, { reason: 'no-account', message: 'No.' }],
    ['an account that needs attention', refused(409, 'walde_not_active'), WaldeStripeError, { reason: 'not-active' }],
    ['too many calls', refused(429, 'walde_rate_limited'), WaldeStripeError, { reason: 'rate-limited' }],
    ['a missing grant', refused(403, 'walde_not_granted'), WaldeStripeAccessError, { message: 'No.' }],
    ['a platform that does not answer', unreachable, WaldeSystemError, {}],
    ['an answer without an account', json(200, { payload: { accountId: 'acct_1' } }), WaldeSystemError, {}],
  ])('explains to a task that asks for the account: %s', async (_, reply, type, members) => {
    const error = await gateway([reply]).stripe.account().catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(type);
    expect(error).toMatchObject(members);
  });

  it('is not there on a machine that the platform does not run', () => {
    const { dependencies } = network([]);
    const access = new DeployedTaskAccess({ ...dependencies, readEnvironment: () => undefined, signer: { sign: vi.fn() } as never });
    expect(() => new DeployedStripeGatewayFactory(access).create({ task: 'charge' })).toThrow(WaldeUsageError);
  });
});
