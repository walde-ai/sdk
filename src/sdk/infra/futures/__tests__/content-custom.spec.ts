import { describe, it, expect, vi } from 'vitest';

import { SiteFuture } from '../site-future';
import { ContentFuture, CustomContentParams } from '../content-future';
import { ListContents } from '@/sdk/domain/interactors/content/list-contents';
import type { ContentRepo, PublishContentParams } from '@/sdk/domain/ports/out/content-repo';
import { Content, ContentState } from '@/sdk/domain/entities';
import { WaldeValidationError } from '@/sdk/domain/errors';

/**
 * `setCustomContent` (spec issues/2026-12-01-reference-fields): the
 * key-based publish of a custom-format post with typed field values. It
 * mirrors `setContent` — list the site's contents, match the key, pass the
 * existing id to the unified publish so a repeated key supersedes the previous
 * version — resolves to the `Content` identity, carries a server rejection as
 * the error's message, and refuses the native format locally.
 */
const CATALOGO: CustomContentParams = {
  formatId: 'fmt-catalogo',
  key: 'catalogo/vb-electric/listino-1-2026',
  name: 'Listino 1/2026',
  locale: 'it-it',
  fields: { brand: '1fwsl7uqtdo8wukfvwfyh', tags: ['0vqtepoyyxdgc5i888qdm'], title: 'Listino 1/2026' },
};

function row(id: string, key: string, formatId: string = 'fmt-catalogo'): Content {
  return new Content(id, 'site-1', 'Existing', key, ContentState.PUBLISHED, formatId);
}

function makeHarness(stored: Content[]) {
  const contentRepo = {
    list: vi.fn(async () => stored),
    publishContent: vi.fn(async (_params: PublishContentParams) => ({ id: 'content-new' })),
    get: vi.fn(),
    pushContent: vi.fn(),
    delete: vi.fn(),
    restore: vi.fn(),
  };
  const parent = { getConfig: () => ({ contentRepo }) } as never;
  const siteFuture = new SiteFuture({ parent, sitesRepo: {} as never, siteId: 'site-1' });
  return { contentRepo, parent, siteFuture };
}

describe('SiteFuture.setCustomContent', () => {
  it('publishes the typed fields against the format and resolves to the Content identity', async () => {
    const { contentRepo, siteFuture } = makeHarness([]);

    const result = await siteFuture.setCustomContent(CATALOGO).resolve();

    expect(contentRepo.publishContent).toHaveBeenCalledTimes(1);
    expect(contentRepo.publishContent.mock.calls[0]![0]).toEqual({
      siteId: 'site-1',
      name: 'Listino 1/2026',
      key: CATALOGO.key,
      locale: 'it-it',
      formatId: 'fmt-catalogo',
      fields: CATALOGO.fields,
    });
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(result.value).toEqual(new Content('content-new', 'site-1', 'Listino 1/2026', CATALOGO.key, ContentState.PUBLISHED, 'fmt-catalogo'));
    }
  });

  it('supersedes by key: an existing post with the key receives a new version', async () => {
    const { contentRepo, siteFuture } = makeHarness([row('content-1', 'brands/vb-electric', 'fmt-brand'), row('content-2', CATALOGO.key)]);

    const result = await siteFuture.setCustomContent(CATALOGO).resolve();

    expect(contentRepo.publishContent).toHaveBeenCalledWith(expect.objectContaining({ contentId: 'content-2' }));
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(result.value.id).toBe('content-new');
    }
  });

  it('creates a new post when no published post holds the key, as the listing omits a soft-deleted one', async () => {
    const { contentRepo, siteFuture } = makeHarness([row('content-1', 'some/other/key')]);

    await siteFuture.setCustomContent(CATALOGO).resolve();

    expect(contentRepo.publishContent).toHaveBeenCalledTimes(1);
    expect(contentRepo.publishContent.mock.calls[0]![0]).not.toHaveProperty('contentId');
  });

  it('carries a server rejection as the error, message included', async () => {
    const { contentRepo, siteFuture } = makeHarness([]);
    contentRepo.publishContent.mockResolvedValueOnce(Promise.reject(new Error("Reference 'brand' points at content 'vb-electric', which does not exist")) as never);

    const result = await siteFuture.setCustomContent(CATALOGO).resolve();

    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error.message).toBe("Reference 'brand' points at content 'vb-electric', which does not exist");
    }
  });

  it('refuses the native format locally with a WaldeValidationError pointing at setContent, publishing nothing', () => {
    const { contentRepo, siteFuture } = makeHarness([]);

    const assertion = expect(() => siteFuture.setCustomContent({ ...CATALOGO, formatId: 'native:post:v01' }));

    assertion.toThrow(WaldeValidationError);
    assertion.toThrow(/setContent/);
    expect(contentRepo.publishContent).not.toHaveBeenCalled();
  });

  it('requires the site id like every content operation', () => {
    const parent = { getConfig: () => ({}) } as never;
    const siteless = new SiteFuture({ parent, sitesRepo: {} as never });

    expect(() => siteless.setCustomContent(CATALOGO)).toThrow(/Site ID/);
  });
});

describe('ContentFuture custom branch', () => {
  it('is the future the accessor builds, and the list read goes through ListContents.findByKey', async () => {
    const { contentRepo, siteFuture } = makeHarness([row('content-2', CATALOGO.key)]);
    const findByKey = vi.spyOn(ListContents.prototype, 'findByKey');

    const future = siteFuture.setCustomContent(CATALOGO);
    expect(future).toBeInstanceOf(ContentFuture);

    await future.resolve();

    expect(findByKey).toHaveBeenCalledWith('site-1', CATALOGO.key);
    expect(contentRepo.list).toHaveBeenCalledWith('site-1');
  });
});
