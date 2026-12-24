import { describe, expect, it, vi } from 'vitest';

import { WaldeRawRequest } from '../raw-request';
import { WaldeInput } from '../task-input';

/**
 * `WaldeInput` is the zero-dependency way a Task declares its input schema.
 * `none()` covers a Task that takes no payload without importing a schema
 * library; `unknown()` is the explicit escape hatch that validates nothing.
 */
describe('WaldeInput.none', () => {
  it('accepts undefined and hands it to the handler as undefined', () => {
    const result = WaldeInput.none().safeParse(undefined);

    expect(result).toEqual({ success: true, data: undefined });
  });

  it.each([null, 0, '', false, {}, [], 'payload'])('refuses %j with one issue naming the expectation', (input) => {
    const result = WaldeInput.none().safeParse(input);

    expect(result.success).toBe(false);
    expect(result.error?.issues).toEqual([{ path: [], message: 'Expected no input (undefined)' }]);
    expect(result.data).toBeUndefined();
  });

  it('returns a frozen schema nobody can reshape between two calls', () => {
    const schema = WaldeInput.none();

    expect(Object.isFrozen(schema)).toBe(true);
    expect(Object.isFrozen(WaldeInput.none())).toBe(true);
  });
});

describe('WaldeInput.unknown', () => {
  it.each([undefined, null, 0, 'text', { orderId: 'a-1' }, [1, 2]])('accepts %j as it is, without inspecting it', (input) => {
    const result = WaldeInput.unknown().safeParse(input);

    expect(result).toEqual({ success: true, data: input });
  });

  it('returns a frozen schema', () => {
    expect(Object.isFrozen(WaldeInput.unknown())).toBe(true);
  });
});

describe('WaldeInput', () => {
  it('is frozen itself', () => {
    expect(Object.isFrozen(WaldeInput)).toBe(true);
  });
});

describe('WaldeInput.rawRequest', () => {
  const params = { method: 'POST', path: '/_walde/api/hook', query: '', headers: {}, body: new Uint8Array() };

  it('hands a raw request to the handler as it is', () => {
    const request = new WaldeRawRequest(params);
    expect(WaldeInput.rawRequest().safeParse(request).data).toBe(request);
  });

  it('accepts a request of a second copy of the SDK, as under walde dev', async () => {
    vi.resetModules();
    const other = await import('../raw-request');
    expect(other.WaldeRawRequest).not.toBe(WaldeRawRequest);
    expect(WaldeInput.rawRequest().safeParse(new other.WaldeRawRequest(params)).success).toBe(true);
  });

  it.each([undefined, null, 'body', params])('refuses %j, naming the test helper', (input) => {
    const result = WaldeInput.rawRequest().safeParse(input);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0].message).toContain('simulateRawRequest()');
  });

  it('returns a frozen schema', () => {
    expect(Object.isFrozen(WaldeInput.rawRequest())).toBe(true);
  });
});
