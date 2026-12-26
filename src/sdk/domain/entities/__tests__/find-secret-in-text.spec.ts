import { describe, expect, it } from 'vitest';

import { findSecretInText } from '../find-secret-in-text';

const KEY = { name: 'STRIPE_SECRET_KEY', value: 'sk_live_9' };

describe('findSecretInText', () => {
  it.each([
    ['a value', JSON.stringify({ note: 'key sk_live_9 used' })],
    ['a member name', JSON.stringify({ sk_live_9: true })],
  ])('finds a secret in %s', (_case, text) => {
    expect(findSecretInText(text, [KEY])).toBe('STRIPE_SECRET_KEY');
  });

  it('finds a secret with a quote, a backslash and a line end in the form JSON gives it', () => {
    const secret = { name: 'PEM', value: 'a"b\\c\nd' };
    expect(findSecretInText(JSON.stringify({ key: secret.value }), [secret])).toBe('PEM');
  });

  it('names the one that is there, and finds a secret that reads as a number', () => {
    expect(findSecretInText('{"pin":4711}', [KEY, { name: 'PIN', value: '4711' }])).toBe('PIN');
  });

  it('answers null for a text without a secret, and skips an empty secret', () => {
    expect(findSecretInText('{"refundId":"re_1"}', [KEY, { name: 'EMPTY', value: '' }])).toBeNull();
  });
});
