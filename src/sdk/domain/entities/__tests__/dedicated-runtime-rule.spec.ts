import { describe, expect, it } from 'vitest';

import {
  DEDICATED_RUNTIME_DEFAULTS,
  DEDICATED_RUNTIME_LIMITS,
  isDedicatedRuntimeMemoryMb,
  isDedicatedRuntimeTimeoutSeconds,
} from '../dedicated-runtime-rule';

/** The API keeps a copy of the module, which a parity test in `packages/api` holds to this one. */
describe('the dedicated runtime rule', () => {
  it('keeps 512 MB and 30 seconds as the defaults, inside the limits of an API', () => {
    expect(DEDICATED_RUNTIME_DEFAULTS).toEqual({ memoryMb: 512, timeoutSeconds: 30 });
    expect(isDedicatedRuntimeMemoryMb(DEDICATED_RUNTIME_DEFAULTS.memoryMb)).toBe(true);
    expect(DEDICATED_RUNTIME_DEFAULTS.timeoutSeconds).toBeLessThanOrEqual(DEDICATED_RUNTIME_LIMITS.maxHttpApiTimeoutSeconds);
  });

  it('accepts any whole number of megabytes from 256 to 3008', () => {
    for (const memory of [256, 257, 1769, 3008]) {
      expect(isDedicatedRuntimeMemoryMb(memory)).toBe(true);
    }
    for (const memory of [255, 3009, 10240, 512.5, 0, -512, Number.NaN, Number.POSITIVE_INFINITY, '512', null, undefined]) {
      expect(isDedicatedRuntimeMemoryMb(memory)).toBe(false);
    }
  });

  it('accepts any whole number of seconds from 1 to 900', () => {
    for (const timeout of [1, 30, 31, 900]) {
      expect(isDedicatedRuntimeTimeoutSeconds(timeout)).toBe(true);
    }
    for (const timeout of [0, 901, 1.5, '30', undefined]) {
      expect(isDedicatedRuntimeTimeoutSeconds(timeout)).toBe(false);
    }
  });
});
