import { WaldeUnexpectedError } from '@/sdk/domain/errors';
import type { ISrpCrypto } from '@/sdk/domain/ports/out/srp-crypto';
import { CognitoSrpGroup } from './srp-group';

const SERVER_EPHEMERAL_BYTE_LENGTH = 128;

export interface SrpServerChallenge {
  readonly smallB: bigint;
  readonly largeB: bigint;
  readonly srpBHex: string;
}

export interface VerifyPasswordClaimInput {
  readonly userPoolId: string;
  readonly userIdForSrp: string;
  readonly verifierHex: string;
  readonly srpAHex: string;
  readonly smallB: bigint;
  readonly largeB: bigint;
  readonly secretBlockBase64: string;
  readonly timestamp: string;
  readonly providedSignature: string;
}

/**
 * Server-side SRP mathematics shared with `LocalAuthServer`. Generates the
 * server ephemeral `B = (k*v + g^b) mod N` and verifies the client's HMAC-SHA256
 * password claim signature in constant time.
 */
export class CognitoSrpServer {
  constructor(private readonly crypto: ISrpCrypto) {}

  async createChallenge(params: { readonly verifierHex: string }): Promise<SrpServerChallenge> {
    const smallB = CognitoSrpGroup.bytesToBigInt(this.crypto.randomBytes(SERVER_EPHEMERAL_BYTE_LENGTH));
    return await this.createChallengeWithSecret({
      verifierHex: params.verifierHex,
      smallB,
    });
  }

  async createChallengeWithSecret(params: {
    readonly verifierHex: string;
    readonly smallB: bigint;
  }): Promise<SrpServerChallenge> {
    const verifier = CognitoSrpGroup.hexToBigInt(params.verifierHex);
    const multiplierK = await CognitoSrpGroup.computeK(this.crypto);
    const gPowB = CognitoSrpGroup.modPow(CognitoSrpGroup.G, params.smallB, CognitoSrpGroup.N);
    const largeB = CognitoSrpGroup.modPositive(multiplierK * verifier + gPowB, CognitoSrpGroup.N);
    if (largeB % CognitoSrpGroup.N === 0n) {
      throw new WaldeUnexpectedError('SRP server ephemeral B mod N must not be zero', new Error('Invalid SRP B'));
    }
    return {
      smallB: params.smallB,
      largeB,
      srpBHex: largeB.toString(16),
    };
  }

  async verifyPasswordClaim(params: VerifyPasswordClaimInput): Promise<boolean> {
    let largeA: bigint;
    try {
      largeA = CognitoSrpGroup.hexToBigInt(params.srpAHex);
    } catch {
      return false;
    }
    if (largeA % CognitoSrpGroup.N === 0n || params.largeB % CognitoSrpGroup.N === 0n) {
      return false;
    }

    const scramblingU = await CognitoSrpGroup.computeU({
      crypto: this.crypto,
      largeA,
      largeB: params.largeB,
    });
    if (scramblingU === 0n) {
      return false;
    }

    const verifier = CognitoSrpGroup.hexToBigInt(params.verifierHex);
    const vPowU = CognitoSrpGroup.modPow(verifier, scramblingU, CognitoSrpGroup.N);
    const base = (largeA * vPowU) % CognitoSrpGroup.N;
    const sharedSecretS = CognitoSrpGroup.modPow(base, params.smallB, CognitoSrpGroup.N);

    const key = await CognitoSrpGroup.computeHkdfKey({
      crypto: this.crypto,
      sharedSecret: sharedSecretS,
      scramblingParam: scramblingU,
    });

    const poolName = CognitoSrpGroup.extractPoolName(params.userPoolId);
    const expectedSignature = await CognitoSrpGroup.computePasswordClaimSignature({
      crypto: this.crypto,
      key,
      poolName,
      username: params.userIdForSrp,
      secretBlockBase64: params.secretBlockBase64,
      timestamp: params.timestamp,
    });

    return CognitoSrpGroup.constantTimeEqual(
      CognitoSrpGroup.utf8ToBytes(expectedSignature),
      CognitoSrpGroup.utf8ToBytes(params.providedSignature),
    );
  }
}
