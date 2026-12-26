import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TaskTimeoutError, localTaskHost, runWithTaskTimeout, withTaskTimeout } from '../run-with-task-timeout';

const NO_DEBUGGER = (): boolean => false;
const never = (): Promise<never> => new Promise(() => undefined);

describe('runWithTaskTimeout', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('answers what the run answers before the deadline, and leaves no timer behind', async () => {
    await expect(runWithTaskTimeout({ run: async () => 'done', timeoutSeconds: 30, debuggerAttached: NO_DEBUGGER })).resolves.toBe('done');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rejects with the run\'s own error, and leaves no timer behind', async () => {
    const run = async (): Promise<never> => { throw new Error('crm unreachable'); };
    await expect(runWithTaskTimeout({ run, timeoutSeconds: 30, debuggerAttached: NO_DEBUGGER })).rejects.toThrow('crm unreachable');
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    [1, '1 second'],
    [30, '30 seconds'],
    [60, '1 minute'],
    [90, '90 seconds'],
    [600, '10 minutes'],
  ])('stops waiting after %i seconds and says so', async (timeoutSeconds, described) => {
    let settled = false;
    const outcome = runWithTaskTimeout({ run: never, timeoutSeconds, debuggerAttached: NO_DEBUGGER })
      .catch((error: unknown) => error)
      .finally(() => { settled = true; });

    await vi.advanceTimersByTimeAsync(timeoutSeconds * 1000 - 1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    const error = await outcome;
    expect(error).toBeInstanceOf(TaskTimeoutError);
    expect((error as Error).message).toBe(`Task timed out after ${described}; the handler may still be running`);
  });

  it('applies no deadline while a debugger is attached', async () => {
    let finish: (value: string) => void = () => undefined;
    const outcome = runWithTaskTimeout({
      run: () => new Promise<string>((resolve) => { finish = resolve; }),
      timeoutSeconds: 1,
      debuggerAttached: () => true,
    });
    await vi.advanceTimersByTimeAsync(3_600_000);
    finish('after the breakpoint');
    await expect(outcome).resolves.toBe('after the breakpoint');
  });
});

describe('withTaskTimeout', () => {
  class Import {
    readonly rows = 3;
    constructor(private readonly work: (input: string) => Promise<string>) {}
    async handler(input: string): Promise<string> {
      return `${await this.work(input)} (${this.rows})`;
    }
  }

  it('keeps the instance, its members and the handler\'s input and answer', async () => {
    const instance = new Import(async (input) => `read ${input}`);
    const bounded = withTaskTimeout(instance, { timeoutSeconds: 1, debuggerAttached: NO_DEBUGGER });

    expect(bounded).toBe(instance);
    await expect(bounded.handler('prices')).resolves.toBe('read prices (3)');
  });

  it('tells its caller about a timeout, and about no other failure', async () => {
    const onTimeout = vi.fn();
    const failing = withTaskTimeout(new Import(async () => { throw new Error('no file'); }), { timeoutSeconds: 0.01, onTimeout, debuggerAttached: NO_DEBUGGER });
    await expect(failing.handler('prices')).rejects.toThrow('no file');
    expect(onTimeout).not.toHaveBeenCalled();

    const slow = withTaskTimeout(new Import(never), { timeoutSeconds: 0.01, onTimeout, debuggerAttached: NO_DEBUGGER });
    await expect(slow.handler('prices')).rejects.toBeInstanceOf(TaskTimeoutError);
    expect(onTimeout).toHaveBeenCalledTimes(1);
  });
});

describe('localTaskHost', () => {
  it('counts the task\'s own timeout down, as Lambda\'s context does', () => {
    vi.useFakeTimers();
    try {
      const host = localTaskHost({ taskName: 'import-prices', timeoutSeconds: 30, debuggerAttached: NO_DEBUGGER });
      expect(host).toMatchObject({ functionName: 'import-prices' });
      expect(host?.getRemainingTimeInMillis()).toBe(30_000);
      vi.advanceTimersByTime(29_000);
      expect(host?.getRemainingTimeInMillis()).toBe(1_000);
      vi.advanceTimersByTime(5_000);
      expect(host?.getRemainingTimeInMillis()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('is absent while a debugger is attached, because no limit applies', () => {
    expect(localTaskHost({ taskName: 'import-prices', timeoutSeconds: 30, debuggerAttached: () => true })).toBeUndefined();
  });
});
