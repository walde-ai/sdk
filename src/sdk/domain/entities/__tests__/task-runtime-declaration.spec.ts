import { describe, expect, it } from 'vitest';

import { RUNTIME_BRAND, WaldeRuntime } from '../task-runtime-declaration';
import * as browser from '../../../../browser';

describe('WaldeRuntime.dedicated', () => {
  it('answers a frozen value of the dedicated kind that carries the brand', () => {
    const runtime = WaldeRuntime.dedicated({ memory: 1024, timeout: '5m' });

    expect(runtime).toEqual({ [RUNTIME_BRAND]: true, kind: 'dedicated', options: { memory: 1024, timeout: '5m' } });
    expect(Object.isFrozen(runtime)).toBe(true);
    expect(Object.isFrozen(runtime.options)).toBe(true);
  });

  it('brands under a registered symbol, so two copies of the SDK recognize each other\'s runtimes', () => {
    expect(RUNTIME_BRAND).toBe(Symbol.for('walde.task.runtime'));
  });

  it('keeps the options as written, a wrong one included, and copies them', () => {
    const options = { memory: 100, timeout: '1h' as const };
    const runtime = WaldeRuntime.dedicated(options);
    options.memory = 1024;

    expect(runtime.options).toEqual({ memory: 100, timeout: '1h' });
    expect(WaldeRuntime.dedicated().options).toEqual({});
  });

  it('is part of the browser-safe entry', () => {
    expect(browser.WaldeRuntime).toBe(WaldeRuntime);
  });
});

describe('WaldeRuntime.grouped and WaldeRuntime.pooled', () => {
  it.each(['grouped', 'pooled'] as const)('answers a frozen, branded value of the %s kind with the name and the options as written', (kind) => {
    const options = { memory: 1024 };
    const runtime = WaldeRuntime[kind]('orders', options);
    options.memory = 256;

    expect(runtime).toEqual({ [RUNTIME_BRAND]: true, kind, name: 'orders', options: { memory: 1024 } });
    expect(Object.isFrozen(runtime)).toBe(true);
    expect(Object.isFrozen(runtime.options)).toBe(true);
    expect(WaldeRuntime[kind]('orders').options).toEqual({});
  });
});

describe('WaldeRuntime.job', () => {
  it('answers a frozen, branded value with the options as written', () => {
    const runtime = WaldeRuntime.job({ size: 'm1.large', timeout: '2h', disk: 50 });

    expect(runtime).toEqual({ [RUNTIME_BRAND]: true, kind: 'job', options: { size: 'm1.large', timeout: '2h', disk: 50 } });
    expect(Object.isFrozen(runtime)).toBe(true);
    expect(Object.isFrozen(runtime.options)).toBe(true);
  });
});

describe('WaldeRuntime.containerPool', () => {
  it('answers a frozen, branded value with the name and the options as written', () => {
    const runtime = WaldeRuntime.containerPool('shared', { size: 'm1.medium', minWarm: 1 });

    expect(runtime).toEqual({ [RUNTIME_BRAND]: true, kind: 'container-pool', name: 'shared', options: { size: 'm1.medium', minWarm: 1 } });
    expect(Object.isFrozen(runtime)).toBe(true);
    expect(Object.isFrozen(runtime.options)).toBe(true);
  });
});
