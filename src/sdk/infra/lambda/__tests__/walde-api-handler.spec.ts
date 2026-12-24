import * as crypto from 'node:crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { WaldeApi } from '@/sdk/domain/entities/api';
import { WaldeAuth } from '@/sdk/domain/entities/auth-rule';
import type { WaldeRawRequest } from '@/sdk/domain/entities/raw-request';
import { WaldeInput } from '@/sdk/domain/entities/task-input';
import { WaldeStore } from '@/sdk/domain/entities/store';
import { StoreDefinitionReader } from '@/sdk/domain/entities/store-definition-reader';
import { WaldeUserAttribute } from '@/sdk/domain/entities/user-attribute';
import { WaldeUserGroup } from '@/sdk/domain/entities/user-group';
import { WaldeUserPool } from '@/sdk/domain/entities/user-pool';
import { WaldeConfigurationError, WaldeForbiddenError } from '@/sdk/domain/errors';
import type { JsonWebKeyMaterial } from '@/sdk/domain/ports/out/user-pool-key-source';
import { DynamoDBStoreEngineFactory } from '@/sdk/infra/adapters/store/dynamodb-store-engine-factory';
import { LocalFileStoreEngineFactory } from '@/sdk/infra/dev/local-file-store-engine-factory';
import {
  resetDefaultWaldeAuthSources,
  setDefaultWaldeAuthSources,
  setDefaultWaldeStoreEngineFactory,
} from '@/sdk/make-walde-cloud';
import { WaldeApiHandler } from '../walde-api-handler';

class SealedStore extends WaldeStore {}

class VaultStore extends WaldeStore {}

class UsersUserPool extends WaldeUserPool {
  static readonly default = true;
  static readonly groups = {
    admin: WaldeUserGroup.group(),
    editor: WaldeUserGroup.group(),
  };
  static readonly attributes = {
    companyName: WaldeUserAttribute.string(),
  };
}

const alwaysValid = {
  safeParse: (input: unknown): { success: true; data: unknown } => ({ success: true, data: input }),
};

class GrantingWriter extends WaldeApi<undefined, { saved: boolean; error?: string }> {
  readonly inputSchema = alwaysValid;
  readonly permissions = [SealedStore.grant().write()];

  async handler(): Promise<{ saved: boolean; error?: string }> {
    const saved = await this.cloud().store(SealedStore).put({ id: 'from-handler' }).resolve();
    return saved.isOk() ? { saved: true } : { saved: false, error: String(saved.error) };
  }
}

class UngrantedWriter extends WaldeApi<undefined, { saved: boolean; error?: string }> {
  readonly inputSchema = alwaysValid;

  async handler(): Promise<{ saved: boolean; error?: string }> {
    const store = (
      this.cloud() as unknown as {
        store(s: typeof SealedStore): {
          put(d: { id: string }): { resolve(): Promise<{ isOk(): boolean; error?: unknown }> };
        };
      }
    ).store(SealedStore);
    const saved = await store.put({ id: 'from-handler' }).resolve();
    return saved.isOk() ? { saved: true } : { saved: false, error: String(saved.error) };
  }
}

class ReadOnlyWriter extends WaldeApi<undefined, { saved: boolean; error?: string }> {
  readonly inputSchema = alwaysValid;
  readonly permissions = [SealedStore.grant().read()];

  async handler(): Promise<{ saved: boolean; error?: string }> {
    const store = this.cloud().store(SealedStore) as unknown as {
      put(d: { id: string }): { resolve(): Promise<{ isOk(): boolean; error?: unknown }> };
    };
    const saved = await store.put({ id: 'from-handler' }).resolve();
    return saved.isOk() ? { saved: true } : { saved: false, error: String(saved.error) };
  }
}

class WriteOnlyReader extends WaldeApi<undefined, { read: boolean; error?: string }> {
  readonly inputSchema = alwaysValid;
  readonly permissions = [VaultStore.grant().write()];

