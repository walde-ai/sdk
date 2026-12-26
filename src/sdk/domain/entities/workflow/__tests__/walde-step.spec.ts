import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { WaldeTask } from '../../task';
import { Retry } from '../retry';
import { WORKFLOW_STEP_BRAND, WaldeForEachStep, WaldeStep, WaldeWaitStep, isWaldeStep, isWaldeWaitStep } from '../walde-step';

class NotifyOwner extends WaldeTask<{ message: string }, { notified: boolean }> {
  readonly inputSchema = z.object({ message: z.string() });
  readonly outputSchema = z.object({ notified: z.boolean() });

  async handler(): Promise<{ notified: boolean }> {
    return { notified: true };
  }
}

describe('WaldeStep.of', () => {
  it('answers a frozen step that holds its kind and its task class', () => {
    const step = WaldeStep.of(NotifyOwner);

    expect(step.kind).toBe('task');
    expect(step.task).toBe(NotifyOwner);
    expect(step.loop).toBeNull();
    expect(Object.isFrozen(step)).toBe(true);
    expect(step[WORKFLOW_STEP_BRAND]).toBe(true);
  });

  it('builds a step of its own at every call, so two steps may run one task', () => {
    expect(WaldeStep.of(NotifyOwner)).not.toBe(WaldeStep.of(NotifyOwner));
  });
});

describe('WaldeStep.timeout and WaldeStep.retry', () => {
  it('answer a new frozen step of the same task, and leave the one they were called on as it was', () => {
    const plain = WaldeStep.of(NotifyOwner);
    const retry = Retry.exponential(3, '5s');
    const limited = plain.timeout('20s').retry(retry);

    expect(limited).not.toBe(plain);
    expect(limited).toBeInstanceOf(WaldeStep);
    expect(limited).toMatchObject({ kind: 'task', task: NotifyOwner, options: { timeout: '20s', retry } });
    expect([isWaldeStep(limited), Object.isFrozen(limited), Object.isFrozen(limited.options)]).toEqual([true, true, true]);
    expect(plain.options).toEqual({});
  });

  it('let the last call win, in every order', () => {
    const last = Retry.none();
    const step = WaldeStep.of(NotifyOwner).retry(Retry.exponential(1, '1s')).timeout('5s').retry(last).timeout('1d');
    expect(step.options).toEqual({ timeout: '1d', retry: last });
  });

  it('mark a step beside its other options, in every order', () => {
    const plain = WaldeStep.of(NotifyOwner);
    const marked = plain.repeatOnChange();

    expect(marked).not.toBe(plain);
    expect([plain.options, marked.options]).toEqual([{}, { repeatOnChange: true }]);
    expect([Object.isFrozen(marked), Object.isFrozen(marked.options)]).toEqual([true, true]);
    expect(marked.timeout('20s').repeatOnChange().options).toEqual(plain.timeout('20s').repeatOnChange().options);
  });

  it('keep a value that is none, so that the push can name it', () => {
    const step = WaldeStep.of(NotifyOwner).timeout(undefined as never).retry(5 as never);
    expect(Object.entries(step.options)).toEqual([['timeout', undefined], ['retry', 5]]);
  });

  it('keep the class of a step of a later kind, with its own members', () => {
    const LaterStep = class extends (WaldeStep as unknown as new (task: unknown) => WaldeStep) {
      describe(): string {
        return `${this.task.name} within ${String(this.options.timeout)}`;
      }
    };
    expect(new LaterStep(NotifyOwner).retry(Retry.none()).timeout('5s').describe()).toBe('NotifyOwner within 5s');
  });
});

