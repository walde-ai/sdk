import { describe, it, expect, vi } from 'vitest';

import { HttpContentRepo } from '@/sdk/infra/adapters/http/http-content-repo';
import { ApiClient } from '@/sdk/infra/adapters/api-client';
import type { AdminHttpClient } from '@/sdk/infra/adapters/admin-http-client';
import type { FormatRepository } from '@/sdk/domain/ports/out/format-repository';
import { WaldeValidationError } from '@/sdk/domain/errors';
import { Content, ContentState, ContentVersion } from '@/sdk/domain/entities';

/**
 * The HTTP content repository's soft delete and restore: each is one call
 * on the site-scoped `/v1/sites/{siteId}/contents/{contentId}` endpoint —
 * a `DELETE` for the delete, a `POST` on its `/restore` child for the
 * restore — with both ids URI-encoded. The delete resolves to nothing; the
 * restore maps the content identity the server answers with. Like the
 * formats adapter, neither wraps errors: the HTTP client's mapped error
 * rejects untouched.
 */

// Both a space and a slash, so an id left unencoded would split the path.
const SITE_ID = 'site id/1';
const CONTENT_ID = 'content id/2';

// encodeURIComponent of the ids above, spelled out so the assertions do not
// recompute what they are checking.
const ENCODED_SITE_ID = 'site%20id%2F1';
const ENCODED_CONTENT_ID = 'content%20id%2F2';

const RESTORED_CONTENT = {
  id: CONTENT_ID,
  siteId: SITE_ID,
  name: 'My Post',
  key: 'blog/my-post',
  state: 'PUBLISHED',
  formatId: 'native:post:v01',
};

function makeRepo(httpClient: Record<string, unknown>): HttpContentRepo {
  // Only a custom-format publish reads the formats repository.
  const formatRepository = {} as unknown as FormatRepository;
  return new HttpContentRepo(new ApiClient(httpClient as unknown as AdminHttpClient), formatRepository);
}

describe('HttpContentRepo', () => {
  it('delete sends DELETE /v1/sites/{siteId}/contents/{contentId} with both ids URI-encoded and resolves to nothing', async () => {
    const deleteRequest = vi.fn().mockResolvedValue({ payload: {}, metadata: {} });
    const post = vi.fn();
    const repo = makeRepo({ delete: deleteRequest, post });

    const result = await repo.delete(SITE_ID, { contentId: CONTENT_ID });

    expect(deleteRequest).toHaveBeenCalledTimes(1);
    expect(deleteRequest.mock.calls[0]?.[0]).toBe(`/v1/sites/${ENCODED_SITE_ID}/contents/${ENCODED_CONTENT_ID}`);
    expect(post).not.toHaveBeenCalled();
    expect(result).toBeUndefined();
  });

  it('restore sends POST /v1/sites/{siteId}/contents/{contentId}/restore with both ids URI-encoded and maps the restored content', async () => {
    const post = vi.fn().mockResolvedValue({
      payload: { ...RESTORED_CONTENT, locale: 'en-us' },
      metadata: {},
    });
    const deleteRequest = vi.fn();
    const repo = makeRepo({ delete: deleteRequest, post });

    const restored = await repo.restore(SITE_ID, { contentId: CONTENT_ID });

    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0]?.[0]).toBe(`/v1/sites/${ENCODED_SITE_ID}/contents/${ENCODED_CONTENT_ID}/restore`);
    expect(deleteRequest).not.toHaveBeenCalled();
    // Exactly the declared result: the wire's extra `locale` is not passed through.
    expect(restored).toEqual(RESTORED_CONTENT);
  });

  it("rejects the delete with the HTTP client's error, never wrapped", async () => {
    const error = new WaldeValidationError('Content not found');
    const deleteRequest = vi.fn().mockRejectedValue(error);
    const repo = makeRepo({ delete: deleteRequest });

    await expect(repo.delete(SITE_ID, { contentId: CONTENT_ID })).rejects.toBe(error);
  });

  it("rejects the restore with the HTTP client's error, never wrapped", async () => {
    const error = new WaldeValidationError('Content not found');
    const post = vi.fn().mockRejectedValue(error);
    const repo = makeRepo({ post });

    await expect(repo.restore(SITE_ID, { contentId: CONTENT_ID })).rejects.toBe(error);
  });
});

