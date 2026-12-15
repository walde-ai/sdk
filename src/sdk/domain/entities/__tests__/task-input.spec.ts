import { describe, expect, it } from 'vitest';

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
