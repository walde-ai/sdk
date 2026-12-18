import * as fs from 'fs';
import * as path from 'path';

import { describe, expect, it } from 'vitest';

import { applyJsonMergePatch } from '../json-merge-patch';

interface MergePatchFixture {
  readonly name: string;
  readonly target: unknown;
  readonly patch: unknown;
  readonly result: unknown;
}

/**
 * The fixture the API's mirror of `applyJsonMergePatch` passes too: the two
 * copies of the RFC 7396 merge are pinned to each other through it.
 */
const FIXTURE_PATH = path.resolve(__dirname, '../../../../../../../api/src/domain/entities/chart/json-merge-patch.fixtures.json');
const fixtures = JSON.parse(fs.readFileSync(FIXTURE_PATH, 'utf-8')) as MergePatchFixture[];

describe('applyJsonMergePatch', () => {
  it('loads the shared fixture', () => {
    expect(fixtures.length).toBeGreaterThan(10);
  });

  it.each(fixtures.map((fixture) => [fixture.name, fixture] as const))('%s', (_name, fixture) => {
    const target = JSON.parse(JSON.stringify(fixture.target)) as unknown;
    const patch = JSON.parse(JSON.stringify(fixture.patch)) as unknown;
    expect(applyJsonMergePatch(target, patch)).toEqual(fixture.result);
    // Neither input changes.
    expect(target).toEqual(fixture.target);
    expect(patch).toEqual(fixture.patch);
  });

  it('deletes with null, merges nested objects, and replaces arrays whole', () => {
    expect(applyJsonMergePatch(
      { reporting: { statement: 'balance-sheet', tags: ['a', 'b'] }, bank: { iban: 'x' } },
      { reporting: { tags: ['fixed'] }, bank: null },
    )).toEqual({ reporting: { statement: 'balance-sheet', tags: ['fixed'] } });
  });
});
