import { AsyncLocalStorage } from 'node:async_hooks';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { TaskHostContext } from '@/sdk/domain/ports/in/task-host-context';
import { createRunSignal, type RunSignal, type RunSignalInput } from '../run-signal';

const NOW = Date.parse('2026-12-24T10:00:00.000Z');
const DAY_MS = 86_400_000;

function started(input: RunSignalInput): RunSignal {
  const run = createRunSignal(input);
  run.start();
  return run;
}

/** What Lambda hands a handler that has `remainingMs` left. */
function lambdaWith(remainingMs: number): TaskHostContext {
  const stopsAt = Date.now() + remainingMs;
  return {
    functionName: 'create-order-v7', awsRequestId: 'req-1', logGroupName: '/walde/site-1', logStreamName: 'stream-1',
    getRemainingTimeInMillis: () => stopsAt - Date.now(),
  };
}

const containerWith = (remainingMs: number, stopSignal: AbortSignal): TaskHostContext => ({ ...lambdaWith(remainingMs), stopSignal });

describe('createRunSignal', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function expectToFireAt(signal: AbortSignal, afterMs: number): void {
    vi.advanceTimersByTime(afterMs - 1);
    expect(signal.aborted).toBe(false);
    vi.advanceTimersByTime(1);
    expect(signal.aborted).toBe(true);
    expect(signal.reason).toBeInstanceOf(DOMException);
    expect((signal.reason as DOMException).name).toBe('TimeoutError');
  }

  it('fires one second before Lambda stops the function when the trigger sets no deadline', () => {
    expectToFireAt(started({ deadline: null, host: lambdaWith(30_000) }).signal, 29_000);
  });

  it('fires at the deadline when that comes first, and before Lambda otherwise', () => {
    expectToFireAt(started({ deadline: NOW + 5_000, host: lambdaWith(30_000) }).signal, 5_000);
    const start = Date.now();
    expectToFireAt(started({ deadline: start + 60_000, host: lambdaWith(30_000) }).signal, 29_000);
  });

  it('leaves half of the time to a function that has less than two seconds, so the signal never begins fired', () => {
    expectToFireAt(started({ deadline: null, host: lambdaWith(1_000) }).signal, 500);
  });

  it('is fired from the start once the deadline has passed', () => {
    const { signal } = started({ deadline: NOW - 1, host: undefined });
    expect(signal.aborted).toBe(true);
    expect((signal.reason as DOMException).name).toBe('TimeoutError');
  });

  it('never fires without a deadline and without a host', () => {
    const { signal } = started({ deadline: null, host: undefined });
    vi.advanceTimersByTime(365 * DAY_MS);
    expect(signal.aborted).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('takes the stop signal of a container with its reason, and needs no second before its timeout', () => {
    const stop = new AbortController();
    const stopped = started({ deadline: null, host: containerWith(60_000, stop.signal) });
    vi.advanceTimersByTime(59_999);
    expect(stopped.signal.aborted).toBe(false);
    const reason = new DOMException('The container was asked to stop', 'AbortError');
    stop.abort(reason);
    expect(stopped.signal.reason).toBe(reason);

    expectToFireAt(started({ deadline: null, host: containerWith(60_000, new AbortController().signal) }).signal, 60_000);
    expect(started({ deadline: null, host: containerWith(60_000, AbortSignal.abort(reason)) }).signal.reason).toBe(reason);
  });

  it('holds a limit further away than one timer can', () => {
    expectToFireAt(started({ deadline: NOW + 40 * DAY_MS, host: undefined }).signal, 40 * DAY_MS);
  });

  it('waits for its start, and its listeners run in the scope of the start', async () => {
    // A fake timer forgets the scope it was set in.
    vi.useRealTimers();
    const scope = new AsyncLocalStorage<string>();
    const seen: unknown[] = [];
    const stop = new AbortController();
    const byTime = createRunSignal({ deadline: Date.now() + 20, host: undefined });
    const byHost = createRunSignal({ deadline: null, host: containerWith(60_000, stop.signal) });
    for (const { signal } of [byTime, byHost]) {
      signal.addEventListener('abort', () => seen.push(scope.getStore()));
    }
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(byTime.signal.aborted).toBe(false);
    scope.run('the run', () => {
      byTime.start();
      byHost.start();
    });
    await vi.waitFor(() => expect(byTime.signal.aborted).toBe(true));
    stop.abort();
    byHost.clear();
    expect(seen).toEqual(['the run', 'the run']);
  });

  it('says that the time was over, and not when the host asked the task to stop', () => {
    const byTime = started({ deadline: NOW + 1_000, host: lambdaWith(30_000) });
    expect(byTime.hasTimedOut()).toBe(false);
    vi.advanceTimersByTime(1_000);
    expect(byTime.hasTimedOut()).toBe(true);

    const stoppedWith = (reason: unknown): boolean => started({ deadline: null, host: containerWith(60_000, AbortSignal.abort(reason)) }).hasTimedOut();
    expect(stoppedWith(new DOMException('The task reached its timeout', 'TimeoutError'))).toBe(true);
    expect(stoppedWith(new DOMException('The container was asked to stop', 'AbortError'))).toBe(false);
    expect(stoppedWith('no error at all')).toBe(false);
  });

  it('stays quiet once it is cleared', () => {
    const stop = new AbortController();
    const run = started({ deadline: NOW + 1_000, host: containerWith(5_000, stop.signal) });
    run.clear();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(10_000);
    stop.abort();
    expect(run.signal.aborted).toBe(false);
  });
});
