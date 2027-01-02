import { describe, expect, it } from 'vitest';

import { CONTAINER_POOL_DEFAULTS, CONTAINER_POOL_LIMITS, CONTAINER_SIZES, maxPoolRunsPerContainer, poolMemoryPerRunMb, type ContainerSize } from '../container-runtime-rule';

describe('the memory of a run in a container pool', () => {
  it.each(Object.keys(CONTAINER_SIZES) as ContainerSize[])('lets %s hold as many runs as get the least memory, and not one more', (size) => {
    const most = maxPoolRunsPerContainer(size);
    expect(poolMemoryPerRunMb(size, most)).toBeGreaterThanOrEqual(CONTAINER_POOL_LIMITS.minMemoryPerRunMb);
    expect(most === CONTAINER_POOL_LIMITS.maxRunsPerContainer || poolMemoryPerRunMb(size, most + 1) < CONTAINER_POOL_LIMITS.minMemoryPerRunMb).toBe(true);
  });

  it('is 409 MB for 10 runs in m1.medium', () => {
    expect(poolMemoryPerRunMb('m1.medium', 10)).toBe(409);
  });

  it('allows what the load test found: 10 runs without a declaration, at most 12 in c1.medium and 24 in m1.medium', () => {
    expect(CONTAINER_POOL_DEFAULTS.runsPerContainer).toBe(10);
    expect([maxPoolRunsPerContainer('c1.medium'), maxPoolRunsPerContainer('m1.medium')]).toEqual([12, 24]);
  });
});
