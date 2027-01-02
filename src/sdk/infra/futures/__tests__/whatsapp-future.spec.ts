import { describe, expect, it, vi } from 'vitest';

import { WaldeConfigurationError, WaldeUsageError, WaldeValidationError, WaldeWhatsAppError } from '@/sdk/domain/errors';
import type { AdminHttpClient } from '@/sdk/infra/adapters/admin-http-client';
import { ApiClient } from '@/sdk/infra/adapters/api-client';
import { HttpWhatsAppRepository, WHATSAPP_UNSUPPORTED_MESSAGE } from '@/sdk/infra/adapters/repositories/http-whatsapp-repo';
import { WaldeAdminBrowser, type WaldeAdminBrowserConfig } from '@/sdk/infra/futures/walde-admin-browser';
import { WaldeAdmin } from '@/sdk/infra/futures/walde-admin-future';

/** The tenant's WhatsApp numbers (spec issues/2026-12-23-whatsapp-connector, spec-01) on both admin roots, down to the request. */

const NUMBER = { id: '106540352242922', phoneNumber: '+390230561180', displayName: 'Panificio Borvano', state: 'active', problems: [], usedBy: null };
const TEMPLATE = { name: 'order-ready', language: 'it', category: 'UTILITY', body: 'Pronto.', status: 'rejected', rejectionReason: 'Too long.', approvedBody: '' };
const STAGE = { stage: 'dev', receivers: [], numbers: [{ identifier: 'default', number: NUMBER }] };

function rootsOver(request: ReturnType<typeof vi.fn>) {
  const http = Object.fromEntries((['get', 'post', 'put', 'delete'] as const).map((method) => [method, (...args: unknown[]) => request(method, ...args)]));
  const config = { whatsappRepo: new HttpWhatsAppRepository(new ApiClient(http as unknown as AdminHttpClient)), projectDeploymentsRepo: {} };
  return [new WaldeAdmin(config as unknown as ConstructorParameters<typeof WaldeAdmin>[0]), new WaldeAdminBrowser(config as unknown as WaldeAdminBrowserConfig)];
}

const answering = (payload: unknown) => vi.fn(async () => ({ payload, metadata: {} }));
const failing = (details: object) => vi.fn(async () => { throw Object.assign(new Error('refused'), { details }); });

describe('admin.whatsapp()', () => {
  it.each(rootsOver(answering({ appId: 'a', numbers: [NUMBER], number: NUMBER, pin: '482913', stages: [STAGE], stage: STAGE, templates: [TEMPLATE] })))('answers what each route holds', async (admin) => {
    const connect = { code: 'c', messagingAccountId: '1', phoneNumberId: '2' };
    expect((await admin.whatsapp().signup().resolve()).unwrap()).toMatchObject({ appId: 'a' });
    expect((await admin.whatsapp().numbers().list().resolve()).unwrap()).toEqual([NUMBER]);
    expect((await admin.whatsapp().numbers().connect(connect).resolve()).unwrap()).toEqual(NUMBER);
    expect((await admin.whatsapp().number({ id: '1' }).register({ pin: '' }).resolve()).unwrap()).toEqual(NUMBER);
    expect((await admin.whatsapp().number({ id: '1' }).pin().resolve()).unwrap()).toBe('482913');
    expect((await admin.whatsapp().number({ id: '1' }).templates().list().resolve()).unwrap()).toEqual([TEMPLATE]);
    expect((await admin.project({ id: 'p-1' }).whatsapp().get().resolve()).unwrap()).toEqual([STAGE]);
    expect((await admin.project({ id: 'p-1' }).stage({ name: 'dev' }).whatsapp().use({ numberId: '1', identifier: 'default', move: true }).resolve()).unwrap()).toEqual(STAGE);
  });

  it('sends one request to the route of each call', async () => {
    const request = answering({});
    const [admin] = rootsOver(request);
    const stage = admin!.project({ id: 'p/1' }).stage({ name: 'dev' }).whatsapp();
    await admin!.whatsapp().numbers().connect({ code: 'c', messagingAccountId: '1', phoneNumberId: '2' }).resolve();
    await admin!.whatsapp().number({ id: '2' }).register({ pin: '482913' }).resolve();
    await admin!.whatsapp().number({ id: '2' }).templates().list().resolve();
    await admin!.whatsapp().number({ id: '2' }).disconnect().resolve();
    await stage.use({ numberId: '2', identifier: 'bookings', move: false }).resolve();
    await stage.release({ identifier: 'bookings' }).resolve();
    expect(request.mock.calls.map((call: unknown[]) => call.slice(0, 3))).toEqual([
      ['post', '/v1/whatsapp/numbers', { code: 'c', messagingAccountId: '1', phoneNumberId: '2' }],
      ['post', '/v1/whatsapp/numbers/2/registration', { pin: '482913' }],
      ['get', '/v1/whatsapp/numbers/2/templates'],
      ['delete', '/v1/whatsapp/numbers/2'],
      ['put', '/v1/projects/p%2F1/stages/dev/whatsapp/bookings', { numberId: '2', move: false }],
      ['delete', '/v1/projects/p%2F1/stages/dev/whatsapp/bookings'],
    ].map((call) => expect.arrayContaining(call)));
  });

  it('resolves a refusal to WaldeWhatsAppError with its reason and sentence', async () => {
    const response = { payload: {}, metadata: { error: 'whatsapp/number-in-use: The stage prod uses the number.' } };
    const [admin] = rootsOver(failing({ statusCode: 409, response }));
    const result = await admin!.whatsapp().numbers().list().resolve();
    const error = result.isErr() ? result.error : null;
    expect(error).toBeInstanceOf(WaldeWhatsAppError);
    expect(error).toMatchObject({ reason: 'number-in-use', message: 'The stage prod uses the number.' });
  });

  it('keeps a failure it does not know, and says when the platform has no routes', async () => {
    const unknown = failing({ statusCode: 409, response: { payload: {}, metadata: { error: 'whatsapp/of-tomorrow: Later.' } } });
    const [other] = rootsOver(unknown);
    expect((await other!.whatsapp().numbers().list().resolve()).isErr()).toBe(true);
    const [older] = rootsOver(failing({ statusCode: 403, response: { message: 'Missing Authentication Token' } }));
    const result = await older!.whatsapp().numbers().list().resolve();
    const error = result.isErr() ? result.error : null;
    expect(error).toBeInstanceOf(WaldeConfigurationError);
    expect(error!.message).toBe(WHATSAPP_UNSUPPORTED_MESSAGE);
  });

  it('refuses a wrong parameter in the chain, and the navigation itself', async () => {
    const [admin] = rootsOver(answering({}));
    const stage = admin!.project({ id: 'p-1' }).stage({ name: 'dev' }).whatsapp();
    expect(() => stage.use({ numberId: '1', identifier: 'Not Valid', move: true })).toThrow(WaldeValidationError);
    expect(() => stage.use({ numberId: '1', identifier: 'default' } as never)).toThrow(WaldeValidationError);
    expect(() => stage.release({ identifier: '' })).toThrow(WaldeValidationError);
    expect(() => admin!.whatsapp().number({ id: '' })).toThrow(WaldeValidationError);
    for (const navigation of [admin!.whatsapp(), admin!.whatsapp().numbers(), admin!.whatsapp().number({ id: '1' }), admin!.project({ id: 'p-1' }).whatsapp(), stage]) {
      await expect(navigation.resolve()).rejects.toBeInstanceOf(WaldeUsageError);
    }
  });
});
