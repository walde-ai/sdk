import { describe, expect, it, vi } from 'vitest';

import { err, none, ok, some } from '@/std';
import type { UserPoolManifest } from '@/sdk/domain/entities/auth/user-pool-config';
import { WaldeAuthFlowError, WaldeConfigurationError, WaldeNetworkError } from '@/sdk/domain/errors';
import type { ResolveSessionTokens } from '@/sdk/domain/interactors/auth/resolve-session-tokens';
import {
  type IUserPoolManifestReader,
  NOT_A_MANIFEST_REASON,
} from '@/sdk/domain/ports/out/user-pool-manifest-reader';
import { SessionCloudApiTokenSource } from '../session-cloud-api-token-source';

function makeManifest(apis: Record<string, unknown>, poolCount = 2): UserPoolManifest {
  const pools = [
    {
      name: 'customers',
      default: true,
      userPoolId: 'eu-central-1_cust',
      clientId: 'client-cust',
      region: 'eu-central-1',
      endpoint: 'https://cognito-idp.eu-central-1.amazonaws.com/',
      attributes: [],
    },
    {
      name: 'staff',
      default: false,
      userPoolId: 'eu-central-1_staff',
      clientId: 'client-staff',
      region: 'eu-central-1',
      endpoint: 'https://cognito-idp.eu-central-1.amazonaws.com/',
      attributes: [],
    },
  ].slice(0, poolCount);
  return { pools, apis };
}

