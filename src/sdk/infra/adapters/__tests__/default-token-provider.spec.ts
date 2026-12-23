import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { Credentials } from '@/sdk/domain/entities';
import {
  WaldeAuthenticationError,
  WaldeConfigurationError,
  WaldeError,
  WaldeNetworkError,
  WaldeUnexpectedError,
} from '@/sdk/domain/errors';
import { CredentialsProvider } from '@/sdk/domain/ports/out/credentials-provider';
import { TokenRefreshProvider } from '@/sdk/domain/ports/out/token-refresh-provider';

import { DefaultTokenProvider } from '../default-token-provider';

type TokenMethod = 'getIdToken' | 'getAccessToken';

const METHODS: ReadonlyArray<TokenMethod> = ['getIdToken', 'getAccessToken'];

function idTokenExpiringIn(seconds: number): string {
  const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + seconds })).toString('base64url');
  return `header.${payload}.signature`;
}

function systemError(fields: { message: string; code: string; path?: string }): Error {
  const { message, ...facts } = fields;
  return Object.assign(new Error(message), facts);
}

function holding(credentials: Credentials): CredentialsProvider {
  return { retrieve: async () => credentials, save: async () => undefined };
}

function failingToRetrieve(error: unknown): CredentialsProvider {
  return { retrieve: async () => { throw error; }, save: async () => undefined };
}

function failingToRefresh(error: unknown): TokenRefreshProvider {
  return { refreshTokens: async () => { throw error; } };
}

/** The provider the walde skill gives to customers: a plain read and parse, whose errors reach the SDK raw. */
function readingFile(file: string): CredentialsProvider {
  return {
    retrieve: async () => {
      const { accessToken, refreshToken, idToken } = JSON.parse(readFileSync(file, 'utf-8'));
      return new Credentials(accessToken, refreshToken, idToken);
    },
    save: async (credentials) => writeFileSync(file, JSON.stringify(credentials)),
  };
}

