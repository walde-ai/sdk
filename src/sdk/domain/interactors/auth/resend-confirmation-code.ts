import { type Result, err } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { IUserPoolIdentityProvider } from '@/sdk/domain/ports/out/user-pool-identity-provider';
import type { IUserPoolManifestReader } from '@/sdk/domain/ports/out/user-pool-manifest-reader';
import { validateUserEmailIdentity } from './auth-input-validation';

export interface ResendConfirmationCodeInput {
  readonly poolSelector: string | undefined;
  readonly identity: unknown;
}

export class ResendConfirmationCode {
  constructor(
    private readonly manifestReader: IUserPoolManifestReader,
    private readonly identityProvider: IUserPoolIdentityProvider,
  ) {}

  async execute(input: ResendConfirmationCodeInput): Promise<Result<undefined, WaldeError>> {
    const emailResult = validateUserEmailIdentity(input.identity);
    if (emailResult.isErr()) {
      return err(emailResult.error);
    }

    const poolResult = await this.manifestReader.resolvePool(input.poolSelector);
    if (poolResult.isErr()) {
      return err(poolResult.error);
    }

    return await this.identityProvider.resendConfirmationCode({
      pool: poolResult.value,
      username: emailResult.value,
    });
  }
}