describe('WaldeStep.forEach', () => {
  const items = (state: never): unknown => state['items'];
  const results = (state: never): unknown => state['results'];
  const failed = (result: { readonly notified: { equals(value: boolean): never } }): never => result.notified.equals(false);

  it('answers a frozen step of the same kind that holds the task class and the list', () => {
    const step = WaldeStep.forEach(items, NotifyOwner);

    expect(step).toBeInstanceOf(WaldeForEachStep);
    expect(step).toMatchObject({ kind: 'task', task: NotifyOwner, options: {}, loop: { list: items, collect: null } });
    expect([isWaldeStep(step), Object.isFrozen(step), Object.isFrozen(step.loop)]).toEqual([true, true, true]);
  });

  it('collects into a list with the filter, or without one, and leaves the step it was called on as it was', () => {
    const plain = WaldeStep.forEach(items, NotifyOwner);
    const filtered = plain.collectInto(results, failed);

    expect(filtered.loop).toEqual({ list: items, collect: { list: results, when: failed } });
    expect(plain.collectInto(results).loop).toEqual({ list: items, collect: { list: results, when: null } });
    expect([Object.isFrozen(filtered), Object.isFrozen(filtered.loop), Object.isFrozen(filtered.loop?.collect)]).toEqual([true, true, true]);
    expect(plain.loop?.collect).toBeNull();
  });

  it('takes the mark before and after the list of the results', () => {
    const loop = WaldeStep.forEach(items, NotifyOwner);
    expect(loop.repeatOnChange().collectInto(results)).toEqual(loop.collectInto(results).repeatOnChange());
    expect(loop.repeatOnChange().collectInto(results).options).toEqual({ repeatOnChange: true });
  });

  it('offers no second collectInto, which would lose the first list', () => {
    const collected = WaldeStep.forEach(items, NotifyOwner).collectInto(results);

    expect(collected).toBeInstanceOf(WaldeStep);
    expect(collected).not.toBeInstanceOf(WaldeForEachStep);
    expect('collectInto' in collected.timeout('5s').retry(Retry.none())).toBe(false);
  });

  it('takes a timeout, retries and the list of the results in every order', () => {
    const retry = Retry.exponential(3, '5s');
    const loop = WaldeStep.forEach(items, NotifyOwner);
    const inEveryOrder = [
      loop.collectInto(results, failed).retry(retry).timeout('20s'),
      loop.collectInto(results, failed).timeout('20s').retry(retry),
      loop.retry(retry).collectInto(results, failed).timeout('20s'),
      loop.timeout('20s').collectInto(results, failed).retry(retry),
      loop.retry(retry).timeout('20s').collectInto(results, failed),
      loop.timeout('20s').retry(retry).collectInto(results, failed),
    ];

    for (const step of inEveryOrder) {
      expect(step).toEqual(inEveryOrder[0]);
      expect(step).toMatchObject({ task: NotifyOwner, options: { timeout: '20s', retry }, loop: { list: items, collect: { list: results, when: failed } } });
    }
  });
});

describe('WaldeStep.wait and WaldeStep.waitUntil', () => {
  const pickupAt = (state: never): unknown => state['pickupAt'];

  it('answer a frozen step of a kind of its own, which holds what it waits for', () => {
    const steps = [WaldeStep.wait('2d'), WaldeStep.waitUntil(pickupAt)];

    expect(steps.map(({ wait }) => wait)).toEqual([{ kind: 'duration', duration: '2d' }, { kind: 'until', time: pickupAt }]);
    for (const step of steps) {
      expect(step).toBeInstanceOf(WaldeWaitStep);
      expect(step).not.toBeInstanceOf(WaldeStep);
      expect(step.kind).toBe('wait');
      expect([isWaldeStep(step), isWaldeWaitStep(step), Object.isFrozen(step), Object.isFrozen(step.wait)]).toEqual([true, true, true, true]);
    }
  });

  it('offer nothing of a step that runs a task', () => {
    const members = ['task', 'loop', 'timeout', 'retry', 'collectInto'];
    expect(members.filter((member) => member in WaldeStep.wait('2d'))).toEqual([]);
  });

  it('take the mark, on a wait of its own', () => {
    for (const step of [WaldeStep.wait('3m'), WaldeStep.waitUntil(pickupAt)]) {
      const marked = step.repeatOnChange();
      expect(marked).toBeInstanceOf(WaldeWaitStep);
      expect(marked).not.toBe(step);
      expect(marked.wait).toEqual(step.wait);
      expect([step.options, marked.options]).toEqual([{}, { repeatOnChange: true }]);
      expect([Object.isFrozen(marked), Object.isFrozen(marked.options)]).toEqual([true, true]);
    }
  });

  it('build a step of its own at every call, so two waits of one length are two steps', () => {
    expect(WaldeStep.wait('2d')).not.toBe(WaldeStep.wait('2d'));
  });

  it('keep a value that is no duration, so that the push can name it', () => {
    expect(WaldeStep.wait(5 as never).wait).toEqual({ kind: 'duration', duration: 5 });
  });
});

describe('isWaldeStep', () => {
  it('recognizes a step of another copy of the SDK', async () => {
    vi.resetModules();
    const other = await import('../walde-step');

    expect(other.WaldeStep).not.toBe(WaldeStep);
    expect(isWaldeStep(other.WaldeStep.of(NotifyOwner))).toBe(true);
    expect([isWaldeStep(other.WaldeStep.wait('2d')), isWaldeWaitStep(other.WaldeStep.wait('2d')), isWaldeWaitStep(other.WaldeStep.of(NotifyOwner))]).toEqual([true, true, false]);
  });

  it.each([undefined, null, 'classify', NotifyOwner, { kind: 'task', task: NotifyOwner }])('refuses %s', (value) => {
    expect(isWaldeStep(value)).toBe(false);
  });
});