describe('SessionCloudApiTokenSource', () => {
  it('returns none when the site publishes no manifest or no pools, API has no entry, or API is public', async () => {
    const resolveTokens = { execute: vi.fn() } as unknown as ResolveSessionTokens;

    const failingReader: IUserPoolManifestReader = {
      read: async () => err(new WaldeConfigurationError('no manifest')),
      resolvePool: vi.fn(),
      peekManifest: () => null,
    };
    const fromMissing = new SessionCloudApiTokenSource(failingReader, resolveTokens);
    expect((await fromMissing.getToken('get-cart')).unwrap().isNone()).toBe(true);

    const noPoolsReader: IUserPoolManifestReader = {
      read: async () => ok(makeManifest({ 'get-cart': { mode: 'required', pools: ['customers'] } }, 0)),
      resolvePool: vi.fn(),
      peekManifest: () => null,
    };
    expect((await new SessionCloudApiTokenSource(noPoolsReader, resolveTokens).getToken('get-cart')).unwrap().isNone()).toBe(true);

    const populatedReader: IUserPoolManifestReader = {
      read: async () =>
        ok(
          makeManifest({
            'contact-form': { mode: 'public', pools: [] },
          }),
        ),
      resolvePool: vi.fn(),
      peekManifest: () => null,
    };
    const source = new SessionCloudApiTokenSource(populatedReader, resolveTokens);
    expect((await source.getToken('unknown-api')).unwrap().isNone()).toBe(true);
    expect((await source.getToken('contact-form')).unwrap().isNone()).toBe(true);
    expect(resolveTokens.execute).not.toHaveBeenCalled();
  });

  it('walks accepted pools in declaration order and returns the first active (or refreshed) ID token', async () => {
    const reader: IUserPoolManifestReader = {
      read: async () =>
        ok(
          makeManifest({
            'get-ticket': { mode: 'required', pools: ['customers', 'staff'] },
            'get-catalog': { mode: 'optional', pools: ['customers'] },
          }),
        ),
      resolvePool: vi.fn(),
      peekManifest: () => null,
    };

    const execute = vi.fn(async ({ poolSelector }: { readonly poolSelector: string | undefined }) => {
      if (poolSelector === 'customers') {
        return ok(none());
      }
      if (poolSelector === 'staff') {
        return ok(some({ idToken: 'refreshed-staff-id-token', accessToken: 'staff-access' }));
      }
      return ok(none());
    });
    const source = new SessionCloudApiTokenSource(reader, { execute } as unknown as ResolveSessionTokens);

    const ticketToken = (await source.getToken('get-ticket')).unwrap();
    expect(ticketToken.isSome() && ticketToken.value).toBe('refreshed-staff-id-token');
    expect(execute).toHaveBeenNthCalledWith(1, { poolSelector: 'customers', maxAgeMs: Number.POSITIVE_INFINITY });
    expect(execute).toHaveBeenNthCalledWith(2, { poolSelector: 'staff', maxAgeMs: Number.POSITIVE_INFINITY });

    const catalogToken = (await source.getToken('get-catalog')).unwrap();
    expect(catalogToken.isNone()).toBe(true);
  });

  it('reads neither the manifest nor a session while mayHoldSession answers false', async () => {
    const read = vi.fn(async () => ok(makeManifest({ 'get-cart': { mode: 'required', pools: ['customers'] } })));
    const execute = vi.fn(async () => ok(some({ idToken: 'customer-id-token' })));
    let signedIn = false;
    const source = new SessionCloudApiTokenSource(
      { read } as unknown as IUserPoolManifestReader,
      { execute } as unknown as ResolveSessionTokens,
      () => signedIn,
    );

    expect((await source.getToken('get-cart')).unwrap().isNone()).toBe(true);
    expect(read).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();

    signedIn = true;
    const token = (await source.getToken('get-cart')).unwrap();
    expect(token.isSome() && token.value).toBe('customer-id-token');
  });

  it('returns none when the site answers a page in place of its manifest', async () => {
    const read = async () =>
      err(new WaldeNetworkError('response was not valid JSON', undefined, { reason: NOT_A_MANIFEST_REASON }));
    const source = new SessionCloudApiTokenSource(
      { read } as unknown as IUserPoolManifestReader,
      { execute: vi.fn() } as unknown as ResolveSessionTokens,
    );

    expect((await source.getToken('get-cart')).unwrap().isNone()).toBe(true);
  });

  it('returns the error of a manifest that cannot be read', async () => {
    const offline = new WaldeNetworkError('HTTP request failed', new TypeError('Failed to fetch'));
    const execute = vi.fn();
    const source = new SessionCloudApiTokenSource(
      { read: async () => err(offline) } as unknown as IUserPoolManifestReader,
      { execute } as unknown as ResolveSessionTokens,
    );

    expect((await source.getToken('get-cart')).unwrapErr()).toBe(offline);
    expect(execute).not.toHaveBeenCalled();
  });

  describe('a pool whose session cannot be refreshed', () => {
    const offline = new WaldeNetworkError('offline', new TypeError('Failed to fetch'));

    function sourceWhere(answers: Record<string, Awaited<ReturnType<ResolveSessionTokens['execute']>>>): SessionCloudApiTokenSource {
      const read = async () => ok(makeManifest({ 'get-ticket': { mode: 'optional', pools: ['customers', 'staff'] } }));
      const execute = async ({ poolSelector }: { readonly poolSelector: string | undefined }) => answers[poolSelector ?? ''];
      return new SessionCloudApiTokenSource(
        { read } as unknown as IUserPoolManifestReader,
        { execute } as unknown as ResolveSessionTokens,
      );
    }

    it('gives way to a later pool with an active session', async () => {
      const source = sourceWhere({ customers: err(offline), staff: ok(some({ idToken: 'staff-id', accessToken: 'a' })) });

      const token = (await source.getToken('get-ticket')).unwrap();

      expect(token.isSome() && token.value).toBe('staff-id');
    });

    it('fails the call when no other pool has a session, with the first error', async () => {
      const throttled = new WaldeAuthFlowError('too-many-requests', 'Too many attempts.');

      expect((await sourceWhere({ customers: err(offline), staff: ok(none()) }).getToken('get-ticket')).unwrapErr()).toBe(offline);
      expect((await sourceWhere({ customers: ok(none()), staff: err(throttled) }).getToken('get-ticket')).unwrapErr()).toBe(throttled);
      expect((await sourceWhere({ customers: err(offline), staff: err(throttled) }).getToken('get-ticket')).unwrapErr()).toBe(offline);
    });

    it('does not count a pool the site does not publish', async () => {
      const unpublished = err(new WaldeConfigurationError('User pool "customers" is not published by this site.'));

      expect((await sourceWhere({ customers: unpublished, staff: ok(none()) }).getToken('get-ticket')).unwrap().isNone()).toBe(true);
    });
  });
});
