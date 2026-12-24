import { describe, expect, it } from 'vitest';

import { decodeFeedToken, encodeFeedToken } from '@/sdk/domain/entities/feed-token';

const encode = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url');

describe('the feed token', () => {
  it('is the base64url form of its three fields, without padding', () => {
    const encoded = encodeFeedToken({ idToken: 'a.b.c', params: { orderId: 'è-42?>' } });
    expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'))).toEqual({ v: 1, idToken: 'a.b.c', params: { orderId: 'è-42?>' } });
  });

  it('reads back what it wrote, also without a session or parameters', () => {
    expect(decodeFeedToken(encodeFeedToken({ idToken: '', params: {} }))).toEqual({ v: 1, idToken: '', params: {} });
    expect(decodeFeedToken(encodeFeedToken({ idToken: 'x', params: { n: 1, b: true, s: '日本' } }))).toEqual({ v: 1, idToken: 'x', params: { n: 1, b: true, s: '日本' } });
  });

  it.each([
    ['the empty text', ''],
    ['text that is no base64url', '%%%'],
    ['bytes that are no UTF-8', Buffer.from([0xff, 0xfe]).toString('base64url')],
    ['no object', encode('x')],
    ['another version', encode({ v: 2, idToken: '', params: {} })],
    ['no ID token', encode({ v: 1, params: {} })],
    ['parameters that are an array', encode({ v: 1, idToken: '', params: [] })],
    ['no parameters', encode({ v: 1, idToken: '' })],
  ])('answers null for %s', (_case, text) => {
    expect(decodeFeedToken(text)).toBeNull();
  });
});
