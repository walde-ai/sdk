import { afterEach, describe, expect, it, vi } from 'vitest';

import { ok } from '@/std';
import { WaldeConfigurationError, WaldeNetworkError } from '@/sdk/domain/errors';
import type { SiteOriginSource } from '@/sdk/domain/ports/out/site-origin-source';
import { NOT_A_MANIFEST_REASON } from '@/sdk/domain/ports/out/user-pool-manifest-reader';
import { FrontendHttpClient } from '../../frontend-http-client';
import type { HttpRequestHandler } from '../../http-request-handler';
import { UserPoolManifestDtoMapper } from '../../../mappers/dto/user-pool-manifest-dto-mapper';
import {
  FrontendUserPoolManifestReader,
  NO_USER_POOLS_MESSAGE,
} from '../frontend-user-pool-manifest-reader';

const VALID_MANIFEST_DOC = {
  apiVersion: '2026-12-12',
  pools: [
    {
      name: 'users',
      default: true,
      region: 'local',
      userPoolId: 'local_Users',
      clientId: 'clientid1234567890abcdefgh',
      endpoint: '/_walde/auth/users',
      selfSignUp: true,
      mfa: 'off',
      passwordPolicy: {
        minimumLength: 8,
        requireUppercase: true,
        requireLowercase: true,
        requireNumbers: true,
        requireSymbols: false,
      },
      attributes: [
        { name: 'companyName', claim: 'custom:companyName', type: 'string', required: false },
      ],
    },
    {
      name: 'staff',
      default: false,
      region: 'eu-central-1',
      userPoolId: 'eu-central-1_StaffPool',
      clientId: 'staffclient1234567890abcde',
      endpoint: 'https://cognito-idp.eu-central-1.amazonaws.com/',
      attributes: [],
    },
  ],
  apis: {
    getTicket: { auth: 'anyOf', pools: ['users', 'staff'] },
  },
};

function makeOriginSource(origin: string): SiteOriginSource {
  return {
    async origin() {
      return ok(origin);
    },
  };
}

