import { describe, it, expect, vi } from 'vitest';

import { HttpShareRepository } from '@/sdk/infra/adapters/repositories/http-share-repo';
import { ApiClient } from '@/sdk/infra/adapters/api-client';
import type { AdminHttpClient } from '@/sdk/infra/adapters/admin-http-client';

/**
 * The HTTP share repository's create wire body (the agent-side share
 * fix): the agent caller's `author` self-identification rides the body's
 * TOP LEVEL, beside `op` and `data` — the request-data position the
 * lambda's DocumentAuthorResolver reads — and is omitted entirely when
 * the caller supplies none (a user caller never self-identifies). The
 * `get` and `revoke` bodies stay author-free: those ops stamp nothing.
 */

const WIRE_SHARE = {
  slug: 'k3v9x2mqtz8b',
  url: 'https://hub.walde.ai/s/k3v9x2mqtz8b',
  resourceType: 'estimate',
  resourceId: 'est-4f2c',
  createdBy: { name: 'Coder', userId: '', authorType: 'agent' },
  createdAt: '2026-10-25T10:00:00.000Z',
  expiresAt: '2027-10-25T10:00:00.000Z',
};

function makeRepo(reply: Record<string, unknown>): {
  repo: HttpShareRepository;
  post: ReturnType<typeof vi.fn>;
} {
  const post = vi.fn().mockResolvedValue({ payload: reply });
  const httpClient = { post } as unknown as AdminHttpClient;
  return { repo: new HttpShareRepository(new ApiClient(httpClient)), post };
}

describe('HttpShareRepository create body', () => {
  it('carries the declared author at the body top level, beside op and data', async () => {
    const { repo, post } = makeRepo({ share: WIRE_SHARE, created: true });

    const result = await repo.create({
      resourceType: 'estimate',
      resourceId: 'est-4f2c',
      author: { name: 'Coder' },
    });

    expect(result.created).toBe(true);
    expect(result.share.createdBy).toEqual({ name: 'Coder', userId: '', authorType: 'agent' });
    expect(post.mock.calls[0]?.slice(0, 2)).toEqual(['/v1/share-operations', {
      op: 'create',
      data: { resourceType: 'estimate', resourceId: 'est-4f2c' },
      author: { name: 'Coder' },
    }]);
  });

  it('omits the author key entirely when the caller supplies none', async () => {
    const { repo, post } = makeRepo({ share: WIRE_SHARE, created: false });

    await repo.create({ resourceType: 'estimate', resourceId: 'est-4f2c' });

    expect(post.mock.calls[0]?.slice(0, 2)).toEqual(['/v1/share-operations', {
      op: 'create',
      data: { resourceType: 'estimate', resourceId: 'est-4f2c' },
    }]);
  });

  it('keeps the get and revoke bodies author-free (no op stamps an author)', async () => {
    const { repo, post } = makeRepo({ share: WIRE_SHARE });

    await repo.get({ resourceType: 'estimate', resourceId: 'est-4f2c' });
    await repo.revoke({ resourceType: 'estimate', resourceId: 'est-4f2c' });

    expect(post.mock.calls[0]?.slice(0, 2)).toEqual(['/v1/share-operations', {
      op: 'get',
      data: { resourceType: 'estimate', resourceId: 'est-4f2c' },
    }]);
    expect(post.mock.calls[1]?.slice(0, 2)).toEqual(['/v1/share-operations', {
      op: 'revoke',
      data: { resourceType: 'estimate', resourceId: 'est-4f2c' },
    }]);
  });
});