describe.each(METHODS)('DefaultTokenProvider.%s', (method) => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'default-token-provider-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  async function failure(provider: DefaultTokenProvider): Promise<WaldeError> {
    let token: string;
    try {
      token = await provider[method]();
    } catch (error) {
      return error as WaldeError;
    }
    throw new Error(`expected a failure, got the token ${token}`);
  }

  const expired = (): Credentials => new Credentials('access', 'refresh', idTokenExpiringIn(-3600));

  it('answers the stored token while it is valid', async () => {
    const stored = new Credentials('access', 'refresh', idTokenExpiringIn(3600));

    const token = await new DefaultTokenProvider(holding(stored))[method]();

    expect(token).toBe(method === 'getIdToken' ? stored.idToken : 'access');
  });

  it('answers the refreshed token when the stored one expired', async () => {
    const refreshed = new Credentials('new-access', 'refresh', idTokenExpiringIn(3600));

    const token = await new DefaultTokenProvider(holding(expired()), { refreshTokens: async () => refreshed })[method]();

    expect(token).toBe(method === 'getIdToken' ? refreshed.idToken : 'new-access');
  });

  describe('a credentials provider that fails', () => {
    it('reports a file that does not exist as not found and names it', async () => {
      const file = join(dir, 'credentials.beta.json');

      const error = await failure(new DefaultTokenProvider(readingFile(file)));

      expect(error).toBeInstanceOf(WaldeAuthenticationError);
      expect(error.message).toBe(`Credentials file not found: ${file}`);
      expect(error.details).toEqual({
        reason: 'missing',
        path: file,
        code: 'ENOENT',
        cause: `ENOENT: no such file or directory, open '${file}'`,
      });
    });

    it('reports an ENOENT that carries no path as not found', async () => {
      const error = await failure(new DefaultTokenProvider(
        failingToRetrieve(systemError({ message: 'ENOENT: no such file or directory', code: 'ENOENT' })),
      ));

      expect(error).toBeInstanceOf(WaldeAuthenticationError);
      expect(error.message).toBe('Credentials file not found');
    });

    it.each([
      ['EACCES', 'permission denied'],
      ['EPERM', 'operation not permitted'],
    ])('reports %s as a permission problem on the file', async (code, description) => {
      const file = '/home/user/.walde/credentials.json';
      const message = `${code}: ${description}, open '${file}'`;

      const error = await failure(new DefaultTokenProvider(
        failingToRetrieve(systemError({ message, code, path: file })),
      ));

      expect(error).toBeInstanceOf(WaldeAuthenticationError);
      expect(error.message).toBe(`Permission denied on the credentials file ${file}: ${message}`);
      expect(error.details).toEqual({ reason: 'permission-denied', path: file, code, cause: message });
    });

    it('reports any other file error with the path and the code', async () => {
      writeFileSync(join(dir, 'not-a-folder'), '');
      const file = join(dir, 'not-a-folder', 'credentials.json');

      const error = await failure(new DefaultTokenProvider(readingFile(file)));

      expect(error).toBeInstanceOf(WaldeAuthenticationError);
      expect(error.message).toBe(`Credentials file ${file} cannot be accessed: ENOTDIR: not a directory, open '${file}'`);
      expect(error.details).toMatchObject({ reason: 'inaccessible', path: file, code: 'ENOTDIR' });
    });

    it('reports a malformed file as invalid JSON with the parser\'s message', async () => {
      const file = join(dir, 'credentials.json');
      writeFileSync(file, '{"accessToken": "acc');

      const error = await failure(new DefaultTokenProvider(readingFile(file)));

      expect(error).toBeInstanceOf(WaldeAuthenticationError);
      expect(error.message).toMatch(/^Stored credentials are not valid JSON: Unterminated string in JSON/);
      expect(error.details).toMatchObject({ reason: 'invalid-json' });
    });

    it('names the cause of an error that is about no file', async () => {
      const error = await failure(new DefaultTokenProvider(
        failingToRetrieve(new Error('No credentials available. User is not authenticated.')),
      ));

      expect(error).toBeInstanceOf(WaldeAuthenticationError);
      expect(error.message).toBe('Credentials could not be loaded: No credentials available. User is not authenticated.');
      expect(error.details).toEqual({
        reason: 'load-failed',
        cause: 'No credentials available. User is not authenticated.',
      });
    });

    it('does not blame a file for a network error of the provider', async () => {
      const error = await failure(new DefaultTokenProvider(
        failingToRetrieve(systemError({ message: 'connect ECONNREFUSED 127.0.0.1:443', code: 'ECONNREFUSED' })),
      ));

      expect(error.message).toBe('Credentials could not be loaded: connect ECONNREFUSED 127.0.0.1:443');
      expect(error.details).toMatchObject({ reason: 'load-failed', code: 'ECONNREFUSED' });
    });

    it('names a thrown value that is not an error', async () => {
      const error = await failure(new DefaultTokenProvider(failingToRetrieve('the keychain is locked')));

      expect(error).toBeInstanceOf(WaldeAuthenticationError);
      expect(error.message).toBe('Credentials could not be loaded: the keychain is locked');
    });

    it.each([
      new WaldeAuthenticationError('No em credentials file', { emSession: 'missing' }),
      new WaldeConfigurationError('No stage configured'),
    ])('forwards a $constructor.name unchanged', async (thrown) => {
      expect(await failure(new DefaultTokenProvider(failingToRetrieve(thrown)))).toBe(thrown);
    });
  });

  describe('a refresh that fails', () => {
    it('asks to log in again when there is no refresh token', async () => {
      const stored = new Credentials('access', '', idTokenExpiringIn(-3600));

      const error = await failure(new DefaultTokenProvider(holding(stored), failingToRefresh(new Error('unused'))));

      expect(error).toBeInstanceOf(WaldeAuthenticationError);
      expect(error.message).toContain('Please log in again');
    });

    it('forwards an authentication error unchanged', async () => {
      const thrown = new WaldeAuthenticationError('Refresh token has expired');

      expect(await failure(new DefaultTokenProvider(holding(expired()), failingToRefresh(thrown)))).toBe(thrown);
    });

    it('keeps a network error one, with its cause', async () => {
      const cause = new Error('getaddrinfo ENOTFOUND cognito-idp.eu-central-1.amazonaws.com');
      const thrown = new WaldeNetworkError('Failed to refresh tokens: no answer', cause);

      const error = await failure(new DefaultTokenProvider(holding(expired()), failingToRefresh(thrown)));

      expect(error).toBeInstanceOf(WaldeNetworkError);
      expect(error.message).toBe('Token refresh failed: Failed to refresh tokens: no answer');
      expect((error as WaldeNetworkError).cause).toBe(cause);
    });

    it('reports a system error as a failed refresh', async () => {
      const thrown = new WaldeUnexpectedError('Failed to refresh tokens', new Error('socket hang up'));

      const error = await failure(new DefaultTokenProvider(holding(expired()), failingToRefresh(thrown)));

      expect(error).toBeInstanceOf(WaldeAuthenticationError);
      expect(error.message).toBe('Token refresh failed: Failed to refresh tokens');
    });

    it.each([
      ['a plain error', new Error('User pool client abc does not exist.')],
      ['a response that is not JSON', new SyntaxError('Unexpected token \'<\', "<html>" is not valid JSON')],
      ['a missing file that is not the credentials file', systemError({ message: 'ENOENT: no such file or directory, open \'/ca.pem\'', code: 'ENOENT', path: '/ca.pem' })],
    ])('reports %s, thrown by the refresh provider, as a failed refresh', async (_, thrown) => {
      const error = await failure(new DefaultTokenProvider(holding(expired()), failingToRefresh(thrown)));

      expect(error).toBeInstanceOf(WaldeAuthenticationError);
      expect(error.message).toBe(`Token refresh failed: ${thrown.message}`);
    });

    it('names the file when the refreshed credentials cannot be saved', async () => {
      const file = '/home/user/.walde/credentials.json';
      const message = `EROFS: read-only file system, open '${file}'`;
      const provider: CredentialsProvider = {
        retrieve: async () => expired(),
        save: async () => { throw systemError({ message, code: 'EROFS', path: file }); },
      };
      const refreshed = new Credentials('new-access', 'refresh', idTokenExpiringIn(3600));

      const error = await failure(new DefaultTokenProvider(provider, { refreshTokens: async () => refreshed }));

      expect(error.message).toBe(`Credentials file ${file} cannot be accessed: ${message}`);
    });
  });
});
