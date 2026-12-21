import { describe, expect, it, vi } from 'vitest';

import { err, none, ok, some } from '@/std';
import type { UserPoolManifest } from '@/sdk/domain/entities/auth/user-pool-config';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { ResolveSessionTokens } from '@/sdk/domain/interactors/auth/resolve-session-tokens';
import type { IUserPoolManifestReader } from '@/sdk/domain/ports/out/user-pool-manifest-reader';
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
  it('returns none when manifest read fails, site has no pools, API has no entry, or API is public', async () => {
    const resolveTokens = { execute: vi.fn() } as unknown as ResolveSessionTokens;

    const failingReader: IUserPoolManifestReader = {
      read: async () => err(new WaldeConfigurationError('no manifest')),
      resolvePool: vi.fn(),
      peekManifest: () => null,
    };
    const fromMissing = new SessionCloudApiTokenSource(failingReader, resolveTokens);
    expect((await fromMissing.getToken('get-cart')).isNone()).toBe(true);

    const noPoolsReader: IUserPoolManifestReader = {
      read: async () => ok(makeManifest({ 'get-cart': { mode: 'required', pools: ['customers'] } }, 0)),
      resolvePool: vi.fn(),
      peekManifest: () => null,
    };
    expect((await new SessionCloudApiTokenSource(noPoolsReader, resolveTokens).getToken('get-cart')).isNone()).toBe(true);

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
    expect((await source.getToken('unknown-api')).isNone()).toBe(true);
    expect((await source.getToken('contact-form')).isNone()).toBe(true);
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

    const ticketToken = await source.getToken('get-ticket');
    expect(ticketToken.isSome() && ticketToken.value).toBe('refreshed-staff-id-token');
    expect(execute).toHaveBeenNthCalledWith(1, { poolSelector: 'customers' });
    expect(execute).toHaveBeenNthCalledWith(2, { poolSelector: 'staff' });

    const catalogToken = await source.getToken('get-catalog');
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

    expect((await source.getToken('get-cart')).isNone()).toBe(true);
    expect(read).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();

    signedIn = true;
    const token = await source.getToken('get-cart');
    expect(token.isSome() && token.value).toBe('customer-id-token');
  });
});
