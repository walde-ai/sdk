import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { type DeclaredTrigger, QueuedTriggerReader, isDeclaredTrigger } from '../queued-trigger-reader';
import { WaldeWhatsApp } from '../channel-connectors';
import { WaldeSchedule } from '../schedule';
import { WaldeTrigger } from '../task-trigger';
import { WaldeEvent } from '../walde-event';

const NOW = new Date('2026-12-24T08:00:00.000Z');
const Placed = WaldeEvent.define({ name: 'order.placed', payload: z.object({ id: z.string() }) });

const readerOf = (owner: 'task' | 'workflow' = 'workflow'): QueuedTriggerReader => new QueuedTriggerReader({ owner, now: () => NOW });
const entryOf = (trigger: unknown): DeclaredTrigger => trigger as DeclaredTrigger;
const onceAt = (time: string): DeclaredTrigger => entryOf(WaldeTrigger.schedule('launch', WaldeSchedule.once(`2026-12-24T${time}:00`).inTimeZone('UTC')));

describe('QueuedTriggerReader', () => {
  it('answers a schedule with its spec and its static input, and an event with its definition', () => {
    const reader = readerOf();
    const daily = WaldeSchedule.daily().at('08:00').inTimeZone('Europe/Rome');

    expect(reader.readSchedule(entryOf(WaldeTrigger.schedule('plain', daily))).unwrap())
      .toEqual({ id: 'plain', schedule: { type: 'daily', at: '08:00', timeZone: 'Europe/Rome' }, input: null });
    expect(reader.readSchedule(entryOf(WaldeTrigger.schedule('with-input', daily.withInput({ days: 3 })))).unwrap().input).toEqual({ days: 3 });
    expect(reader.readEvent(entryOf(WaldeTrigger.event('placed', Placed))).unwrap()).toEqual({ id: 'placed', event: Placed });
  });

  it.each([['task', 'task'], ['workflow', 'workflow']] as const)('refuses an id that a schedule and an event of one %s share', (owner, name) => {
    const reader = readerOf(owner);
    reader.readSchedule(entryOf(WaldeTrigger.schedule('placed', WaldeSchedule.every(1).hours())));

    expect(reader.readEvent(entryOf(WaldeTrigger.event('placed', Placed))).isErr()).toBe(true);
    expect(reader.readEvent(entryOf(WaldeTrigger.event('placed', Placed)))).toMatchObject({
      error: { problem: `declares the trigger id "placed" more than once; two triggers of one ${name} never share an id.` },
    });
    expect(readerOf(owner).readEvent(entryOf(WaldeTrigger.event('placed', Placed))).isOk()).toBe(true);
  });

  it('answers a command, whose id no other trigger of the workflow has', () => {
    const reader = readerOf();

    expect(reader.readCommand(entryOf(WaldeTrigger.whatsapp('order'))).unwrap()).toBe('order');
    expect(reader.readEvent(entryOf(WaldeTrigger.event('order', Placed)))).toMatchObject({
      error: { problem: 'declares the trigger id "order" more than once; two triggers of one workflow never share an id.' },
    });
    expect(reader.readCommand(entryOf(WaldeTrigger.whatsapp('/order')))).toMatchObject({
      error: { problem: 'declares a whatsapp trigger with an invalid id "/order"; an id is 1 to 30 lowercase letters, digits or dashes that never start or end with a dash.' },
    });
  });

  it.each([
    ['08:05', null],
    ['08:04', 'declares the trigger "launch", which runs once at an instant less than five minutes ahead; update or remove it.'],
    ['08:00', 'declares the trigger "launch", which runs once at an instant already past; update or remove it.'],
  ])('reads a schedule for once at %s against the clock', (time, problem) => {
    const reading = readerOf().readSchedule(onceAt(time));

    expect(reading.isErr() ? reading.error.problem : null).toBe(problem);
  });

  it.each([['notification.sent'], ['walde.tick']])('refuses the event name %s, which belongs to the platform', (name) => {
    // WaldeEvent.define refuses the name already, so this is a definition of another copy of the SDK.
    const reading = readerOf().readEvent(entryOf(WaldeTrigger.event('sent', { ...Placed, name })));

    expect(reading).toMatchObject({ error: { problem: expect.stringContaining(`with the reserved event name "${name}"`) } });
  });

  it('lets a task alone subscribe to an event of the platform', () => {
    for (const event of [WaldeWhatsApp.Message, WaldeWhatsApp.Status]) {
      const trigger = entryOf({ ...WaldeTrigger.event('on-whatsapp', Placed), event });

      expect(readerOf('task').readEvent(trigger).unwrap()).toEqual({ id: 'on-whatsapp', event });
      expect(readerOf('workflow').readEvent(trigger)).toMatchObject({ error: { problem: `declares the trigger "on-whatsapp" with the event "${event.name}"; only a task can subscribe to it, with a trigger of its own.` } });
    }
  });
});

describe('isDeclaredTrigger', () => {
  it.each([
    ['a value of a factory', WaldeTrigger.httpApi(), true],
    ['a literal', { kind: 'event', id: 'placed', event: Placed }, false],
    ['a list', [], false],
    ['null', null, false],
  ])('answers %s with %s', (_label, entry, expected) => {
    expect(isDeclaredTrigger(entry)).toBe(expected);
  });
});
