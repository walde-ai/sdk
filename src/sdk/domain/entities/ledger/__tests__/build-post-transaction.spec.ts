import * as fs from 'fs';
import * as path from 'path';

import { describe, expect, it } from 'vitest';

import { WaldeLedgerError } from '@/sdk/domain/errors';
import { buildPostTransaction, buildReversal } from '../build-post-transaction';
import { canonicalJson, entryPayloadHash } from '../entry-payload-hash';
import { signedBalance } from '../signed-balance';
import { FIXTURE_TABLES, LEDGER_FIXTURE_RELATIVE_PATH, neutralOperation, sdkEntryOf, sdkStoredEntryOf, type LedgerFixtureCase } from './ledger-fixture-support';

/**
 * The fixture the API's `buildLedgerPostTransaction` passes too: the two
 * copies of the post transaction are pinned to each other through it.
 */
const fixtures = JSON.parse(fs.readFileSync(path.resolve(__dirname, LEDGER_FIXTURE_RELATIVE_PATH), 'utf-8')) as LedgerFixtureCase[];

async function build(fixture: LedgerFixtureCase) {
  return fixture.kind === 'post'
    ? await buildPostTransaction({
      tables: FIXTURE_TABLES,
      chart: fixture.chart,
      book: fixture.book,
      entry: sdkEntryOf(fixture.entry),
      recordedAt: fixture.recordedAt,
      postedBy: fixture.postedBy,
      accounts: fixture.accounts ?? {},
    })
    : await buildReversal({
      tables: FIXTURE_TABLES,
      book: fixture.book,
      original: sdkStoredEntryOf(fixture.original ?? {}),
      reverse: fixture.reverse,
      recordedAt: fixture.recordedAt,
      postedBy: fixture.postedBy,
    });
}

describe('buildPostTransaction and buildReversal against the shared fixture', () => {
  it('holds cases for every refusal reason a post can raise before the engine', () => {
    const reasons = new Set(fixtures.map((fixture) => ('error' in fixture.expected ? fixture.expected.error.reason : 'built')));
    expect([...reasons].sort()).toEqual([
      'account-deactivated', 'built', 'currency-mismatch', 'invalid-entry', 'line-count', 'metadata-too-large', 'not-reversible', 'unbalanced', 'unknown-account',
    ]);
  });

  for (const fixture of fixtures) {
    it(fixture.name, async () => {
      const result = await build(fixture);
      if ('error' in fixture.expected) {
        expect(result.isErr()).toBe(true);
        const error = result.unwrapErr();
        expect(error).toBeInstanceOf(WaldeLedgerError);
        expect(error.reason).toBe(fixture.expected.error.reason);
        expect((error.details as Record<string, unknown>).field).toBe(fixture.expected.error.field);
      } else {
        expect(result.isOk()).toBe(true);
        expect(result.value.payloadHash).toBe(fixture.expected.payloadHash);
        expect(result.value.operations.map(neutralOperation)).toEqual(fixture.expected.operations);
      }
    });
  }
});

describe('buildPostTransaction', () => {
  const byName = (name: string) => fixtures.find((fixture) => fixture.name.startsWith(name))!;

  it('writes 32 operations for ten lines over ten accounts: 12 journal creates, 10 balance updates, 10 chart checks', async () => {
    const result = await build(byName('ten lines'));
    const kinds = result.value.operations.map((operation) => operation.kind);
    expect(kinds).toHaveLength(32);
    expect(kinds.filter((kind) => kind === 'create')).toHaveLength(12);
    expect(kinds.filter((kind) => kind === 'update')).toHaveLength(10);
    expect(kinds.filter((kind) => kind === 'check')).toHaveLength(10);
  });

  it('hashes the payload independently of the order of metadata members, and leaves postedBy out', async () => {
    const first = await build(byName('a three-line invoice'));
    const reordered = await build(byName('the same invoice with metadata members'));
    const manual = await build(byName('a manual entry'));
    expect(reordered.value.payloadHash).toBe(first.value.payloadHash);
    expect(manual.value.payloadHash).toBe(first.value.payloadHash);
    expect(manual.value.entry.postedBy).toBe('ada@acme.example');
  });

  it('stores nested metadata exactly as given and answers it back unchanged', async () => {
    const fixture = byName('a three-line invoice');
    const result = await build(fixture);
    const entryItem = result.value.operations[0];
    expect(entryItem.kind).toBe('create');
    const metadataJson = (entryItem as { attributes: Record<string, unknown> }).attributes.metadataJson as string;
    expect(JSON.parse(metadataJson)).toEqual((fixture.entry as Record<string, unknown>).metadata);
    expect(result.value.entry.metadata).toEqual((fixture.entry as Record<string, unknown>).metadata);
    const dayRow = result.value.operations[1] as { attributes: Record<string, unknown> };
    expect(dayRow.attributes.metadataJson).toBeUndefined();
  });

  it('folds two lines on one account into a single balance change', async () => {
    const result = await build(byName('two lines on one account'));
    const updates = result.value.operations.filter((operation) => operation.kind === 'update');
    expect(updates).toHaveLength(2);
    expect(updates[0]).toMatchObject({ key: { value: 'acme-srl', sort: { value: '1200' } }, add: { debits: 150n, credits: 0n, net: 150n } });
  });

  it('refuses metadata over 16 KB and names the size', async () => {
    const result = await build(byName('metadata over 16 KB'));
    expect(result.unwrapErr().message).toMatch(/^metadata takes 16395 bytes as JSON, over the limit of 16384\.$/);
  });

  it('names the currency totals of an unbalanced entry', async () => {
    const result = await build(byName('debits that differ'));
    expect(result.unwrapErr().message).toBe('debits and credits differ in EUR (debits 100, credits 90).');
    expect(result.unwrapErr().details).toMatchObject({ totals: { EUR: { debits: '100', credits: '90' }, USD: { debits: '5', credits: '5' } } });
  });

  it('words a currency mismatch as the CLI prints it', async () => {
    const result = await build(byName('a line in another currency'));
    expect(result.unwrapErr().message).toBe('line 2, account 4100 is in USD, the line is in EUR.');
  });
});

describe('buildReversal', () => {
  it('derives the id and the reverses link, flips every line, and checks no account', async () => {
    const fixture = fixtures.find((candidate) => candidate.name.startsWith('a reversal flips'))!;
    const result = await build(fixture);
    expect(result.value.entry.id).toBe('reversal:invoice-2026-0042');
    expect(result.value.entry.reverses).toBe('invoice-2026-0042');
    expect(result.value.entry.lines.map((line) => [line.debit, line.credit])).toEqual([[0n, 12200n], [10000n, 0n], [2200n, 0n]]);
    expect(result.value.operations.some((operation) => operation.kind === 'check')).toBe(false);
  });
});

describe('canonicalJson and entryPayloadHash', () => {
  it('sorts members recursively and keeps array order', () => {
    expect(canonicalJson({ b: [2, { d: 1, c: null }], a: 'x', n: 1.5 })).toBe('{"a":"x","b":[2,{"c":null,"d":1}],"n":1.5}');
  });

  it('is a SHA-256 hex digest', async () => {
    const hash = await entryPayloadHash({ id: 'a', date: '2026-12-17', description: '', lines: [], metadata: {} });
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('signedBalance', () => {
  it('is net for a debit-normal account and -net for a credit-normal one', () => {
    expect(signedBalance(630500n, 'debit')).toBe(630500n);
    expect(signedBalance(-480000n, 'credit')).toBe(480000n);
    expect(signedBalance(0n, 'credit')).toBe(0n);
  });
});
