import { WaldeUnexpectedError } from '@/sdk/domain/errors';
import type { ISrpCrypto } from '@/sdk/domain/ports/out/srp-crypto';
import { CognitoSrpGroup } from './srp-group';

const CLIENT_EPHEMERAL_BYTE_LENGTH = 128;

export interface SrpClientEphemeral {
  readonly smallA: bigint;
  readonly largeA: bigint;
  readonly srpAHex: string;
}

export interface ComputePasswordClaimInput {
  readonly userPoolId: string;
  readonly userIdForSrp: string;
  readonly password: string;
  readonly ephemeral: SrpClientEphemeral;
  readonly srpBHex: string;
  readonly saltHex: string;
  readonly secretBlockBase64: string;
  readonly timestamp: string;
}

export interface SrpPasswordClaim {
  readonly signature: string;
  readonly timestamp: string;
}

/**
 * Browser-safe SRP client implementing Amazon Cognito's `USER_SRP_AUTH`
 * ephemeral generation and `PASSWORD_VERIFIER` claim proof.
 */
export class CognitoSrpClient {
  constructor(private readonly crypto: ISrpCrypto) {}

  startSession(): SrpClientEphemeral {
    const smallA = CognitoSrpGroup.bytesToBigInt(this.crypto.randomBytes(CLIENT_EPHEMERAL_BYTE_LENGTH));
    return this.startSessionWithSecret(smallA);
  }

  startSessionWithSecret(smallA: bigint): SrpClientEphemeral {
    const largeA = CognitoSrpGroup.modPow(CognitoSrpGroup.G, smallA, CognitoSrpGroup.N);
    if (largeA % CognitoSrpGroup.N === 0n) {
      throw new WaldeUnexpectedError('SRP client ephemeral A mod N must not be zero', new Error('Invalid SRP A'));
    }
    return {
      smallA,
      largeA,
      srpAHex: largeA.toString(16),
    };
  }

  async computePasswordClaim(params: ComputePasswordClaimInput): Promise<SrpPasswordClaim> {
    const largeB = CognitoSrpGroup.hexToBigInt(params.srpBHex);
    if (largeB % CognitoSrpGroup.N === 0n) {
      throw new WaldeUnexpectedError('SRP server value B mod N must not be zero', new Error('Invalid SRP B'));
    }

    const scramblingU = await CognitoSrpGroup.computeU({
      crypto: this.crypto,
      largeA: params.ephemeral.largeA,
      largeB,
    });
    if (scramblingU === 0n) {
      throw new WaldeUnexpectedError('SRP scrambling parameter u must not be zero', new Error('Invalid SRP u'));
    }

    const poolName = CognitoSrpGroup.extractPoolName(params.userPoolId);
    const salt = CognitoSrpGroup.hexToBigInt(params.saltHex);
    const multiplierK = await CognitoSrpGroup.computeK(this.crypto);
    const privateX = await CognitoSrpGroup.computeX({
      crypto: this.crypto,
      poolName,
      username: params.userIdForSrp,
      password: params.password,
      salt,
    });

    const gPowX = CognitoSrpGroup.modPow(CognitoSrpGroup.G, privateX, CognitoSrpGroup.N);
    const kTimesGPowX = (multiplierK * gPowX) % CognitoSrpGroup.N;
    const base = CognitoSrpGroup.modPositive(largeB - kTimesGPowX, CognitoSrpGroup.N);
    const exponent = params.ephemeral.smallA + scramblingU * privateX;
    const sharedSecretS = CognitoSrpGroup.modPow(base, exponent, CognitoSrpGroup.N);

    const key = await CognitoSrpGroup.computeHkdfKey({
      crypto: this.crypto,
      sharedSecret: sharedSecretS,
      scramblingParam: scramblingU,
    });

    const signature = await CognitoSrpGroup.computePasswordClaimSignature({
      crypto: this.crypto,
      key,
      poolName,
      username: params.userIdForSrp,
      secretBlockBase64: params.secretBlockBase64,
      timestamp: params.timestamp,
    });

    return {
      signature,
      timestamp: params.timestamp,
    };
  }
}
