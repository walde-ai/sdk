import type { ISrpCrypto } from '@/sdk/domain/ports/out/srp-crypto';
import { CognitoSrpGroup } from './srp-group';

const SALT_BYTE_LENGTH = 16;

export interface SrpVerifier {
  readonly salt: string;
  readonly verifier: string;
}

export interface CreateSrpVerifierInput {
  readonly userPoolId: string;
  readonly userIdForSrp: string;
  readonly password: string;
}

export interface CreateSrpVerifierWithSaltInput extends CreateSrpVerifierInput {
  readonly saltHex: string;
}

/**
 * Single factory turning a password into a stored Cognito SRP `(salt, verifier)`
 * pair. Exported from `@walde.ai/sdk/node` so local auth server operations and
 * Part 5's local user writers share the exact same derivation.
 */
export class SrpVerifierFactory {
  constructor(private readonly crypto: ISrpCrypto) {}

  async create(params: CreateSrpVerifierInput): Promise<SrpVerifier> {
    const rawSalt = CognitoSrpGroup.bytesToBigInt(this.crypto.randomBytes(SALT_BYTE_LENGTH));
    return await this.deriveFromSaltBigInt({
      userPoolId: params.userPoolId,
      userIdForSrp: params.userIdForSrp,
      password: params.password,
      salt: rawSalt,
    });
  }

  async createWithSalt(params: CreateSrpVerifierWithSaltInput): Promise<SrpVerifier> {
    const salt = CognitoSrpGroup.hexToBigInt(params.saltHex);
    return await this.deriveFromSaltBigInt({
      userPoolId: params.userPoolId,
      userIdForSrp: params.userIdForSrp,
      password: params.password,
      salt,
    });
  }

  private async deriveFromSaltBigInt(params: {
    readonly userPoolId: string;
    readonly userIdForSrp: string;
    readonly password: string;
    readonly salt: bigint;
  }): Promise<SrpVerifier> {
    const poolName = CognitoSrpGroup.extractPoolName(params.userPoolId);
    const privateX = await CognitoSrpGroup.computeX({
      crypto: this.crypto,
      poolName,
      username: params.userIdForSrp,
      password: params.password,
      salt: params.salt,
    });
    const verifier = CognitoSrpGroup.modPow(CognitoSrpGroup.G, privateX, CognitoSrpGroup.N);
    return {
      salt: CognitoSrpGroup.padHex(params.salt),
      verifier: CognitoSrpGroup.padHex(verifier),
    };
  }
}
