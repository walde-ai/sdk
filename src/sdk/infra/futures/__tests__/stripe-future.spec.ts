import { describe, expect, it, vi } from 'vitest';

import { WaldeConfigurationError, WaldeStripeError, WaldeUsageError, WaldeValidationError } from '@/sdk/domain/errors';
import { AdminHttpClient } from '@/sdk/infra/adapters/admin-http-client';
import { ApiClient } from '@/sdk/infra/adapters/api-client';
import { HttpStripeRepository, STRIPE_UNSUPPORTED_MESSAGE } from '@/sdk/infra/adapters/repositories/http-stripe-repo';
import { WaldeAdminBrowser, type WaldeAdminBrowserConfig } from '@/sdk/infra/futures/walde-admin-browser';
import { WaldeAdmin } from '@/sdk/infra/futures/walde-admin-future';

/** The tenant's Stripe accounts (spec issues/2026-12-23-stripe-connector, spec-01) on both admin roots, down to the HTTP request. */

const CONNECTION = { id: 'acct_1-test', accountId: 'acct_1', mode: 'test', method: 'keys', name: 'Panificio Borvano', keyEnding: '9Hx2', state: 'active', problems: [], usedBy: [], lastEventAt: '' };
const STAGE = { stage: 'dev', connection: CONNECTION, receivers: ['fulfil-order'] };
const KEYS = { secretKey: 'the-secret-key', publishableKey: 'the-publishable-key' };

type Answer = { readonly status: number; readonly body: object | null };

/** Both roots over a platform that gives every request the same answer, and the requests it got. */
function rootsOver({ status, body }: Answer) {
  const requests: string[][] = [];
  const fetchImpl = vi.fn(async (url: unknown, init?: RequestInit) => {
    requests.push([init!.method!, String(url), ...(typeof init!.body === 'string' ? [init!.body] : [])]);
    return new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  });
  const http = new AdminHttpClient('https://api.example.com', { getIdToken: async () => 'token' } as never, fetchImpl as never);
  const config = { stripeRepo: new HttpStripeRepository(new ApiClient(http)), projectDeploymentsRepo: {} };
  const admins = [new WaldeAdmin(config as unknown as ConstructorParameters<typeof WaldeAdmin>[0]), new WaldeAdminBrowser(config as unknown as WaldeAdminBrowserConfig)] as const;
  return { admins, requests };
}

const answering = (payload: object): Answer => ({ status: 200, body: { payload, metadata: {} } });
const refusing = (status: number, error: string): Answer => ({ status, body: { payload: {}, metadata: { error } } });

async function failureOf(future: { resolve(): Promise<{ isErr(): boolean; unwrapErr(): unknown }> }): Promise<unknown> {
  const result = await future.resolve();
  return result.isErr() ? result.unwrapErr() : null;
}

