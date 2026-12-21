import { readFileSync } from 'fs';
import * as path from 'path';

import { describe, expect, it } from 'vitest';

import {
  EVENT_DATA_MAX_BYTES,
  EVENT_ENVELOPE_VERSION,
  NOTIFICATION_ADMIN_OP,
  NOTIFICATION_OP_PREFIX,
  SCHEDULE_TICK_OP,
  SITE_TARGET_PREFIX,
  WALDE_PROBE_ATTRIBUTE,
  WaldeCloudEvent,
} from '../walde-cloud-event';

/** The envelope of the bus and the additions the queued triggers make to it (spec issues/2026-12-15-scheduled-event-triggers, part 1). */
describe('the event envelope', () => {
  it('keeps the version and the notification op the bus published first', () => {
    expect(EVENT_ENVELOPE_VERSION).toBe('2026-06-22');
    expect(NOTIFICATION_ADMIN_OP).toBe('notification.admin');
  });

  it('writes an admin notification as before: the four original fields and none of the additive three', () => {
    const event = WaldeCloudEvent.forAdminNotification({ tenantId: '7f3c2a', title: 'New contact', body: 'Hello!' });

    expect(JSON.parse(event.toJSON())).toEqual({
      version: '2026-06-22',
      op: 'notification.admin',
      target: 'tenant:7f3c2a',
      data: { title: 'New contact', body: 'Hello!' },
    });
    expect(event.op).toBe('notification.admin');
  });

  it('names the schedule tick op, the site target prefix and the probe attribute', () => {
    expect(SCHEDULE_TICK_OP).toBe('walde.schedule.tick');
    expect(SITE_TARGET_PREFIX).toBe('site:');
    expect(WALDE_PROBE_ATTRIBUTE).toBe('WaldeProbe');
    expect(EVENT_DATA_MAX_BYTES).toBe(64 * 1024);
  });

  it('names the notification prefix the local publisher and the control-plane subscription route by', () => {
    expect(NOTIFICATION_OP_PREFIX).toBe('notification.');
  });
});

/**
 * `WaldeCloudEvent.forApplication` (spec
 * `issues/2026-12-15-scheduled-event-triggers`, part 3): the envelope a Task
 * publishes, with the contract's example.
 */
describe('WaldeCloudEvent.forApplication', () => {
  const publication = {
    siteId: 'k3v9q2m7xw1p0zr8t4yb',
    name: 'lead.created',
    data: { leadId: 'l-1' },
    id: '94d1b0f2-1c1e-4a3a-9d0b-2f3f6c7c8e9a',
    time: '2026-12-16T09:14:02.511Z',
    source: 'submit-lead',
  };

  it('builds the envelope of the contract: the name as op, the site as target, the three additive fields and the payload as data', () => {
    const event = WaldeCloudEvent.forApplication(publication);

    expect(JSON.parse(event.toJSON())).toEqual({
      version: '2026-06-22',
      op: 'lead.created',
      target: 'site:k3v9q2m7xw1p0zr8t4yb',
      id: '94d1b0f2-1c1e-4a3a-9d0b-2f3f6c7c8e9a',
      time: '2026-12-16T09:14:02.511Z',
      source: 'submit-lead',
      data: { leadId: 'l-1' },
    });
    expect(event.op).toBe('lead.created');
  });

  it('refuses a missing site and a payload that is not a plain object; the name\'s rule lives with the definition', () => {
    expect(() => WaldeCloudEvent.forApplication({ ...publication, siteId: '' })).toThrowError('siteId is required for an application event');
    for (const data of [null, undefined, [], 'x'] as unknown as Record<string, unknown>[]) {
      expect(() => WaldeCloudEvent.forApplication({ ...publication, data })).toThrowError('The payload of the event "lead.created" is not a plain object.');
    }
  });

  it('imports nothing, so the API\'s parity test can evaluate the module alone', () => {
    const source = readFileSync(path.resolve(__dirname, '../walde-cloud-event.ts'), 'utf8');
    expect(/^\s*import\s/m.test(source)).toBe(false);
    expect(EVENT_DATA_MAX_BYTES).toBe(64 * 1024);
  });

  it('leaves a notification envelope as it was: no id, time or source', () => {
    expect(WaldeCloudEvent.forAdminNotification({ tenantId: 't', title: 'a', body: 'b' }).envelope).toEqual({
      version: '2026-06-22',
      op: 'notification.admin',
      target: 'tenant:t',
      data: { title: 'a', body: 'b' },
    });
  });
});
