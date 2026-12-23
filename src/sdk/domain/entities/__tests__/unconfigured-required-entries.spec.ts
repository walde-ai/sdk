import { describe, expect, it } from 'vitest';

import { none, some } from '@/std';
import { unconfiguredRequiredEntriesOf, type SiteEnvironmentEntry } from '@/sdk/domain/entities/site-environment';

/**
 * #1942: `walde deploy status` and `walde deploy restore` read the site's
 * environment and warn about the required entries it holds no value for,
 * naming the tasks that need each.
 */
describe('unconfiguredRequiredEntriesOf', () => {
  const entries: SiteEnvironmentEntry[] = [
    { name: 'EODHD_BASE_URL', kind: 'variable', required: true, usedBy: ['get-plan', 'get-net-worth'], configured: false, value: none(), updatedAt: '' },
    { name: 'LOG_LEVEL', kind: 'variable', required: false, usedBy: ['get-plan'], configured: false, value: none(), updatedAt: '' },
    { name: 'GOOGLE_CLIENT_ID', kind: 'variable', required: true, usedBy: ['user-pool:customers'], configured: true, value: some('x'), updatedAt: '2026-12-20T10:00:00.000Z' },
    { name: 'EODHD_API_TOKEN', kind: 'secret', required: true, usedBy: ['get-plan'], configured: false, updatedAt: '' },
  ];

  it('answers the required entries without a value, sorted by name, each with its kind and sorted users', () => {
    expect(unconfiguredRequiredEntriesOf({ entries })).toEqual([
      { name: 'EODHD_API_TOKEN', kind: 'secret', usedBy: ['get-plan'] },
      { name: 'EODHD_BASE_URL', kind: 'variable', usedBy: ['get-net-worth', 'get-plan'] },
    ]);
  });

  it('answers nothing when every required entry has a value', () => {
    expect(unconfiguredRequiredEntriesOf({ entries: [entries[1], entries[2]] })).toEqual([]);
  });
});