describe('UserPoolManifestDtoMapper & FrontendUserPoolManifestReader', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('asks the site whether the copy of the browser is current, so a reload after a push reads the new paths (#2045)', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(VALID_MANIFEST_DOC), { headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    const reader = new FrontendUserPoolManifestReader(
      makeOriginSource('https://site.example.com'),
      new FrontendHttpClient('https://site.example.com'),
      new UserPoolManifestDtoMapper(),
    );

    expect((await reader.read()).isOk()).toBe(true);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]).toEqual(['https://site.example.com/_walde/manifests/user-pools.json', expect.objectContaining({ method: 'GET', cache: 'no-cache' })]);
  });

  it('maps apiVersion 2026-12-12, resolves relative endpoints, keeps absolute endpoints, and preserves apis', () => {
    const mapper = new UserPoolManifestDtoMapper();
    const manifest = mapper.toDomain({
      document: VALID_MANIFEST_DOC,
      siteOrigin: 'http://localhost:3001',
    });

    expect(manifest.pools).toHaveLength(2);
    expect(manifest.pools[0]).toEqual({
      name: 'users',
      default: true,
      region: 'local',
      userPoolId: 'local_Users',
      clientId: 'clientid1234567890abcdefgh',
      endpoint: 'http://localhost:3001/_walde/auth/users',
      attributes: [
        { name: 'companyName', claim: 'custom:companyName', type: 'string', required: false },
      ],
      federation: [],
    });
    expect(manifest.pools[1].endpoint).toBe('https://cognito-idp.eu-central-1.amazonaws.com/');
    expect(manifest.apis).toEqual({
      getTicket: { auth: 'anyOf', pools: ['users', 'staff'] },
    });
  });

  it('refuses unknown apiVersion with WaldeConfigurationError naming the version', () => {
    const mapper = new UserPoolManifestDtoMapper();
    expect(() =>
      mapper.toDomain({
        document: { ...VALID_MANIFEST_DOC, apiVersion: '2025-01-01' },
        siteOrigin: 'https://example.com',
      }),
    ).toThrow(WaldeConfigurationError);
    expect(() =>
      mapper.toDomain({
        document: { ...VALID_MANIFEST_DOC, apiVersion: '2025-01-01' },
        siteOrigin: 'https://example.com',
      }),
    ).toThrow(/2025-01-01/);
  });

  it('memoizes successful reads and retries after failed reads', async () => {
    let calls = 0;
    const httpClient: HttpRequestHandler = {
      async get<T>(): Promise<T> {
        calls += 1;
        if (calls === 1) {
          throw new WaldeNetworkError('temporary failure', new Error('503'), { statusCode: 503 });
        }
        return VALID_MANIFEST_DOC as T;
      },
      async post(): Promise<never> { throw new Error('unused'); },
      async put(): Promise<never> { throw new Error('unused'); },
      async delete(): Promise<never> { throw new Error('unused'); },
    };

    const reader = new FrontendUserPoolManifestReader(
      makeOriginSource('http://localhost:3001'),
      httpClient,
      new UserPoolManifestDtoMapper(),
    );

    const first = await reader.resolvePool(undefined);
    expect(first.isErr()).toBe(true);
    expect(calls).toBe(1);

    const second = await reader.resolvePool(undefined);
    expect(second.isOk()).toBe(true);
    expect(second.unwrap().name).toBe('users');
    expect(calls).toBe(2);

    const third = await reader.resolvePool('staff');
    expect(third.isOk()).toBe(true);
    expect(third.unwrap().name).toBe('staff');
    expect(calls).toBe(2);
  });

  it.each([
    ['a page', '<!DOCTYPE html>'],
    ['an empty body', null],
  ])('says that %s in place of the manifest is none', async (_, answer) => {
    const reader = new FrontendUserPoolManifestReader(
      makeOriginSource('https://site.example.com'),
      { get: async () => answer } as unknown as HttpRequestHandler,
      new UserPoolManifestDtoMapper(),
    );

    const error = (await reader.read()).unwrapErr();

    expect(error).toBeInstanceOf(WaldeNetworkError);
    expect(error.message).toBe('Failed to read user-pools manifest from "https://site.example.com": response was not valid JSON.');
    expect(error.details).toEqual({ origin: 'https://site.example.com', reason: NOT_A_MANIFEST_REASON });
  });

  it('maps 404 to WaldeConfigurationError with the exact no-pools message, and names unknown pools', async () => {
    const missingHttp: HttpRequestHandler = {
      async get(): Promise<never> {
        throw new WaldeNetworkError('HTTP 404', new Error('404'), { statusCode: 404 });
      },
      async post(): Promise<never> { throw new Error('unused'); },
      async put(): Promise<never> { throw new Error('unused'); },
      async delete(): Promise<never> { throw new Error('unused'); },
    };

    const missingReader = new FrontendUserPoolManifestReader(
      makeOriginSource('https://site.example.com'),
      missingHttp,
      new UserPoolManifestDtoMapper(),
    );
    const missing = await missingReader.resolvePool(undefined);
    expect(missing.isErr()).toBe(true);
    expect(missing.unwrapErr()).toBeInstanceOf(WaldeConfigurationError);
    expect(missing.unwrapErr().message).toBe(NO_USER_POOLS_MESSAGE);

    const validHttp: HttpRequestHandler = {
      async get<T>(): Promise<T> {
        return VALID_MANIFEST_DOC as T;
      },
      async post(): Promise<never> { throw new Error('unused'); },
      async put(): Promise<never> { throw new Error('unused'); },
      async delete(): Promise<never> { throw new Error('unused'); },
    };
    const validReader = new FrontendUserPoolManifestReader(
      makeOriginSource('https://site.example.com'),
      validHttp,
      new UserPoolManifestDtoMapper(),
    );
    const unknown = await validReader.resolvePool('ghost');
    expect(unknown.isErr()).toBe(true);
    expect(unknown.unwrapErr()).toBeInstanceOf(WaldeConfigurationError);
    expect(unknown.unwrapErr().message).toContain('ghost');
    expect(unknown.unwrapErr().message).toContain('users, staff');
  });
});
