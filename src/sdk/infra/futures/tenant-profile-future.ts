import { Future, Result, ok, err } from '@/std';
import type { WaldeAdmin } from './walde-admin-future';
import { ProfileRepository } from '@/sdk/domain/ports/out/profile-repository';
import { TenantProfile, ProfileOperationAuthor } from '@/sdk/domain/entities/profile';

/**
 * The tenant profile future (spec
 * issues/2026-10-25-agent-session-context): the ambient tenant scope's
 * `profile()` — `get` and `set`, the two operations the endpoint's
 * `tenant-get` / `tenant-set` ops map onto one-to-one. `set` is a full
 * replace (the complete new description), and the optional `author` is
 * the agent caller's self-identification.
 */
export class TenantProfileFuture extends Future<never, WaldeAdmin> {
  constructor({ parent, profileRepo }: { parent: WaldeAdmin; profileRepo: ProfileRepository }) {
    super({ parent });
    this.profileRepo = profileRepo;
  }

  private profileRepo: ProfileRepository;

  get(): GetTenantProfileFuture {
    return new GetTenantProfileFuture({ parent: this.parent, profileRepo: this.profileRepo });
  }

  set(input: { description: string; author?: ProfileOperationAuthor }): SetTenantProfileFuture {
    return new SetTenantProfileFuture({ parent: this.parent, profileRepo: this.profileRepo, input });
  }

  async resolve(): Promise<Result<never, string>> {
    throw new Error('TenantProfileFuture is not directly resolvable — call get or set');
  }
}

/** The tenant description read: resolves to the `TenantProfile`. */
export class GetTenantProfileFuture extends Future<TenantProfile, WaldeAdmin> {
  constructor({ parent, profileRepo }: { parent: WaldeAdmin; profileRepo: ProfileRepository }) {
    super({ parent });
    this.profileRepo = profileRepo;
  }

  private profileRepo: ProfileRepository;

  async resolve(): Promise<Result<TenantProfile, string>> {
    try {
      return ok(await this.profileRepo.getTenantProfile());
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : String(e));
    }
  }
}

/** The tenant description write (a full replace): resolves to the stored `TenantProfile`. */
export class SetTenantProfileFuture extends Future<TenantProfile, WaldeAdmin> {
  constructor({ parent, profileRepo, input }: {
    parent: WaldeAdmin;
    profileRepo: ProfileRepository;
    input: { description: string; author?: ProfileOperationAuthor };
  }) {
    super({ parent });
    this.profileRepo = profileRepo;
    this.input = input;
  }

  private profileRepo: ProfileRepository;
  private input: { description: string; author?: ProfileOperationAuthor };

  async resolve(): Promise<Result<TenantProfile, string>> {
    try {
      return ok(await this.profileRepo.setTenantProfile(this.input));
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : String(e));
    }
  }
}
