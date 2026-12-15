import { createHash } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, describe, expect, it } from 'vitest';

import { LocalSigningKeys } from '../local-signing-keys';
import { LocalTotp } from '../local-totp';
import { LocalUserPoolIdentity } from '../local-user-pool-identity';

const TEMP_DIRS: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-local-auth-unit-'));
  TEMP_DIRS.push(dir);
  return dir;
}

afterEach(() => {
  while (TEMP_DIRS.length > 0) {
    const dir = TEMP_DIRS.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('LocalSigningKeys, LocalUserPoolIdentity, and LocalTotp', () => {
  it('generates two RS256 RSA-2048 key pairs with RFC 7638 thumbprint kids, persists across reloads, and resets when folder is deleted', async () => {
    const root = makeTempDir();
    const keys = new LocalSigningKeys({ localUserPoolRoot: root });

    const jwks1 = await keys.jwks('users');
    expect(jwks1.keys).toHaveLength(2);
    expect(jwks1.keys[0].kid).not.toBe(jwks1.keys[1].kid);

    for (const jwk of jwks1.keys) {
      expect(jwk.kty).toBe('RSA');
      expect(jwk.alg).toBe('RS256');
      expect(jwk.use).toBe('sig');
      const expectedThumbprint = createHash('sha256')
        .update(JSON.stringify({ e: jwk.e, kty: 'RSA', n: jwk.n }), 'utf8')
        .digest('base64url');
      expect(jwk.kid).toBe(expectedThumbprint);
    }

    // Second instance over same root reads the exact same keys from signing-keys.json.
    const reloaded = new LocalSigningKeys({ localUserPoolRoot: root });
    const jwks2 = await reloaded.jwks('users');
    expect(jwks2).toEqual(jwks1);

    // Deleting the pool folder resets the keys.
    fs.rmSync(path.join(root, 'users'), { recursive: true, force: true });
    const jwks3 = await reloaded.jwks('users');
    expect(jwks3.keys[0].kid).not.toBe(jwks1.keys[0].kid);
  });

  it('derives LocalUserPoolIdentity fields from pool name, metadata, and port', () => {
    const identity = new LocalUserPoolIdentity({
      poolName: 'staff-members',
      userPoolId: 'local_StaffMembers',
      clientId: 'abc123def456ghi789jkl01234',
      port: 3001,
    });
    expect(identity.region).toBe('local');
    expect(identity.userPoolId).toBe('local_StaffMembers');
    expect(identity.clientId).toBe('abc123def456ghi789jkl01234');
    expect(identity.endpoint).toBe('/_walde/auth/staff-members');
    expect(identity.issuer).toBe('http://localhost:3001/_walde/auth/staff-members');
  });

  it('verifies RFC 6238 TOTP codes across +/- 1 time step and rejects +/- 2 steps', () => {
    const totp = new LocalTotp();
    const secret = totp.generateSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);

    const baseTime = 1_700_000_010_000;
    const codeAtBase = totp.generateCode({ secret, timestampMs: baseTime });
    expect(codeAtBase).toMatch(/^\d{6}$/);

    expect(totp.verifyCode({ secret, code: codeAtBase, timestampMs: baseTime })).toBe(true);
    expect(totp.verifyCode({ secret, code: codeAtBase, timestampMs: baseTime + 30_000 })).toBe(true);
    expect(totp.verifyCode({ secret, code: codeAtBase, timestampMs: baseTime - 30_000 })).toBe(true);
    expect(totp.verifyCode({ secret, code: codeAtBase, timestampMs: baseTime + 60_000 })).toBe(false);
    expect(totp.verifyCode({ secret, code: codeAtBase, timestampMs: baseTime - 60_000 })).toBe(false);
    expect(totp.verifyCode({ secret, code: 'abcdef', timestampMs: baseTime })).toBe(false);
  });
});
