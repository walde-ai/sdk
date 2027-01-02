import { describe, expect, it, vi } from 'vitest';

import type { CommandDescriptor } from '@/sdk/domain/entities/command-descriptor';
import type { OpenItem } from '@/sdk/domain/entities/open-item';
import { type SerializedResult, serializeResult } from '@/sdk/domain/entities/serialized-result';
import { WaldeUnexpectedError, WaldeUsageError } from '@/sdk/domain/errors';
import type { BackendCommunication } from '@/sdk/domain/ports/out/backend-communication';
import { HttpOpenItemsRepository } from '@/sdk/infra/adapters/repositories/http-open-items-repo';
import { hydrateCommand, type MediationGraph } from '@/sdk/infra/futures/hydrate-command';
import { WaldeAdminBrowser, type WaldeAdminBrowserConfig } from '@/sdk/infra/futures/walde-admin-browser';
import { WaldeAdmin } from '@/sdk/infra/futures/walde-admin-future';

/** `admin.openItems().list()` (spec issues/2026-12-22-hub-ux, spec-05) on both admin roots, over the HTTP repository. */

const ITEMS: OpenItem[] = [
  { kind: 'deployment-failed', projectId: 'p-8kq2', stageName: 'prod', deploymentId: 'd-551', reason: 'ui-build', since: '2026-12-22T08:51:07.000Z' },
  { kind: 'github-attention', projectId: 'p-9mv4', state: 'conflict', repository: 'studio-nove/site', since: '2026-12-21T17:20:00.000Z' },
];

function rootsOver(get: (path: string) => Promise<unknown>) {
  const openItemsRepo = new HttpOpenItemsRepository({ get } as unknown as BackendCommunication);
  return [
    new WaldeAdmin({ openItemsRepo } as unknown as ConstructorParameters<typeof WaldeAdmin>[0]),
    new WaldeAdminBrowser({ openItemsRepo } as unknown as WaldeAdminBrowserConfig),
  ];
}

describe('admin.openItems()', () => {
  it('lists the items of GET /v1/open-items on every root', async () => {
    const get = vi.fn(async () => ({ items: ITEMS }));
    for (const admin of rootsOver(get)) {
      const result = await admin.openItems().list().resolve();
      expect(result.isOk() && result.value).toEqual(ITEMS);
    }
    expect(get.mock.calls).toEqual([['/v1/open-items'], ['/v1/open-items']]);
  });

  it('answers a failure as an error, never as an empty list', async () => {
    for (const admin of rootsOver(async () => { throw new Error('503'); })) {
      const result = await admin.openItems().list().resolve();
      expect(result.isErr() && result.error).toBeInstanceOf(WaldeUnexpectedError);
    }
  });

  it('asks the mediator first, and the server when the mediator declines', async () => {
    const get = vi.fn(async () => ({ items: ITEMS }));
    const mediate = vi.fn<(command: CommandDescriptor) => Promise<SerializedResult | null>>(async () => ({ ok: true, value: [ITEMS[0]] }));
    const openItemsRepo = new HttpOpenItemsRepository({ get } as unknown as BackendCommunication);
    const list = () => new WaldeAdminBrowser({ openItemsRepo, mediator: { mediate } } as unknown as WaldeAdminBrowserConfig).openItems().list().resolve();

    expect(await list()).toMatchObject({ value: [ITEMS[0]] });
    expect(get).not.toHaveBeenCalled();
    mediate.mockResolvedValueOnce({ ok: false, error: '503' });
    const failed = await list();
    expect(failed.isErr() && failed.error).toMatchObject({ message: '503' });
    mediate.mockResolvedValueOnce(null);
    expect(await list()).toMatchObject({ value: ITEMS });
    expect(mediate.mock.calls[0]).toEqual([{ op: 'open-items.list', params: {} }]);
  });

  it('answers a host of the mediation with the same items, or with the message of the failure', async () => {
    const get = vi.fn(async (): Promise<unknown> => ({ items: ITEMS }));
    const openItemsRepo = new HttpOpenItemsRepository({ get } as unknown as BackendCommunication);
    const hydrated = hydrateCommand({ op: 'open-items.list', params: {} }, { openItemsRepo } as MediationGraph);

    expect(serializeResult(await hydrated.resolve())).toEqual({ ok: true, value: ITEMS });
    get.mockRejectedValueOnce(new Error('503'));
    expect(serializeResult(await hydrated.resolve())).toEqual({ ok: false, error: '503' });
  });

  it('refuses to resolve the navigation itself', async () => {
    for (const admin of rootsOver(async () => ({ items: [] }))) {
      await expect(admin.openItems().resolve()).rejects.toBeInstanceOf(WaldeUsageError);
    }
  });
});
