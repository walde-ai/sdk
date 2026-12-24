import { describe, expect, it } from 'vitest';

import {
  CLOUD_API_PATH_MAX_LENGTH,
  CLOUD_API_PATH_MAX_PARTS,
  cloudApiPathConflict,
  readCloudApiPath,
} from '../cloud-api-path';

const read = (declared: unknown, name = 'stripe-webhook') => readCloudApiPath({ name, declared });
const syntax = (value: string): string =>
  `declares the path ${value}; a path is 1 to 5 parts joined by "/", at most 120 characters, and each part is lowercase letters, digits or dashes that never start or end with a dash, such as "webhooks/stripe".`;

describe('readCloudApiPath', () => {
  it('answers the declared path, and the name of an API that declares none', () => {
    expect(read('webhooks/stripe')).toEqual({ ok: true, path: 'webhooks/stripe' });
    expect(read('stripe-webhook')).toEqual({ ok: true, path: 'stripe-webhook' });
    expect(read(undefined)).toEqual({ ok: true, path: 'stripe-webhook' });
    expect(read('v1/ping')).toEqual({ ok: true, path: 'v1/ping' });
    expect(read('pings')).toEqual({ ok: true, path: 'pings' });
  });

  it('accepts 5 parts and 120 characters, and refuses one more of either', () => {
    expect([CLOUD_API_PATH_MAX_PARTS, CLOUD_API_PATH_MAX_LENGTH]).toEqual([5, 120]);
    expect(read('a/b/c/d/e').ok).toBe(true);
    expect(read('a/b/c/d/e/f')).toEqual({ ok: false, refusal: syntax('"a/b/c/d/e/f"') });

    const longest = `${'a'.repeat(59)}/${'b'.repeat(60)}`;
    expect(longest).toHaveLength(120);
    expect(read(longest).ok).toBe(true);
    const tooLong = `${'a'.repeat(60)}/${'b'.repeat(60)}`;
    expect(read(tooLong)).toEqual({ ok: false, refusal: syntax(`"${tooLong}"`) });
    expect(read('a'.repeat(61)).ok).toBe(false);
  });

  it.each([
    ['', '""'], ['Webhooks/{id}', '"Webhooks/{id}"'], ['webhooks//stripe', '"webhooks//stripe"'], ['webhooks/', '"webhooks/"'],
    ['-a', '"-a"'], ['a/b-', '"a/b-"'], ['a b', '"a b"'], ['a/*', '"a/*"'], ['a/_status', '"a/_status"'], ['a\n', '"a\\n"'],
    [42, '42'], [null, 'null'], [true, 'true'], [{}, 'of type object'], [() => 'a', 'of type function'],
  ])('refuses %j as a path', (value, shown) => {
    expect(read(value)).toEqual({ ok: false, refusal: syntax(shown) });
  });

  it.each(['/webhooks/stripe', '/_walde/api/webhooks/stripe', '_walde/api/webhooks/stripe'])('refuses %s, which holds more than what follows the prefix', (value) => {
    expect(read(value)).toEqual({ ok: false, refusal: `declares the path "${value}"; write only what follows /_walde/api/, such as "webhooks/stripe".` });
  });

  it('refuses a first part that API Gateway answers itself, declared or taken from the name', () => {
    for (const value of ['ping', 'sping', 'ping/stripe']) {
      expect(read(value)).toEqual({ ok: false, refusal: `declares the path "${value}"; API Gateway answers /ping and /sping itself as its health check, so a path cannot start with them.` });
    }
    expect(read(undefined, 'ping')).toEqual({ ok: false, refusal: expect.stringContaining('the route name "ping" is reserved') });
    expect(read('health/live', 'ping')).toEqual({ ok: true, path: 'health/live' });
  });
});

describe('cloudApiPathConflict', () => {
  it('finds none among distinct paths, an API at its own name included', () => {
    expect(cloudApiPathConflict([{ name: 'a', path: 'a' }, { name: 'b', path: 'hooks/a' }, { name: 'c', path: 'hooks/b' }])).toBeNull();
  });

  it('finds two APIs that declare one path', () => {
    expect(cloudApiPathConflict([{ name: 'b', path: 'hooks/x' }, { name: 'a', path: 'hooks/x' }])).toEqual({ kind: 'same-path', path: 'hooks/x', api: 'a', other: 'b' });
  });

  it("finds a path that is another API's name, also when that API has a path of its own", () => {
    for (const path of ['get-order', 'orders/get']) {
      expect(cloudApiPathConflict([{ name: 'get-order', path }, { name: 'z', path: 'get-order' }])).toEqual({ kind: 'api-name', path: 'get-order', api: 'z', other: 'get-order' });
    }
  });
});