  async handler(): Promise<{ read: boolean; error?: string }> {
    const store = this.cloud().store(VaultStore) as unknown as {
      scan(): { resolve(): Promise<{ isOk(): boolean; error?: unknown }> };
    };
    const page = await store.scan().resolve();
    return page.isOk() ? { read: true } : { read: false, error: String(page.error) };
  }
}

class ThrowingUngrantedWriter extends WaldeApi<undefined, { saved: boolean }> {
  readonly inputSchema = alwaysValid;

  async handler(): Promise<{ saved: boolean }> {
    const store = (
      this.cloud() as unknown as {
        store(s: typeof SealedStore): {
          put(d: { id: string }): { resolve(): Promise<{ isErr(): boolean; unwrapErr(): unknown }> };
        };
      }
    ).store(SealedStore);
    const result = await store.put({ id: 'never' }).resolve();
    if (result.isErr()) {
      throw new Error(String(result.unwrapErr()));
    }
    return { saved: true };
  }
}

function signTestToken(params: {
  readonly privateKey: crypto.KeyObject;
  readonly kid: string;
  readonly payload: Record<string, unknown>;
}): string {
  const headerB64 = Buffer.from(JSON.stringify({ alg: 'RS256', kid: params.kid }), 'utf8').toString(
    'base64url',
  );
  const payloadB64 = Buffer.from(JSON.stringify(params.payload), 'utf8').toString('base64url');
  const signingInput = `${headerB64}.${payloadB64}`;
  const sig = crypto.sign('RSA-SHA256', Buffer.from(signingInput, 'utf8'), params.privateKey);
  return `${signingInput}.${sig.toString('base64url')}`;
}

