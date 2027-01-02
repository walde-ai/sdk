import { describe, it, expect, vi } from 'vitest';

import { HttpBriefRepository } from '@/sdk/infra/adapters/repositories/http-brief-repo';
import { ApiClient } from '@/sdk/infra/adapters/api-client';
import type { AdminHttpClient } from '@/sdk/infra/adapters/admin-http-client';

/**
 * The HTTP brief repository's `todos` backfill (spec 01 of the brief
 * progress header series): the wire field is additive, so an absent or
 * partial `todos` value (an older server never carries it) reads back as
 * the empty state — empty `items`, empty-string `startedAt` — while a
 * present value maps verbatim.
 */

function makeRepo(reply: Record<string, unknown>): { repo: HttpBriefRepository; httpClient: ReturnType<typeof vi.fn> & ReturnType<typeof vi.fn> } {
  const get = vi.fn().mockResolvedValue({ payload: reply });
  const httpClient = { get } as unknown as AdminHttpClient;
  return { repo: new HttpBriefRepository(new ApiClient(httpClient)), httpClient: get };
}

const WIRE_BRIEF = {
  id: 'brief-1',
  projectId: 'project-1',
  tenantId: 'tenant-1',
  title: 'A brief',
  state: 'DRAFT',
  createdAt: '2026-10-04T10:00:00.000Z',
  sections: {},
  comments: [],
};

describe('HttpBriefRepository todos backfill', () => {
  it('maps a present todos value verbatim', async () => {
    const { repo } = makeRepo({
      ...WIRE_BRIEF,
      todos: {
        items: [
          { text: 'Load and review the brief', status: 'done' },
          { text: 'Generate the React layout', status: 'in_progress' },
        ],
        startedAt: '2026-10-04T11:00:00.000Z',
      },
    });

    const brief = await repo.getById('brief-1');

    expect(brief.todos).toEqual({
      items: [
        { text: 'Load and review the brief', status: 'done' },
        { text: 'Generate the React layout', status: 'in_progress' },
      ],
      startedAt: '2026-10-04T11:00:00.000Z',
    });
  });

  it('backfills an absent todos value (older server) to the empty state', async () => {
    const { repo } = makeRepo({ ...WIRE_BRIEF });

    const brief = await repo.getById('brief-1');

    expect(brief.todos).toEqual({ items: [], startedAt: '' });
  });

  it('backfills a partial todos value (missing items and startedAt)', async () => {
    const { repo } = makeRepo({ ...WIRE_BRIEF, todos: {} });

    const brief = await repo.getById('brief-1');

    expect(brief.todos).toEqual({ items: [], startedAt: '' });
  });

  it('backfills the appendEvent response the same way', async () => {
    const post = vi.fn().mockResolvedValue({ payload: { ...WIRE_BRIEF, todos: { items: [], startedAt: '' } } });
    const httpClient = { post } as unknown as AdminHttpClient;
    const repo = new HttpBriefRepository(new ApiClient(httpClient));

    const brief = await repo.appendEvent({
      briefId: 'brief-1',
      type: 'todosSet',
      author: { name: 'coder' },
      payload: { items: [{ text: 'A step', status: 'pending' }] },
    });

    expect(brief.todos).toEqual({ items: [], startedAt: '' });
    expect(post.mock.calls[0]?.slice(0, 2)).toEqual(['/v1/briefs/events', {
      briefId: 'brief-1',
      type: 'todosSet',
      author: { name: 'coder' },
      payload: { items: [{ text: 'A step', status: 'pending' }] },
    }]);
  });
});

/**
 * The HTTP brief repository's `stateBeforeArchive` backfill (spec 04 of the
 * brief progress header series): the derived wire field is additive, so an
 * absent value (an older server never carries it) reads back as the empty
 * string while a present value maps verbatim.
 */
describe('HttpBriefRepository stateBeforeArchive backfill', () => {
  it('maps a present stateBeforeArchive value verbatim', async () => {
    const { repo } = makeRepo({ ...WIRE_BRIEF, state: 'ARCHIVED', stateBeforeArchive: 'IMPLEMENTED' });

    const brief = await repo.getById('brief-1');

    expect(brief.state).toBe('ARCHIVED');
    expect(brief.stateBeforeArchive).toBe('IMPLEMENTED');
  });

  it('backfills an absent stateBeforeArchive value (older server) to the empty string', async () => {
    const { repo } = makeRepo({ ...WIRE_BRIEF });

    const brief = await repo.getById('brief-1');

    expect(brief.stateBeforeArchive).toBe('');
  });
});

describe('HttpBriefRepository asset uploads', () => {
  it('says how large the file is, so that Walde counts and signs its size', async () => {
    const target = { refKey: 'ref-1', uploadUrl: 'https://example.invalid/upload' };
    const post = vi.fn().mockResolvedValue({ payload: target });
    const repo = new HttpBriefRepository(new ApiClient({ post } as unknown as AdminHttpClient));

    await expect(repo.requestAssetUpload({ briefId: 'brief-1', contentType: 'video/mp4', sizeBytes: 2048 })).resolves.toEqual(target);
    expect(post).toHaveBeenCalledWith('/v1/briefs/brief-1/asset-uploads', { contentType: 'video/mp4', sizeBytes: 2048 }, undefined);
  });
});
