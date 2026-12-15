import type { Option, Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { WaldeUser } from '@/sdk/domain/entities/auth/walde-user';
import type { IUserPoolSessionRegistry } from '@/sdk/domain/ports/out/user-pool-session';

export interface ResolveSessionUserInput {
  readonly poolSelector: string | undefined;
}

export class ResolveSessionUser {
  constructor(private readonly sessionRegistry: IUserPoolSessionRegistry) {}

  async execute<P extends string>(
    input: ResolveSessionUserInput,
  ): Promise<Result<Option<WaldeUser<P>>, WaldeError>> {
    const session = this.sessionRegistry.sessionFor(input.poolSelector);
    return await session.resolveUser<P>();
  }
}
