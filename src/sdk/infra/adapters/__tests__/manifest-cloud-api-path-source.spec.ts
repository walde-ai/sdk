import { describe, expect, it, vi } from 'vitest';

import { type Result, err, ok } from '@/std';
import type { UserPoolManifest } from '@/sdk/domain/entities/auth/user-pool-config';
import { WaldeConfigurationError, type WaldeError, WaldeNetworkError } from '@/sdk/domain/errors';
import { type IUserPoolManifestReader, NOT_A_MANIFEST_REASON } from '@/sdk/domain/ports/out/user-pool-manifest-reader';
import { ManifestCloudApiPathSource } from '../manifest-cloud-api-path-source';

function sourceOf(...answers: Result<UserPoolManifest, WaldeError>[]) {
  const read = vi.fn(async () => (answers.length > 1 ? answers.shift()! : answers[0]));
  return { read, source: new ManifestCloudApiPathSource({ read } as unknown as IUserPoolManifestReader) };
}

const manifest = (apis: Record<string, unknown>): Result<UserPoolManifest, WaldeError> => ok({ pools: [], apis });

describe('ManifestCloudApiPathSource', () => {
  it('answers the path of the entry', async () => {
    const { source } = sourceOf(manifest({ 'order-status': { mode: 'public', pools: [], path: 'orders/status' } }));
    expect((await source.pathOf('order-status')).unwrap()).toBe('orders/status');
  });

  it('answers the name when the manifest does not name the API or its path', async () => {
    const { source } = sourceOf(manifest({ old: { mode: 'public', pools: [] }, odd: { path: 7 }, nothing: null }));
    for (const name of ['old', 'odd', 'nothing', 'unknown', 'constructor']) {
      expect((await source.pathOf(name)).unwrap()).toBe(name);
    }
  });

  it.each([
    ['no manifest', new WaldeConfigurationError('This site publishes no user pools.')],
    ['a page in its place', new WaldeNetworkError('not JSON', new Error('page'), { reason: NOT_A_MANIFEST_REASON })],
  ])('answers the name on a site with %s, which it asks once', async (_label, error) => {
    const { source, read } = sourceOf(err(error));
    expect((await source.pathOf('order-status')).unwrap()).toBe('order-status');
    expect((await source.pathOf('get-cart')).unwrap()).toBe('get-cart');
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('answers the error of a site that does not answer, and asks again at the next call', async () => {
    const down = new WaldeNetworkError('HTTP 503', new Error('HTTP 503'), { statusCode: 503 });
    const { source } = sourceOf(err(down), manifest({ 'order-status': { path: 'orders/status' } }));
    expect((await source.pathOf('order-status')).unwrapErr()).toBe(down);
    expect((await source.pathOf('order-status')).unwrap()).toBe('orders/status');
  });
});
