import { describe, expect, it } from 'vitest';

import { WaldeRunUsageError } from '@/sdk/domain/errors';

import { LocalRunUsage } from '../local-run-usage';

const DAY = { fromDt: '2026-12-28', toDt: '2026-12-28', projectId: '', agentSlug: '', limit: 200, cursor: '' };

describe('LocalRunUsage', () => {
  const lines: string[] = [];
  const usage = new LocalRunUsage({ now: () => new Date('2026-12-31T23:59:59.999Z'), print: (line) => { lines.push(line); } }).create();

  it('has no runs, and says why in the terminal', async () => {
    lines.length = 0;
    expect(await usage.runs(DAY)).toEqual({ fromDt: '2026-12-28', toDt: '2026-12-28', runs: [], nextCursor: '' });
    await expect(usage.run('01KDR6M8Q4T0V6X2Y9ZABCDEFG')).rejects.toMatchObject({ reason: 'run-not-found', message: 'this account has no such run' });
    expect(lines).toEqual([
      '[usage] no runs from 2026-12-28 to 2026-12-28: under walde dev, no agent uses the account',
      '[usage] no run 01KDR6M8Q4T0V6X2Y9ZABCDEFG: under walde dev, no agent uses the account',
    ]);
  });

  it.each([
    [{ fromDt: '28/12/2026' }, 'invalid-request', 'fromDt and toDt must be ISO dates (YYYY-MM-DD)'],
    [{ fromDt: '2026-02-30' }, 'invalid-request', 'fromDt and toDt must be ISO dates (YYYY-MM-DD)'],
    [{ fromDt: '2026-12-29' }, 'invalid-request', 'fromDt must not be after toDt'],
    [{ toDt: '2027-01-01' }, 'invalid-request', 'toDt must not be later than today (UTC)'],
    [{ fromDt: '2026-11-26' }, 'beyond-horizon', 'fromDt must not be earlier than 2026-11-27'],
    [{ limit: 1_001 }, 'invalid-request', 'limit must be a whole number from 1 to 1000'],
    [{ cursor: 'x' }, 'invalid-request', 'cursor must be the nextCursor of a page of the same range'],
  ])('refuses %j as the platform does', async (part, reason, message) => {
    const error: unknown = await usage.runs({ ...DAY, ...part }).then(() => null, (thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(WaldeRunUsageError);
    expect(error).toMatchObject({ reason, message });
  });

  it('refuses an id that cannot be one', async () => {
    await expect(usage.run('run/1')).rejects.toMatchObject({ reason: 'invalid-request' });
  });
});