describe('WaldeApiHandler', () => {
  let root: string;
  let logSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-api-handler-store-'));
    const reader = new StoreDefinitionReader();
    setDefaultWaldeStoreEngineFactory(
      new LocalFileStoreEngineFactory({
        root,
        definitions: [reader.fromClass(SealedStore), reader.fromClass(VaultStore)],
      }),
    );
  });

  afterEach(() => {
    resetDefaultWaldeAuthSources();
    setDefaultWaldeStoreEngineFactory(new DynamoDBStoreEngineFactory());
    fs.rmSync(root, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  function files(): string[] {
    const directory = path.join(root, 'sealed');
    return fs.existsSync(directory) ? fs.readdirSync(directory).sort() : [];
  }

  function parsedLogs(): Array<Record<string, unknown>> {
    return logSpy.mock.calls.map((args) => JSON.parse(String(args[0])) as Record<string, unknown>);
  }

  it('takes handler and options with userPools and attaches Cache-Control: no-store', async () => {
    expect(WaldeApiHandler.length).toBe(2);

    const declared = await new WaldeApiHandler(new GrantingWriter(), { userPools: [] }).handle({
      body: undefined,
    });
    expect(declared.statusCode).toBe(200);
    expect(declared.headers?.['Cache-Control']).toBe('no-store');
    expect(JSON.parse(declared.body).payload).toEqual({ saved: true });
    expect(files()).toEqual(['from-handler.json']);
  });

  it('invokes a duck-typed handler that never extended WaldeApi', async () => {
    class PlainHandler {
      readonly inputSchema = alwaysValid;

      async handler(): Promise<{ ok: boolean }> {
        return { ok: true };
      }
    }

    const result = await new WaldeApiHandler(
      new PlainHandler() as unknown as WaldeApi<undefined, { ok: boolean }>,
      { userPools: [] },
    ).handle({ body: undefined });

    expect(result.statusCode).toBe(200);
    expect(result.headers?.['Cache-Control']).toBe('no-store');
    expect(JSON.parse(result.body).payload).toEqual({ ok: true });
  });

  it('refuses an ungranted store operation before any engine is asked, naming the handler and grant to add', async () => {
    const undeclared = await new WaldeApiHandler(new UngrantedWriter(), { userPools: [] }).handle({
      body: undefined,
    });
    expect(undeclared.statusCode).toBe(200);
    const payload = JSON.parse(undeclared.body).payload as { saved: boolean; error?: string };
    expect(payload.saved).toBe(false);
    expect(payload.error).toContain(
      'The Cloud API handler UngrantedWriter does not grant write on the store "sealed". Add SealedStore.grant().write() to its readonly permissions.',
    );
    expect(files()).toEqual([]);
  });

  it('refuses a capability the handler did not grant on a store it holds another capability for', async () => {
    const writing = await new WaldeApiHandler(new ReadOnlyWriter(), { userPools: [] }).handle({
      body: undefined,
    });
    expect(writing.statusCode).toBe(200);
    const written = JSON.parse(writing.body).payload as { saved: boolean; error?: string };
    expect(written.saved).toBe(false);
    expect(written.error).toContain(
      'The Cloud API handler ReadOnlyWriter does not grant write on the store "sealed". Add SealedStore.grant().write() to its readonly permissions.',
    );

    const reading = await new WaldeApiHandler(new WriteOnlyReader(), { userPools: [] }).handle({
      body: undefined,
    });
    expect(reading.statusCode).toBe(200);
    const read = JSON.parse(reading.body).payload as { read: boolean; error?: string };
    expect(read.read).toBe(false);
    expect(read.error).toContain(
      'The Cloud API handler WriteOnlyReader does not grant read on the store "vault". Add VaultStore.grant().read() to its readonly permissions.',
    );

    expect(fs.existsSync(path.join(root, 'sealed'))).toBe(false);
    expect(fs.existsSync(path.join(root, 'vault'))).toBe(false);
  });

  it('answers a 500 envelope with Cache-Control: no-store when the handler throws', async () => {
    const result = await new WaldeApiHandler(new ThrowingUngrantedWriter(), {
      userPools: [],
    }).handle({ body: undefined });

    expect(result.statusCode).toBe(500);
    expect(result.headers?.['Cache-Control']).toBe('no-store');
    // A deployed handler's error stays in its log: the caller reads a generic answer.
    expect(JSON.parse(result.body).metadata.error).toMatch(/^Internal error \(error id invocation-[0-9a-f-]{36}\)$/);
    expect(String(parsedLogs().find((line) => line.message === 'Task failed')?.errorMessage)).toContain(
      'The Cloud API handler ThrowingUngrantedWriter does not grant write on the store "sealed". Add SealedStore.grant().write() to its readonly permissions.',
    );
    expect(files()).toEqual([]);
  });

  it('rejects invalid input with 400 and Cache-Control: no-store before the handler runs', async () => {
    const refusing = {
      safeParse: (): { success: false; error: { issues: [{ path: ['name']; message: 'required' }] } } => ({
        success: false,
        error: { issues: [{ path: ['name'], message: 'required' }] },
      }),
    };
    class Refused extends GrantingWriter {
      readonly inputSchema = refusing;
    }

    const result = await new WaldeApiHandler(new Refused(), { userPools: [] }).handle({
      body: '{"name":123}',
    });

    expect(result.statusCode).toBe(400);
    expect(result.headers?.['Cache-Control']).toBe('no-store');
    expect(files()).toEqual([]);
  });

  describe('authentication, authorization, and this.user()', () => {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const exported = publicKey.export({ format: 'jwk' }) as Record<string, unknown>;
    const jwk: JsonWebKeyMaterial = {
      kty: String(exported['kty']),
      kid: 'kid-1',
      use: 'sig',
      alg: 'RS256',
      n: String(exported['n']),
      e: String(exported['e']),
    };
    const issuer = 'https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_test123';
    const clientId = 'client-test-1';

    beforeEach(() => {
      setDefaultWaldeAuthSources({
        configSource: {
          getPool(poolName: string) {
            if (poolName !== 'users') {
              throw new Error(`Unknown pool ${poolName}`);
            }
            return {
              name: 'users',
              userPoolId: 'eu-central-1_test123',
              region: 'eu-central-1',
              issuer,
              clientId,
            };
          },
        },
        keySource: {
          async getKey({ issuer: requestedIssuer, kid }) {
            return requestedIssuer === issuer && kid === 'kid-1' ? jwk : null;
          },
        },
      });
    });

    function makeValidToken(overrides: Record<string, unknown> = {}): string {
      const now = Math.floor(Date.now() / 1000);
      return signTestToken({
        privateKey,
        kid: 'kid-1',
        payload: {
          sub: 'user-42',
          email: 'ada@acme.com',
          email_verified: true,
          'cognito:username': 'ada@acme.com',
          'cognito:groups': ['editor'],
          'custom:companyName': 'Acme',
          iss: issuer,
          aud: clientId,
          token_use: 'id',
          iat: now - 5,
          exp: now + 3600,
          ...overrides,
        },
      });
    }

    it('authenticates before body parsing/validation: unauthenticated invalid body returns 401 with WWW-Authenticate and Cache-Control', async () => {
      class ProtectedApi extends WaldeApi<{ count: number }, { userId: string }> {
        readonly inputSchema = {
          safeParse: () => ({
            success: false as const,
            error: { issues: [{ path: ['count'], message: 'must be number' }] },
          }),
        };

        async handler(): Promise<{ userId: string }> {
          return { userId: (this.user() as unknown as { id: string }).id };
        }
      }

      const result = await new WaldeApiHandler(new ProtectedApi(), {
        userPools: [UsersUserPool],
      }).handle({
        body: '{invalid-json',
      });

      expect(result.statusCode).toBe(401);
      expect(result.headers?.['WWW-Authenticate']).toBe('Bearer');
      expect(result.headers?.['Cache-Control']).toBe('no-store');
      expect(JSON.parse(result.body)).toEqual({
        payload: {},
        metadata: { error: 'Unauthorized: a valid session is required to call this API.' },
      });

      const logs = parsedLogs();
      expect(
        logs.some(
          (entry) =>
            entry['taskName'] === 'ProtectedApi' &&
            entry['authOutcome'] === 'unauthenticated:no-token',
        ),
      ).toBe(true);
    });

    it('returns 403 fixed envelope and logs callerId and authOutcome when rule rejects caller', async () => {
      class AdminOnlyApi extends WaldeApi<undefined, { ok: boolean }> {
        readonly inputSchema = alwaysValid;
        readonly auth = WaldeAuth.pool(UsersUserPool).groups('admin');

        async handler(): Promise<{ ok: boolean }> {
          return { ok: true };
        }
      }

      const token = makeValidToken({ 'cognito:groups': ['editor'] });
      const result = await new WaldeApiHandler(new AdminOnlyApi(), {
        userPools: [UsersUserPool],
      }).handle({
        body: undefined,
        headers: { authorization: `Bearer ${token}` },
      });

      expect(result.statusCode).toBe(403);
      expect(result.headers?.['Cache-Control']).toBe('no-store');
      expect(JSON.parse(result.body)).toEqual({
        payload: {},
        metadata: { error: 'Forbidden: the signed-in user is not allowed to call this API.' },
      });

      const logs = parsedLogs();
      expect(
        logs.some(
          (entry) =>
            entry['taskName'] === 'AdminOnlyApi' &&
            entry['callerId'] === 'user-42' &&
            typeof entry['authOutcome'] === 'string' &&
            String(entry['authOutcome']).startsWith('forbidden:'),
        ),
      ).toBe(true);
    });

    it('exposes verified caller through this.user() and logs callerId on success', async () => {
      class WhoAmI extends WaldeApi<undefined, { id: string; company: string }> {
        readonly inputSchema = alwaysValid;
        readonly auth = WaldeAuth.pool(UsersUserPool);

        async handler(): Promise<{ id: string; company: string }> {
          const caller = this.user();
          return { id: caller.id, company: caller.attributes.companyName };
        }
      }

      const result = await new WaldeApiHandler(new WhoAmI(), {
        userPools: [UsersUserPool],
      }).handle({
        body: undefined,
        headers: { authorization: `Bearer ${makeValidToken()}` },
      });

      expect(result.statusCode).toBe(200);
      expect(result.headers?.['Cache-Control']).toBe('no-store');
      expect(JSON.parse(result.body)).toEqual({
        payload: { id: 'user-42', company: 'Acme' },
        metadata: {},
      });
      const logs = parsedLogs();
      expect(
        logs.some(
          (entry) =>
            entry['taskName'] === 'WhoAmI' &&
            entry['callerId'] === 'user-42' &&
            entry['authOutcome'] === 'authenticated',
        ),
      ).toBe(true);
    });

    it('maps WaldeForbiddenError by class and by name to HTTP 403 with Forbidden: <message>', async () => {
      class OwnerCheckByClass extends WaldeApi<undefined, void> {
        readonly inputSchema = alwaysValid;
        readonly auth = WaldeAuth.pool(UsersUserPool);

        async handler(): Promise<void> {
          throw new WaldeForbiddenError('Only the owner of a ticket may read it.');
        }
      }

      class OwnerCheckByName extends WaldeApi<undefined, void> {
        readonly inputSchema = alwaysValid;
        readonly auth = WaldeAuth.pool(UsersUserPool);

        async handler(): Promise<void> {
          const duplicateCopyError = new Error('Cross-bundle forbidden error.');
          duplicateCopyError.name = 'WaldeForbiddenError';
          throw duplicateCopyError;
        }
      }

      const byClass = await new WaldeApiHandler(new OwnerCheckByClass(), {
        userPools: [UsersUserPool],
      }).handle({
        body: undefined,
        headers: { authorization: `Bearer ${makeValidToken()}` },
      });
      expect(byClass.statusCode).toBe(403);
      expect(byClass.headers?.['Cache-Control']).toBe('no-store');
      expect(JSON.parse(byClass.body)).toEqual({
        payload: {},
        metadata: { error: 'Forbidden: Only the owner of a ticket may read it.' },
      });

      const byName = await new WaldeApiHandler(new OwnerCheckByName(), {
        userPools: [UsersUserPool],
      }).handle({
        body: undefined,
        headers: { authorization: `Bearer ${makeValidToken()}` },
      });
      expect(byName.statusCode).toBe(403);
      expect(byName.headers?.['Cache-Control']).toBe('no-store');
      expect(JSON.parse(byName.body)).toEqual({
        payload: {},
        metadata: { error: 'Forbidden: Cross-bundle forbidden error.' },
      });
    });

    it('answers 500 with configuration error when this.user() is read inside a public handler, and throws outside a request', async () => {
      class LeakyPublicApi extends WaldeApi<undefined, void> {
        readonly inputSchema = alwaysValid;
        readonly auth = WaldeAuth.public();

        async handler(): Promise<void> {
          this.user();
        }
      }

      // Outside a running request:
      const instance = new LeakyPublicApi();
      expect(() => instance.user()).toThrow(WaldeConfigurationError);
      expect(() => instance.user()).toThrow(
        'this.user() is available only inside handler() while a Cloud API request runs.',
      );

      // Inside a running public request:
      const result = await new WaldeApiHandler(instance, { userPools: [UsersUserPool] }).handle({
        body: undefined,
      });
      expect(result.statusCode).toBe(500);
      expect(result.headers?.['Cache-Control']).toBe('no-store');
      expect(JSON.parse(result.body).metadata.error).toMatch(/^Internal error \(error id invocation-[0-9a-f-]{36}\)$/);
      expect(parsedLogs().find((line) => line.message === 'Task failed')?.errorMessage).toBe(
        'The Cloud API LeakyPublicApi is public, so it has no signed-in user. Remove the read of this.user() or declare a rule other than WaldeAuth.public().',
      );
    });
  });
});

/** The older wrapper reads the same declaration as `createTaskHandler` (#2078). */
describe('WaldeApiHandler of a raw API', () => {
  it('gives the handler the request as it arrived', async () => {
    class Hook extends WaldeApi<WaldeRawRequest, string> {
      readonly inputSchema = WaldeInput.rawRequest();

      async handler(request: WaldeRawRequest): Promise<string> {
        return `${request.query} ${request.text()}`;
      }
    }
    const answer = await new WaldeApiHandler(new Hook(), { userPools: [] }).handle({ rawPath: '/hook', rawQueryString: 'a=1', body: 'not json' });
    expect(answer.statusCode).toBe(200);
    expect(JSON.parse(answer.body).payload).toBe('a=1 not json');
  });
});