describe('admin.stripe()', () => {
  it('answers what each route holds, on both roots', async () => {
    for (const admin of rootsOver(answering({ connections: [CONNECTION], signIn: false, usableInCode: true, connection: CONNECTION, stages: [STAGE], stage: STAGE })).admins) {
      expect((await admin.stripe().get().resolve()).unwrap()).toEqual({ connections: [CONNECTION], signIn: false, usableInCode: true });
      expect((await admin.stripe().connections().list().resolve()).unwrap()).toEqual([CONNECTION]);
      expect((await admin.stripe().connections().connect(KEYS).resolve()).unwrap()).toEqual(CONNECTION);
      expect((await admin.stripe().connection({ id: CONNECTION.id }).replaceKeys(KEYS).resolve()).unwrap()).toEqual(CONNECTION);
      expect((await admin.project({ id: 'p-1' }).stripe().get().resolve()).unwrap()).toEqual([STAGE]);
      expect((await admin.project({ id: 'p-1' }).stage({ name: 'dev' }).stripe().use({ connectionId: CONNECTION.id, live: false }).resolve()).unwrap()).toEqual(STAGE);
    }
  });

  it('sends one request to the route of each call', async () => {
    const { admins: [admin], requests } = rootsOver(answering({ connections: [] }));
    const stage = admin.project({ id: 'p/1' }).stage({ name: 'dev' }).stripe();
    await admin.stripe().connections().list().resolve();
    await admin.stripe().connections().connect(KEYS).resolve();
    await admin.stripe().connection({ id: 'acct_1-live' }).replaceKeys(KEYS).resolve();
    await admin.stripe().connection({ id: 'acct_1-live' }).disconnect().resolve();
    await admin.project({ id: 'p/1' }).stripe().get().resolve();
    await stage.use({ connectionId: 'acct_1-live', live: true }).resolve();
    await stage.release().resolve();
    expect(requests).toEqual([
      ['GET', 'https://api.example.com/v1/stripe/connections'],
      ['POST', 'https://api.example.com/v1/stripe/connections', JSON.stringify(KEYS)],
      ['PUT', 'https://api.example.com/v1/stripe/connections/acct_1-live/keys', JSON.stringify(KEYS)],
      ['DELETE', 'https://api.example.com/v1/stripe/connections/acct_1-live'],
      ['GET', 'https://api.example.com/v1/projects/p%2F1/stripe'],
      ['PUT', 'https://api.example.com/v1/projects/p%2F1/stages/dev/stripe', JSON.stringify({ connectionId: 'acct_1-live', live: true })],
      ['DELETE', 'https://api.example.com/v1/projects/p%2F1/stages/dev/stripe'],
    ]);
  });

  it.each([
    [400, 'key-invalid'], [403, 'key-permission'], [409, 'account-taken'], [502, 'unavailable'],
  ])('resolves a refusal with the status %i to WaldeStripeError with its reason and sentence, and without the keys', async (status, reason) => {
    const { admins: [admin] } = rootsOver(refusing(status, `stripe/${reason}: A sentence for a person.`));
    const error = await failureOf(admin.stripe().connections().connect(KEYS));
    expect(error).toBeInstanceOf(WaldeStripeError);
    expect(error).toMatchObject({ reason, message: 'A sentence for a person.' });
    expect(JSON.stringify([error, (error as Error).stack])).not.toMatch(/the-(secret|publishable)-key/);
  });

  it('keeps a failure it does not know, and says when the platform has no routes', async () => {
    const { admins: [other] } = rootsOver(refusing(409, 'stripe/of-tomorrow: Later.'));
    expect(await failureOf(other.stripe().connections().list())).not.toBeInstanceOf(WaldeStripeError);
    const { admins: [older] } = rootsOver({ status: 403, body: { message: 'Missing Authentication Token' } });
    const error = await failureOf(older.stripe().connections().list());
    expect(error).toBeInstanceOf(WaldeConfigurationError);
    expect((error as Error).message).toBe(STRIPE_UNSUPPORTED_MESSAGE);
  });

  it('refuses a wrong parameter in the chain, and the navigation itself', async () => {
    const { admins: [admin], requests } = rootsOver(answering({}));
    const stage = admin.project({ id: 'p-1' }).stage({ name: 'dev' }).stripe();
    expect(() => admin.stripe().connections().connect({ ...KEYS, secretKey: '' })).toThrow(WaldeValidationError);
    expect(() => admin.stripe().connection({ id: '' })).toThrow(WaldeValidationError);
    expect(() => stage.use({ connectionId: 'acct_1-live' } as never)).toThrow(WaldeValidationError);
    for (const navigation of [admin.stripe(), admin.stripe().connections(), admin.stripe().connection({ id: '1' }), admin.project({ id: 'p-1' }).stripe(), stage]) {
      await expect(navigation.resolve()).rejects.toBeInstanceOf(WaldeUsageError);
    }
    expect(requests).toEqual([]);
  });
});
