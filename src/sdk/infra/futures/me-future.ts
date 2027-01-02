import { err, Future, ok, type Result } from '@/std';

import type { Me, PersonName } from '@/sdk/domain/entities/me';
import type { OwnAccess } from '@/sdk/domain/entities/own-access';
import type { WaldeError } from '@/sdk/domain/errors';
import { toWaldeError } from '@/sdk/domain/errors/to-walde-error';
import type { MeRepository } from '@/sdk/domain/ports/out/me-repository';

/** One request on the person's own record, run by `resolve()`. A change answers the record. A refusal resolves to `err(WaldeMeError)`. */
export class MeOperationFuture<T = Me> extends Future<T, never> {
  constructor(private readonly run: () => Promise<T>) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<T, WaldeError>> {
    try {
      return ok(await this.run());
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}

/** `admin.me()`: the record of the signed-in person, for every user of the account. Never mediated. */
export class MeFuture extends Future<Me, never> {
  constructor(private readonly params: { readonly meRepo: MeRepository }) {
    super({ parent: undefined as never });
  }

  /** Writes both names. One of them may be empty. */
  setName(name: PersonName): MeOperationFuture {
    return new MeOperationFuture(() => this.params.meRepo.setName(name));
  }

  /** What the person may do in the account (`GET /v1/people/me/access`). */
  access(): MeOperationFuture<OwnAccess> {
    return new MeOperationFuture(() => this.params.meRepo.getAccess());
  }

  /** Reads the record (`GET /v1/people/me`). */
  async resolve(): Promise<Result<Me, WaldeError>> {
    return await new MeOperationFuture(() => this.params.meRepo.get()).resolve();
  }
}
