import { describe, expect, it } from 'vitest';
import { createRequire } from 'module';

import { WebCryptoSrpCrypto } from '@/sdk/infra/adapters/auth/web-crypto-srp-crypto';
import { CognitoSrpClient } from '../srp-client';
import { CognitoSrpGroup } from '../srp-group';
import { CognitoSrpServer } from '../srp-server';
import { SrpVerifierFactory } from '../srp-verifier-factory';

const requireFromHere = createRequire(import.meta.url);
// Reference implementation from amazon-cognito-identity-js 6.3
const AuthenticationHelperModule = requireFromHere('amazon-cognito-identity-js/lib/AuthenticationHelper');
const AuthenticationHelper = AuthenticationHelperModule.default;
const BigIntegerModule = requireFromHere('amazon-cognito-identity-js/lib/BigInteger');
const BigInteger = BigIntegerModule.default;
const { Sha256 } = requireFromHere('@aws-crypto/sha256-js');

async function computeReferenceSignature(params: {
  readonly poolName: string;
  readonly username: string;
  readonly password: string;
  readonly smallAHex: string;
  readonly srpBHex: string;
  readonly saltHex: string;
  readonly secretBlockBase64: string;
  readonly timestamp: string;
}): Promise<{ readonly largeAHex: string; readonly hkdfHex: string; readonly signature: string }> {
  const helper = new AuthenticationHelper(params.poolName);
  const smallABI = new BigInteger(params.smallAHex, 16);
  helper.smallAValue = smallABI;
  helper.largeAValue = null;

  const largeABI = await new Promise<any>((resolve, reject) => {
    helper.getLargeAValue((error: unknown, value: unknown) => {
      if (error) {
        reject(error);
      } else {
        resolve(value);
      }
    });
  });

  const serverBBI = new BigInteger(params.srpBHex, 16);
  const saltBI = new BigInteger(params.saltHex, 16);

  const hkdf: Uint8Array = await new Promise((resolve, reject) => {
    helper.getPasswordAuthenticationKey(
      params.username,
      params.password,
      serverBBI,
      saltBI,
      (error: unknown, value: Uint8Array) => {
        if (error) {
          reject(error);
        } else {
          resolve(value);
        }
      },
    );
  });

  const concatBuffer = Buffer.concat([
    Buffer.from(params.poolName, 'utf8'),
    Buffer.from(params.username, 'utf8'),
    Buffer.from(params.secretBlockBase64, 'base64'),
    Buffer.from(params.timestamp, 'utf8'),
  ]);
  const hmac = new Sha256(hkdf);
  hmac.update(concatBuffer);
  const signature = Buffer.from(hmac.digestSync()).toString('base64');

  return {
    largeAHex: largeABI.toString(16),
    hkdfHex: Buffer.from(hkdf).toString('hex'),
    signature,
  };
}

