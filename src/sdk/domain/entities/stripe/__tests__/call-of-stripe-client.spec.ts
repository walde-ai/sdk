import { describe, expect, it } from 'vitest';

import { KEY_IN_THE_CLIENT, readStripeClientCall } from '../call-of-stripe-client';

const CALL = {
  url: 'https://api.stripe.com/v1/customers?limit=1&email=a%40b.example',
  method: 'get',
  headers: { 'authorization': `Bearer ${KEY_IN_THE_CLIENT}`, 'stripe-version': '2026-11-19.clover', 'user-agent': 'Stripe/v1 NodeBindings/23.4.0' },
  body: '',
};

describe('readStripeClientCall', () => {
  it('takes what the platform passes on, and leaves the rest', () => {
    expect(readStripeClientCall(CALL)).toEqual({
      kind: 'request',
      request: { method: 'GET', path: '/v1/customers', query: 'limit=1&email=a%40b.example', body: '', idempotencyKey: '', stripeVersion: '2026-11-19.clover' },
    });
    expect(readStripeClientCall({ ...CALL, url: 'https://api.stripe.com:443/v1/refunds', method: 'POST', body: 'charge=ch_1', headers: { ...CALL.headers, 'idempotency-key': 'order-7' } })).toMatchObject({
      request: { method: 'POST', path: '/v1/refunds', query: '', body: 'charge=ch_1', idempotencyKey: 'order-7' },
    });
  });

  it.each([
    ['another host', { url: 'https://files.stripe.com/v1/files' }],
    ['a host that only looks alike', { url: 'https://api.stripe.com.evil.example/v1/customers' }],
    ['another port', { url: 'https://api.stripe.com:8443/v1/customers' }],
    ['a connection without encryption', { url: 'http://api.stripe.com/v1/customers' }],
    ['a file', { body: null }],
    ['another account', { headers: { ...CALL.headers, 'stripe-account': 'acct_2' } }],
    ['another context', { headers: { ...CALL.headers, 'stripe-context': 'acct_2' } }],
    ['a key of the code', { headers: { ...CALL.headers, authorization: 'Bearer another' } }],
    ['no key', { headers: {} }],
  ])('refuses %s', (_, change) => {
    const reading = readStripeClientCall({ ...CALL, ...change });
    expect(reading.kind).toBe('refused');
    expect(JSON.stringify(reading)).not.toContain('another"');
  });
});
