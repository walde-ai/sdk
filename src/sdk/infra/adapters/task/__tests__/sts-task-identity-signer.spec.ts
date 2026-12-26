import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadTaskIdentityModules, StsTaskIdentitySigner, type TaskIdentityModules } from '../sts-task-identity-signer';

const AUDIENCE = 'https://api.walde.example';
const SIGNED_AT = new Date('2026-12-24T10:00:00.000Z');

/** The real modules, with the credentials where Lambda puts them. */
describe('StsTaskIdentitySigner', () => {
  beforeEach(() => {
    vi.stubEnv('AWS_REGION', 'eu-central-1');
    vi.stubEnv('AWS_ACCESS_KEY_ID', 'ASIAEXAMPLE');
    vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'the-secret-key');
    vi.stubEnv('AWS_SESSION_TOKEN', 'the-session-token');
    vi.stubEnv('AWS_PROFILE', undefined);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const signer = (): StsTaskIdentitySigner => new StsTaskIdentitySigner({ loadModules: loadTaskIdentityModules });

  it('signs exactly the headers the platform takes, for the region of the task', async () => {
    const identity = await signer().sign({ audience: AUDIENCE, signedAt: SIGNED_AT });
    expect(identity).toEqual({
      authorization: expect.stringMatching(
        /^AWS4-HMAC-SHA256 Credential=ASIAEXAMPLE\/20261224\/eu-central-1\/sts\/aws4_request, SignedHeaders=content-type;host;x-amz-date;x-amz-security-token;x-walde-audience, Signature=[0-9a-f]{64}$/,
      ),
      date: '20261224T100000Z',
      securityToken: 'the-session-token',
    });
    expect(JSON.stringify(identity)).not.toContain('the-secret-key');
  });

  it('signs for one Walde environment: another audience is another signature', async () => {
    const one = signer();
    const signatures = await Promise.all([AUDIENCE, `${AUDIENCE}/`].map(async (audience) => (await one.sign({ audience, signedAt: SIGNED_AT })).authorization));
    expect(new Set(signatures).size).toBe(2);
  });

  it('asks one client for the credentials at each signature, because the keys of a role change', async () => {
    const real = await loadTaskIdentityModules();
    const keys = ['ASIAONE', 'ASIATWO'];
    const clients: unknown[] = [];
    class STSClient {
      readonly config = {
        region: async (): Promise<string> => 'eu-west-1',
        credentials: async () => ({ accessKeyId: keys.shift()!, secretAccessKey: 'the-secret-key', sessionToken: 'the-session-token' }),
      };

      constructor() {
        clients.push(this);
      }
    }
    const one = new StsTaskIdentitySigner({ loadModules: async (): Promise<TaskIdentityModules> => ({ ...real, STSClient }) });

    expect((await one.sign({ audience: AUDIENCE, signedAt: SIGNED_AT })).authorization).toContain('Credential=ASIAONE/20261224/eu-west-1/');
    expect((await one.sign({ audience: AUDIENCE, signedAt: SIGNED_AT })).authorization).toContain('Credential=ASIATWO/');
    expect(clients).toHaveLength(1);
  });
});
