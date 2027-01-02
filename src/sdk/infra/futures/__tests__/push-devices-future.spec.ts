import { describe, expect, it, vi } from 'vitest';

import { WaldeUnexpectedError, WaldeUsageError } from '@/sdk/domain/errors';
import type { BackendCommunication } from '@/sdk/domain/ports/out/backend-communication';
import { HttpPushDevicesRepository } from '@/sdk/infra/adapters/repositories/http-push-devices-repo';
import { WaldeAdminBrowser, type WaldeAdminBrowserConfig } from '@/sdk/infra/futures/walde-admin-browser';

const ID = '01KD5M8Q4T0V6X2Y9ZABCDEFGH';
const EVENTS = { question: true, deploymentFailed: true, gitHubAttention: false };
const BODY = { subscription: { endpoint: 'https://web.push.apple.com/a', p256dh: 'key', auth: 'secret' }, events: EVENTS };

function pushDevicesOver(backend: Partial<Record<'delete' | 'get' | 'put', (...args: unknown[]) => Promise<unknown>>>) {
  const pushDevicesRepo = new HttpPushDevicesRepository(backend as unknown as BackendCommunication);
  return new WaldeAdminBrowser({ pushDevicesRepo } as unknown as WaldeAdminBrowserConfig).pushDevices();
}

describe('admin.pushDevices()', () => {
  it('reads, registers and removes the device of this browser', async () => {
    const device = { publicKey: 'BAbc', registered: true, events: EVENTS, availableEvents: ['deploymentFailed', 'gitHubAttention'] };
    const backend = { get: vi.fn(async () => device), put: vi.fn(async () => undefined), delete: vi.fn(async () => undefined) };
    const devices = pushDevicesOver(backend);

    expect(await devices.get({ deviceId: ID }).resolve()).toMatchObject({ value: device });
    expect((await devices.put({ deviceId: ID, ...BODY }).resolve()).isOk()).toBe(true);
    expect((await devices.delete({ deviceId: ID }).resolve()).isOk()).toBe(true);
    expect([backend.get.mock.calls, backend.put.mock.calls, backend.delete.mock.calls]).toEqual([
      [[`/v1/push-devices/${ID}`]], [[`/v1/push-devices/${ID}`, BODY]], [[`/v1/push-devices/${ID}`]],
    ]);
  });

  it('answers a failure as an error', async () => {
    const result = await pushDevicesOver({ put: async () => { throw new Error('503'); } }).put({ deviceId: ID, ...BODY }).resolve();
    expect(result.isErr() && result.error).toBeInstanceOf(WaldeUnexpectedError);
  });

  it('is nothing to resolve on its own', async () => {
    await expect(pushDevicesOver({}).resolve()).rejects.toBeInstanceOf(WaldeUsageError);
  });
});
