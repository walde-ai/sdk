import { type Result, err } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type {
  IUserPoolIdentityProvider,
  SignUpResponse,
} from '@/sdk/domain/ports/out/user-pool-identity-provider';
import type { IUserPoolManifestReader } from '@/sdk/domain/ports/out/user-pool-manifest-reader';
import {
  validateRequiredCarrier,
  validateSignUpProfile,
  validateUserEmailIdentity,
} from './auth-input-validation';

export interface SignUpUserInput {
  readonly poolSelector: string | undefined;
  readonly identity: unknown;
  readonly password: unknown;
  readonly profile: unknown;
}

export class SignUpUser {
  constructor(
    private readonly manifestReader: IUserPoolManifestReader,
    private readonly identityProvider: IUserPoolIdentityProvider,
  ) {}

  async execute(input: SignUpUserInput): Promise<Result<SignUpResponse, WaldeError>> {
    const emailResult = validateUserEmailIdentity(input.identity);
    if (emailResult.isErr()) {
      return err(emailResult.error);
    }
    const passwordResult = validateRequiredCarrier(input.password, 'password', 'signUp');
    if (passwordResult.isErr()) {
      return err(passwordResult.error);
    }
    const profileResult = validateSignUpProfile(input.profile);
    if (profileResult.isErr()) {
      return err(profileResult.error);
    }

    const poolResult = await this.manifestReader.resolvePool(input.poolSelector);
    if (poolResult.isErr()) {
      return err(poolResult.error);
    }

    return await this.identityProvider.signUp({
      pool: poolResult.value,
      username: emailResult.value,
      password: passwordResult.value,
      email: emailResult.value,
      name: profileResult.value,
    });
  }
}