describe('Cognito SRP domain (pinned against amazon-cognito-identity-js 6.3)', () => {
  const crypto = new WebCryptoSrpCrypto();
  const client = new CognitoSrpClient(crypto);
  const server = new CognitoSrpServer(crypto);
  const verifierFactory = new SrpVerifierFactory(crypto);

  const VECTORS = [
    {
      label: 'high-MSB salt and local pool ID',
      userPoolId: 'local_Users',
      poolName: 'Users',
      username: 'ada@example.com',
      password: 'StrongPassword1!',
      smallAHex: 'a1'.repeat(128),
      smallBHex: '9c'.repeat(128),
      saltHex: 'f1e2d3c4b5a69788796a5b4c3d2e1f00',
      secretBlockBase64: Buffer.from('0123456789abcdef0123456789abcdef', 'utf8').toString('base64'),
      timestamp: 'Mon Dec 1 09:05:01 UTC 2026',
    },
    {
      label: 'low-MSB salt, AWS pool ID, and Unicode password',
      userPoolId: 'eu-central-1_AbCdEf123',
      poolName: 'AbCdEf123',
      username: 'grace.hopper@example.com',
      password: 'Pässwörd-🚀-2026!',
      smallAHex: '07'.repeat(128),
      smallBHex: '13'.repeat(128),
      saltHex: '0123456789abcdef0123456789abcdef',
      secretBlockBase64: Buffer.from('fedcba9876543210fedcba9876543210', 'utf8').toString('base64'),
      timestamp: 'Sun Jan 4 00:00:05 UTC 2026',
    },
    {
      label: 'small B forcing negative (B - k*g^x) before modular reduction',
      userPoolId: 'us-east-1_PoolTest99',
      poolName: 'PoolTest99',
      username: 'linus@example.com',
      password: 'AnotherPassword9!',
      smallAHex: 'ff'.repeat(64) + '01'.repeat(64),
      smallBHex: '00'.repeat(127) + '05',
      saltHex: '80000000000000000000000000000001',
      secretBlockBase64: Buffer.from('secret-block-vector-three-123456', 'utf8').toString('base64'),
      timestamp: 'Wed Jul 9 23:59:59 UTC 2026',
    },
  ] as const;

  for (const vector of VECTORS) {
    it(`matches amazon-cognito-identity-js AuthenticationHelper byte-for-byte and verifies on CognitoSrpServer (${vector.label})`, async () => {
      const { salt, verifier } = await verifierFactory.createWithSalt({
        userPoolId: vector.userPoolId,
        userIdForSrp: vector.username,
        password: vector.password,
        saltHex: vector.saltHex,
      });

      const challenge = await server.createChallengeWithSecret({
        verifierHex: verifier,
        smallB: BigInt(`0x${vector.smallBHex}`),
      });

      const ephemeral = client.startSessionWithSecret(BigInt(`0x${vector.smallAHex}`));

      const ourClaim = await client.computePasswordClaim({
        userPoolId: vector.userPoolId,
        userIdForSrp: vector.username,
        password: vector.password,
        ephemeral,
        srpBHex: challenge.srpBHex,
        saltHex: salt,
        secretBlockBase64: vector.secretBlockBase64,
        timestamp: vector.timestamp,
      });

      const reference = await computeReferenceSignature({
        poolName: vector.poolName,
        username: vector.username,
        password: vector.password,
        smallAHex: vector.smallAHex,
        srpBHex: challenge.srpBHex,
        saltHex: salt,
        secretBlockBase64: vector.secretBlockBase64,
        timestamp: vector.timestamp,
      });

      expect(ephemeral.srpAHex).toBe(reference.largeAHex);
      expect(ourClaim.signature).toBe(reference.signature);

      const serverAccepted = await server.verifyPasswordClaim({
        userPoolId: vector.userPoolId,
        userIdForSrp: vector.username,
        verifierHex: verifier,
        srpAHex: ephemeral.srpAHex,
        smallB: challenge.smallB,
        largeB: challenge.largeB,
        secretBlockBase64: vector.secretBlockBase64,
        timestamp: vector.timestamp,
        providedSignature: ourClaim.signature,
      });
      expect(serverAccepted).toBe(true);

      const wrongPasswordClaim = await client.computePasswordClaim({
        userPoolId: vector.userPoolId,
        userIdForSrp: vector.username,
        password: `${vector.password}-wrong`,
        ephemeral,
        srpBHex: challenge.srpBHex,
        saltHex: salt,
        secretBlockBase64: vector.secretBlockBase64,
        timestamp: vector.timestamp,
      });
      expect(wrongPasswordClaim.signature).not.toBe(ourClaim.signature);

      const serverRejected = await server.verifyPasswordClaim({
        userPoolId: vector.userPoolId,
        userIdForSrp: vector.username,
        verifierHex: verifier,
        srpAHex: ephemeral.srpAHex,
        smallB: challenge.smallB,
        largeB: challenge.largeB,
        secretBlockBase64: vector.secretBlockBase64,
        timestamp: vector.timestamp,
        providedSignature: wrongPasswordClaim.signature,
      });
      expect(serverRejected).toBe(false);
    });
  }

  it('refuses B mod N === 0 on the client', async () => {
    const ephemeral = client.startSession();
    await expect(
      client.computePasswordClaim({
        userPoolId: 'local_Users',
        userIdForSrp: 'ada@example.com',
        password: 'StrongPassword1!',
        ephemeral,
        srpBHex: CognitoSrpGroup.N.toString(16),
        saltHex: '0123456789abcdef',
        secretBlockBase64: Buffer.from('abc').toString('base64'),
        timestamp: 'Mon Dec 1 09:05:01 UTC 2026',
      }),
    ).rejects.toThrow(/B mod N/);
  });

  it('formats and parses Cognito timestamps including single-digit days without zero padding', () => {
    // 2026-12-01T09:05:01Z is a Tuesday
    const dec1 = new Date(Date.UTC(2026, 11, 1, 9, 5, 1));
    const formatted = CognitoSrpGroup.formatTimestamp(dec1);
    expect(formatted).toBe('Tue Dec 1 09:05:01 UTC 2026');

    const parsed = CognitoSrpGroup.parseTimestamp(formatted);
    expect(parsed).not.toBeNull();
    expect(parsed!.getTime()).toBe(dec1.getTime());

    // Double-digit day
    const dec15 = new Date(Date.UTC(2026, 11, 15, 14, 30, 0));
    expect(CognitoSrpGroup.formatTimestamp(dec15)).toBe('Tue Dec 15 14:30:00 UTC 2026');
    expect(CognitoSrpGroup.parseTimestamp('Tue Dec 15 14:30:00 UTC 2026')!.getTime()).toBe(dec15.getTime());

    // Rejects zero-padded single-digit day and wrong weekday
    expect(CognitoSrpGroup.parseTimestamp('Tue Dec 01 09:05:01 UTC 2026')).toBeNull();
    expect(CognitoSrpGroup.parseTimestamp('Mon Dec 1 09:05:01 UTC 2026')).toBeNull();
    expect(CognitoSrpGroup.parseTimestamp('not a date')).toBeNull();
  });
});
