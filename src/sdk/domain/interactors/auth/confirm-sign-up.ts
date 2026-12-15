import { type Result, err } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { IUserPoolIdentityProvider } from '@/sdk/domain/ports/out/user-pool-identity-provider';
import type { IUserPoolManifestReader } from '@/sdk/domain/ports/out/user-pool-manifest-reader';
import {
  validateRequiredCarrier,
  validateUserEmailIdentity,
} from './auth-input-validation';

export interface ConfirmSignUpInput {
  readonly poolSelector: string | undefined;
  readonly identity: unknown;
  readonly code: unknown;
}

export class ConfirmSignUp {
  constructor(
    private readonly manifestReader: IUserPoolManifestReader,
    private readonly identityProvider: IUserPoolIdentityProvider,
  ) {}

  async execute(input: ConfirmSignUpInput): Promise<Result<undefined, WaldeError>> {
    const emailResult = validateUserEmailIdentity(input.identity);
    if (emailResult.isErr()) {
      return err(emailResult.error);
    }
    const codeResult = validateRequiredCarrier(input.code, 'code', 'confirm');
    if (codeResult.isErr()) {
      return err(codeResult.error);
    }

    const poolResult = await this.manifestReader.resolvePool(input.poolSelector);
    if (poolResult.isErr()) {
      return err(poolResult.error);
    }

    return await this.identityProvider.confirmSignUp({
      pool: poolResult.value,
      username: emailResult.value,
      code: codeResult.value,
    });
  }
}
