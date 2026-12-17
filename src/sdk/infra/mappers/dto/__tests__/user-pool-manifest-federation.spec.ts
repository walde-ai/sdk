import { describe, expect, it } from 'vitest';

import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { UserPoolManifestDtoMapper } from '../user-pool-manifest-dto-mapper';

function documentWith(federation: unknown): unknown {
  const pool: Record<string, unknown> = {
    name: 'members',
    default: true,
    userPoolId: 'local_Members',
    clientId: 'client-1',
    region: 'local',
    endpoint: '/_walde/auth/members',
    attributes: [],
  };
  if (federation !== undefined) {
    pool.federation = federation;
  }
  return { apiVersion: '2026-12-12', pools: [pool], apis: {} };
}

describe('UserPoolManifestDtoMapper federation', () => {
  const mapper = new UserPoolManifestDtoMapper();
  const siteOrigin = 'http://localhost:5173';

  it('reads a manifest without the member as a pool with no provider', () => {
    const manifest = mapper.toDomain({ document: documentWith(undefined), siteOrigin });
    expect(manifest.pools[0].federation).toEqual([]);
  });

  it('reads the Google entry and resolves relative URLs against the site origin', () => {
    const manifest = mapper.toDomain({
      document: documentWith([
        {
          provider: 'google',
          authorizeUrl: '/_walde/auth/members/oauth2/authorize',
          tokenUrl: 'https://w-site-1a2b3c4d.auth.eu-west-1.amazoncognito.com/oauth2/token',
          callbackPath: '/auth/callback',
        },
      ]),
      siteOrigin,
    });
    expect(manifest.pools[0].federation).toEqual([
      {
        provider: 'google',
        authorizeUrl: 'http://localhost:5173/_walde/auth/members/oauth2/authorize',
        tokenUrl: 'https://w-site-1a2b3c4d.auth.eu-west-1.amazoncognito.com/oauth2/token',
        callbackPath: '/auth/callback',
      },
    ]);
  });

  it('skips a provider it does not know', () => {
    const manifest = mapper.toDomain({
      document: documentWith([{ provider: 'apple', authorizeUrl: 'x', tokenUrl: 'y', callbackPath: '/z' }]),
      siteOrigin,
    });
    expect(manifest.pools[0].federation).toEqual([]);
  });

  it('refuses a malformed member', () => {
    for (const federation of [
      {},
      [null],
      [{ provider: 'google', authorizeUrl: '', tokenUrl: 'https://t', callbackPath: '/cb' }],
      [{ provider: 'google', authorizeUrl: 'https://a', tokenUrl: 'https://t', callbackPath: 'cb' }],
    ]) {
      expect(() => mapper.toDomain({ document: documentWith(federation), siteOrigin })).toThrow(
        WaldeConfigurationError,
      );
    }
  });
});
