import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { StepTimeoutError, stepTimeoutFrom } from '@/sdk/domain/entities/step-timeout';
import { runWithStepTimeout } from '../run-with-step-timeout';

const NOW = Date.parse('2026-12-24T10:00:00.000Z');
const DAY_MS = 86_400_000;

describe('runWithStepTimeout', () => {
  let lateErrors: unknown[];

  interface Run<T> {
    readonly seconds: number;
    readonly endsAfterMs: number;
    readonly end: () => T;
    readonly hostStopsAt?: number;
  }

  /** Runs a handler with a timeout of `seconds`, which ends after `endsAfterMs` with `end`. */
  const run = <T>({ seconds, endsAfterMs, end, hostStopsAt }: Run<T>): Promise<T> => {
    const running = runWithStepTimeout({
      timeout: stepTimeoutFrom({ seconds, receivedAt: Date.now() }),
      hostStopsAt: hostStopsAt === undefined ? Infinity : hostStopsAt,
      handler: () => new Promise<T>((resolve, reject) => {
        setTimeout(() => {
          try {
            resolve(end());
          } catch (error) {
            reject(error as Error);
          }
        }, endsAfterMs);
      }),
      onLateError: (error) => lateErrors.push(error),
    });
    // The test waits for the end only after it has moved the clock.
    running.catch(() => undefined);
    return running;
  };
  const boom = new Error('boom');
  const fail = (): never => {
    throw boom;
  };

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    lateErrors = [];
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([['before the time is over', 9_999], ['in the two seconds after it', 11_999]])('answers what the handler returns %s', async (_, endsAfterMs) => {
    const running = run({ seconds: 10, endsAfterMs, end: () => 'done' });
    await vi.advanceTimersByTimeAsync(endsAfterMs);
    await expect(running).resolves.toBe('done');
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([['before the time is over', 9_999], ['in the two seconds after it', 11_999]])('fails with the error of the handler itself %s', async (_, endsAfterMs) => {
    const running = run({ seconds: 10, endsAfterMs, end: fail });
    await vi.advanceTimersByTimeAsync(endsAfterMs);
    await expect(running).rejects.toBe(boom);
    expect([vi.getTimerCount(), lateErrors]).toEqual([0, []]);
  });

  it('leaves a handler behind that does not end, and hears of its error later', async () => {
    const running = run({ seconds: 10, endsAfterMs: 60_000, end: fail });
    await vi.advanceTimersByTimeAsync(12_000);
    await expect(running).rejects.toThrow(new StepTimeoutError({ seconds: 10 }));
    await expect(running).rejects.toThrow('The step did not finish within its timeout of 10 seconds.');
    expect(lateErrors).toEqual([]);
    await vi.advanceTimersByTimeAsync(48_000);
    expect(lateErrors).toEqual([boom]);
  });

  it('forgets what a handler returns that was left behind', async () => {
    const running = run({ seconds: 10, endsAfterMs: 60_000, end: () => 'too late' });
    await vi.advanceTimersByTimeAsync(60_000);
    await expect(running).rejects.toThrow(StepTimeoutError);
    expect(lateErrors).toEqual([]);
  });

  it('leaves it to a host that stops within the two seconds, and gives up by itself when the host leaves them', async () => {
    const ended = vi.fn();
    const until = (hostStopsAt: number): Promise<unknown> => run({ seconds: 10, endsAfterMs: 60_000, end: () => 'late', hostStopsAt }).then(ended, ended);
    void until(NOW + 11_999);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(ended).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(ended).toHaveBeenLastCalledWith('late');

    void until(Date.now() + 12_000);
    await vi.advanceTimersByTimeAsync(12_000);
    expect(ended).toHaveBeenLastCalledWith(new StepTimeoutError({ seconds: 10 }));
  });

  it('fails with what a handler throws before it returns a promise', async () => {
    const handler = (): Promise<never> => fail();
    await expect(runWithStepTimeout({ timeout: stepTimeoutFrom({ seconds: 1, receivedAt: NOW }), hostStopsAt: Infinity, handler, onLateError: fail })).rejects.toBe(boom);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps to a timeout of a year, which no single timer of Node.js can hold', async () => {
    const running = run({ seconds: 365 * 86_400, endsAfterMs: 1_000, end: () => 'done' });
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(running).resolves.toBe('done');

    const slow = runWithStepTimeout({
      timeout: stepTimeoutFrom({ seconds: 365 * 86_400, receivedAt: Date.now() }),
      ...{ hostStopsAt: Infinity, handler: () => new Promise<never>(() => undefined), onLateError: fail },
    });
    const ended = vi.fn();
    slow.catch(ended);
    await vi.advanceTimersByTimeAsync(365 * DAY_MS + 1_999);
    expect(ended).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(ended).toHaveBeenCalledTimes(1);
  });
});
