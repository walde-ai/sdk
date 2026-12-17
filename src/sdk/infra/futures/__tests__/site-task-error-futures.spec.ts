import { describe, expect, it, vi } from 'vitest';

import { none, some } from '@/std';
import type { SiteTaskError } from '@/sdk/domain/entities/site-task-error';
import { WaldeUsageError, WaldeValidationError } from '@/sdk/domain/errors';
import type { SiteTaskErrorRepository } from '@/sdk/domain/ports/out/site-task-error-repository';
import { BrowserSiteFuture } from '@/sdk/infra/futures/browser-site-future';
import { SiteTaskErrorsFuture } from '@/sdk/infra/futures/site-task-errors-future';

const RECORD: SiteTaskError = {
  siteId: 'site-1',
  errorId: 'Bx7c1hzGliAEJ0Q=',
  taskName: 'checkout-api',
  taskKind: 'api',
  outcome: 'failed',
  occurredAt: '2026-12-16T11:59:59.000Z',
  errorName: 'Error',
  errorMessage: 'boom',
  errorStack: 'Error: boom',
  reason: '',
  durationMs: 214,
};

function repoAnswering(find: SiteTaskErrorRepository['find']): SiteTaskErrorRepository & { find: ReturnType<typeof vi.fn> } {
  return { find: vi.fn(find) };
}

describe('SiteTaskErrorsFuture chain', () => {
  it('runs nothing before resolve and answers ok(some(error)) for a found line', async () => {
    const repo = repoAnswering(async () => some(RECORD));
    const future = new SiteTaskErrorsFuture({ siteTaskErrorRepo: repo, siteId: 'site-1' }).find({ errorId: RECORD.errorId });

    expect(repo.find).not.toHaveBeenCalled();
    const result = await future.resolve();

    expect(repo.find).toHaveBeenCalledWith({ siteId: 'site-1', errorId: RECORD.errorId });
    expect(result.isOk()).toBe(true);
    const option = result.unwrap();
    expect(option.isSome() && option.value).toEqual(RECORD);
  });

  it('answers ok(none()) for a miss and err(message) for a refusal', async () => {
    const miss = await new SiteTaskErrorsFuture({ siteTaskErrorRepo: repoAnswering(async () => none()), siteId: 'site-1' })
      .find({ errorId: 'x' })
      .resolve();
    expect(miss.isOk()).toBe(true);
    expect(miss.unwrap().isNone()).toBe(true);

    const refused = await new SiteTaskErrorsFuture({
      siteTaskErrorRepo: repoAnswering(async () => {
        throw new WaldeValidationError("site/not-found: Site 'site-1' not found");
      }),
      siteId: 'site-1',
    })
      .find({ errorId: 'x' })
      .resolve();
    expect(refused.isErr()).toBe(true);
    expect(refused.unwrapErr()).toBe("site/not-found: Site 'site-1' not found");
  });

  it('checks the id when the chain is built, before any request', () => {
    const repo = repoAnswering(async () => none());
    const errors = new SiteTaskErrorsFuture({ siteTaskErrorRepo: repo, siteId: 'site-1' });

    for (const errorId of ['has space', '', 'a'.repeat(129), 'quote"', undefined as unknown as string]) {
      expect(() => errors.find({ errorId })).toThrow(WaldeValidationError);
    }
    expect(() => errors.find({ errorId: 'has space' })).toThrow(
      'Invalid error id "has space": use 1 to 128 characters of letters, digits, and + / = _ . : -',
    );
    expect(repo.find).not.toHaveBeenCalled();
  });

  it('refuses to resolve the navigation future', async () => {
    await expect(
      new SiteTaskErrorsFuture({ siteTaskErrorRepo: repoAnswering(async () => none()), siteId: 'site-1' }).resolve(),
    ).rejects.toBeInstanceOf(WaldeUsageError);
  });

  it('is reachable from the browser site future, which never mediates it', async () => {
    const repo = repoAnswering(async () => some(RECORD));
    const mediator = { consult: vi.fn() };
    const site = new BrowserSiteFuture({} as never, 'site-1', mediator as never, undefined, undefined, repo);

    const result = await site.taskErrors().find({ errorId: RECORD.errorId }).resolve();

    const option = result.unwrap();
    expect(option.isSome() && option.value).toEqual(RECORD);
    expect(mediator.consult).not.toHaveBeenCalled();
    expect(() => new BrowserSiteFuture({} as never, 'site-1').taskErrors()).toThrow('SiteTaskErrorRepository not configured on BrowserSiteFuture');
  });
});