// The reference and select fields on the publish and read paths (spec
// issues/2026-12-01-reference-fields): the custom branch types each part with
// its field's token and lets arrays and ids through with no validation of the
// values, and the list and push rows carry the record's formatId.
describe('HttpContentRepo list, push, and custom publish', () => {
  const CATALOGO = {
    id: 'fmt-catalogo',
    projectId: 'proj-1',
    name: 'Catalogo',
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    fields: [
      { name: 'brand', friendlyName: 'Brand', description: '', type: 'reference' as const, defaultValue: '', referenceFormatId: 'fmt-brand', options: [] },
      { name: 'tags', friendlyName: 'Tags', description: '', type: 'referenceList' as const, defaultValue: [], referenceFormatId: 'fmt-tag', options: [] },
      { name: 'region', friendlyName: 'Region', description: '', type: 'select' as const, defaultValue: '', referenceFormatId: '', options: ['Lazio', 'Umbria'] },
      { name: 'title', friendlyName: 'Title', description: '', type: 'string' as const, defaultValue: '', referenceFormatId: '', options: [] },
    ],
  };

  function makeRepo(httpClient: Record<string, unknown>, formatRepository: Record<string, unknown> = { get: vi.fn() }): HttpContentRepo {
    return new HttpContentRepo(new ApiClient(httpClient as unknown as AdminHttpClient), formatRepository as unknown as FormatRepository);
  }

  it('lists the site rows carrying their formatId', async () => {
    const get = vi.fn().mockResolvedValue({
      payload: {
        contents: [
          { id: 'content-1', siteId: 'site-1', name: 'Listino', key: 'catalogo/listino', state: 'PUBLISHED', formatId: 'fmt-catalogo' },
          { id: 'content-2', siteId: 'site-1', name: 'Post', key: 'blog/post', state: 'PUBLISHED', formatId: 'native:post:v01' },
        ],
      },
      metadata: {},
    });
    const repo = makeRepo({ get });

    const contents = await repo.list('site-1');

    expect(get.mock.calls[0]?.[0]).toBe('/v1/sites/site-1/contents');
    expect(contents.map((content) => content.formatId)).toEqual(['fmt-catalogo', 'native:post:v01']);
    expect(contents[0]).toMatchObject({ id: 'content-1', siteId: 'site-1', name: 'Listino', key: 'catalogo/listino' });
  });

  it('pushContent returns the content with the formatId of the push response', async () => {
    const post = vi.fn().mockResolvedValue({
      payload: { id: 'content-9', siteId: 'site-1', name: 'Listino', key: 'catalogo/listino', state: 'PUBLISHED', formatId: 'fmt-catalogo' },
      metadata: {},
    });
    const repo = makeRepo({ post });
    const content = new Content(undefined, 'site-1', 'Listino', 'catalogo/listino', ContentState.PUBLISHED, 'fmt-catalogo');
    const version = { locale: 'it-it', format: { id: 'fmt-catalogo' }, getParts: () => new Map([['title', { data: 'x', format: 'string' }]]) } as unknown as ContentVersion;

    const pushed = await repo.pushContent(content, version);

    expect(post.mock.calls[0]?.[0]).toBe('/v1/contents');
    expect(pushed).toEqual(new Content('content-9', 'site-1', 'Listino', 'catalogo/listino', ContentState.PUBLISHED, 'fmt-catalogo'));
  });

  it('publishContent builds the custom parts with their field tokens, letting ids and arrays through unvalidated', async () => {
    const post = vi.fn().mockResolvedValue({ payload: { id: 'content-new' }, metadata: {} });
    const get = vi.fn().mockResolvedValue({ payload: { projects: [{ id: 'proj-1', stages: [{ siteId: 'site-1' }] }] }, metadata: {} });
    const formatRepository = { get: vi.fn().mockResolvedValue(CATALOGO) };
    const repo = makeRepo({ post, get }, formatRepository);

    const { id } = await repo.publishContent({
      siteId: 'site-1',
      name: 'Listino 1/2026',
      key: 'catalogo/listino-1-2026',
      locale: 'it-it',
      formatId: 'fmt-catalogo',
      fields: { brand: 'no-such-id', tags: ['tag-1', 'tag-1'], region: 'Toscana', title: 'Listino 1/2026' },
    });

    expect(id).toBe('content-new');
    expect(formatRepository.get).toHaveBeenCalledWith('proj-1', { formatId: 'fmt-catalogo' });
    expect(post.mock.calls[0]?.[0]).toBe('/v1/contents');
    expect(post.mock.calls[0]?.[1]).toEqual({
      name: 'Listino 1/2026',
      key: 'catalogo/listino-1-2026',
      siteId: 'site-1',
      state: 'PUBLISHED',
      locale: 'it-it',
      format: { id: 'fmt-catalogo' },
      parts: {
        brand: { data: 'no-such-id', format: 'reference' },
        tags: { data: ['tag-1', 'tag-1'], format: 'referenceList' },
        region: { data: 'Toscana', format: 'select' },
        title: { data: 'Listino 1/2026', format: 'string' },
      },
    });
  });

  it('still refuses a field that is not part of the format, and keeps the native payload shape', async () => {
    const post = vi.fn().mockResolvedValue({ payload: { id: 'content-new' }, metadata: {} });
    const get = vi.fn().mockResolvedValue({ payload: { projects: [{ id: 'proj-1', stages: [{ siteId: 'site-1' }] }] }, metadata: {} });
    const repo = makeRepo({ post, get }, { get: vi.fn().mockResolvedValue(CATALOGO) });

    await expect(repo.publishContent({
      siteId: 'site-1', name: 'x', key: 'k', locale: 'it-it', formatId: 'fmt-catalogo', fields: { nope: 'x' },
    })).rejects.toBeInstanceOf(WaldeValidationError);

    await repo.publishContent({
      siteId: 'site-1', name: 'Post', key: 'blog/post', locale: 'it-it', formatId: 'native:post:v01', fields: { body: '# Hi' }, metadata: { title: 'T' },
    });
    // The refused publish never reached the wire, so the native one is the first post.
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0]?.[1]).toEqual({
      name: 'Post',
      key: 'blog/post',
      siteId: 'site-1',
      state: 'PUBLISHED',
      locale: 'it-it',
      format: { id: 'native:post:v01' },
      parts: { body: { data: '# Hi', format: 'markdown' }, metadata: { data: { title: 'T' }, format: 'keyvalue' } },
    });
  });
});
