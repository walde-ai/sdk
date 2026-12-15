import { type Result, err } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { IUserPoolIdentityProvider } from '@/sdk/domain/ports/out/user-pool-identity-provider';
import type { IUserPoolManifestReader } from '@/sdk/domain/ports/out/user-pool-manifest-reader';
import {
  validateRequiredCarrier,
  validateUserEmailIdentity,
} from './auth-input-validation';

export interface CompletePasswordResetInput {
  readonly poolSelector: string | undefined;
  readonly identity: unknown;
  readonly code: unknown;
  readonly password: unknown;
}

export class CompletePasswordReset {
  constructor(
    private readonly manifestReader: IUserPoolManifestReader,
    private readonly identityProvider: IUserPoolIdentityProvider,
  ) {}

  async execute(input: CompletePasswordResetInput): Promise<Result<undefined, WaldeError>> {
    const emailResult = validateUserEmailIdentity(input.identity);
    if (emailResult.isErr()) {
      return err(emailResult.error);
    }
    const codeResult = validateRequiredCarrier(input.code, 'code', 'resetPassword');
    if (codeResult.isErr()) {
      return err(codeResult.error);
    }
    const passwordResult = validateRequiredCarrier(input.password, 'password', 'resetPassword');
    if (passwordResult.isErr()) {
      return err(passwordResult.error);
    }

    const poolResult = await this.manifestReader.resolvePool(input.poolSelector);
    if (poolResult.isErr()) {
      return err(poolResult.error);
    }

    return await this.identityProvider.confirmForgotPassword({
      pool: poolResult.value,
      username: emailResult.value,
      code: codeResult.value,
      password: passwordResult.value,
    });
  }
}
