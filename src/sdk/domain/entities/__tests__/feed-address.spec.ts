import { createHash } from 'crypto';
import { describe, expect, it } from 'vitest';

import {
  FEED_GENERATION_SECONDS,
  canonicalFeedParams,
  feedChannelPath,
  feedGenerationAt,
  feedGenerationEndMs,
  feedParamsHash,
  feedParamsProblem,
  parseFeedChannelPath,
  type FeedParams,
} from '@/sdk/domain/entities/feed-address';

describe('canonicalFeedParams', () => {
  it('gives equal parameters one form whatever order they were written in', () => {
    expect(canonicalFeedParams({ b: 1, a: 'x' })).toBe('[["a","x"],["b",1]]');
    expect(canonicalFeedParams({ a: 'x', b: 1 })).toBe(canonicalFeedParams({ b: 1, a: 'x' }));
  });

  it('sorts names by code unit, not by locale', () => {
    expect(canonicalFeedParams({ a: 1, B: 2, 'é': 3, z: 4 })).toBe('[["B",2],["a",1],["z",4],["é",3]]');
  });

  it('keeps a number, a boolean and the text that looks like them apart', () => {
    const forms = [{ v: 1 }, { v: '1' }, { v: true }, { v: 'true' }].map((params) => canonicalFeedParams(params));
    expect(new Set(forms).size).toBe(4);
  });

  it('leaves out a pair whose value is undefined, and is the empty array without parameters', () => {
    expect(canonicalFeedParams({ a: 'x', b: undefined } as unknown as FeedParams)).toBe('[["a","x"]]');
    expect(canonicalFeedParams({})).toBe('[]');
  });

  it('writes a number as JSON does', () => {
    expect(canonicalFeedParams({ n: 1.0 })).toBe('[["n",1]]');
    expect(canonicalFeedParams({ n: -0 })).toBe('[["n",0]]');
    expect(canonicalFeedParams({ n: 1e21 })).toBe('[["n",1e+21]]');
  });
});

describe('feedParamsHash', () => {
  it('is the first 48 hexadecimal characters of the SHA-256 of the canonical form', () => {
    const expected = createHash('sha256').update('[["orderId","è-42"]]', 'utf8').digest('hex').slice(0, 48);
    expect(feedParamsHash({ orderId: 'è-42' })).toBe(expected);
    expect(feedParamsHash({})).toMatch(/^[0-9a-f]{48}$/);
  });
});

describe('feedParamsProblem', () => {
  it('accepts strings, finite numbers and booleans', () => {
    expect(feedParamsProblem({ a: 'x', b: 1, c: false, d: undefined })).toBeNull();
    expect(feedParamsProblem({})).toBeNull();
  });

  it.each([
    ['null', { a: null }],
    ['an array', { a: [] }],
    ['NaN', { a: Number.NaN }],
    ['Infinity', { a: Number.POSITIVE_INFINITY }],
    ['object', { a: {} }],
  ])('names a value that is %s', (described, params) => {
    expect(feedParamsProblem(params)).toBe(`the parameter "a" is ${described}, not a string, a finite number or a boolean`);
  });

  it.each([[null, 'null'], [[], 'an array'], ['x', 'string'], [undefined, 'undefined']])('refuses %j as the parameters', (params, described) => {
    expect(feedParamsProblem(params)).toBe(`the parameters are ${described}, not an object`);
  });

  it('counts UTF-8 bytes, and accepts exactly 1,024', () => {
    const overhead = '[["a",""]]'.length;
    expect(feedParamsProblem({ a: 'x'.repeat(1024 - overhead) })).toBeNull();
    expect(feedParamsProblem({ a: 'x'.repeat(1025 - overhead) })).toContain('serialize to 1025 bytes');
    expect(feedParamsProblem({ a: 'è'.repeat(600) })).toContain('serialize to 1210 bytes');
  });
});

describe('the generation', () => {
  it('changes exactly every 900 seconds', () => {
    const start = 1_990_000 * FEED_GENERATION_SECONDS * 1000;
    expect(feedGenerationAt(start)).toBe(1_990_000);
    expect(feedGenerationAt(start - 1)).toBe(1_989_999);
    expect(feedGenerationAt(start + 899_999)).toBe(1_990_000);
    expect(feedGenerationAt(start + 900_000)).toBe(1_990_001);
  });

  it('ends where the next one starts', () => {
    expect(feedGenerationAt(feedGenerationEndMs(1_990_000))).toBe(1_990_001);
    expect(feedGenerationAt(feedGenerationEndMs(1_990_000) - 1)).toBe(1_990_000);
  });
});

describe('the channel path', () => {
  const address = { feed: 'order-status', generation: 1_990_000, params: { orderId: 'o-42' } };

  it('holds the feed, the generation and the hash, each within a segment of 50 characters', () => {
    const path = feedChannelPath({ ...address, feed: 'a'.repeat(50) });
    const segments = path.slice(1).split('/');
    expect(segments).toHaveLength(3);
    expect(segments.every((segment) => /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,48}[A-Za-z0-9])?$/.test(segment))).toBe(true);
  });

  it('reads back what it wrote', () => {
    expect(parseFeedChannelPath(feedChannelPath(address))).toEqual({
      feed: 'order-status', generation: 1_990_000, paramsHash: feedParamsHash(address.params),
    });
  });

  it.each(['', '/', '/order-status', '/order-status/1', '/order-status/1/a/b', 'order-status/1/a', '/order-status/01/a', '/order-status/-1/a', '/order-status/*'])(
    'refuses %j', (path) => {
      expect(parseFeedChannelPath(path)).toBeNull();
    });
});
