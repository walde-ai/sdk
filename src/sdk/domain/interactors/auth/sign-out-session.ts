import type { Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { IUserPoolSessionRegistry } from '@/sdk/domain/ports/out/user-pool-session';

export interface SignOutSessionInput {
  readonly poolSelector: string | undefined;
}

export class SignOutSession {
  constructor(private readonly sessionRegistry: IUserPoolSessionRegistry) {}

  async execute(input: SignOutSessionInput): Promise<Result<undefined, WaldeError>> {
    const session = this.sessionRegistry.sessionFor(input.poolSelector);
    return await session.signOut();
  }
}
