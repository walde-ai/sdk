import { Future, Result, ok, err } from '@/std';
import type { WaldeAdmin } from './walde-admin-future';
import { SessionContextRepository } from '@/sdk/domain/ports/out/session-context-repository';
import { SessionContext } from '@/sdk/domain/entities/profile';

/**
 * The flat session-context future (spec
 * issues/2026-10-25-agent-session-context): `waldeAdmin.sessionContext().get()`
 * — the conversation-scoped aggregate the container fetches at boot. It
 * stays flat because it spans tenant and user — nesting the
 * conversation-scoped aggregate under the tenant scope would misstate what
 * it reads.
 */
export class SessionContextFuture extends Future<never, WaldeAdmin> {
  constructor({ parent, sessionContextRepo }: { parent: WaldeAdmin; sessionContextRepo: SessionContextRepository }) {
    super({ parent });
    this.sessionContextRepo = sessionContextRepo;
  }

  private sessionContextRepo: SessionContextRepository;

  get(): GetSessionContextFuture {
    return new GetSessionContextFuture({ parent: this.parent, sessionContextRepo: this.sessionContextRepo });
  }

  async resolve(): Promise<Result<never, string>> {
    throw new Error('SessionContextFuture is not directly resolvable — call get');
  }
}

/** The boot read: resolves to the flat `SessionContext` aggregate. */
export class GetSessionContextFuture extends Future<SessionContext, WaldeAdmin> {
  constructor({ parent, sessionContextRepo }: { parent: WaldeAdmin; sessionContextRepo: SessionContextRepository }) {
    super({ parent });
    this.sessionContextRepo = sessionContextRepo;
  }

  private sessionContextRepo: SessionContextRepository;

  async resolve(): Promise<Result<SessionContext, string>> {
    try {
      return ok(await this.sessionContextRepo.get());
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : String(e));
    }
  }
}
