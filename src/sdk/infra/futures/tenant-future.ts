import { Future, Result } from '@/std';
import type { WaldeAdmin } from './walde-admin-future';
import { ProfileRepository } from '@/sdk/domain/ports/out/profile-repository';
import { TenantProfileFuture } from './tenant-profile-future';
import { UserProfileFuture } from './user-profile-future';

/**
 * The ambient tenant scope future (spec
 * issues/2026-10-25-agent-session-context): `waldeAdmin.tenant()` — the
 * tenant resolved from the credential exactly as every flat surface
 * resolves it, carrying no identifier because the writer API never takes a
 * tenant from the caller (the divergence from the em-sdk's
 * identifier-scoped `tenants().id({...})` is the credential model, not a
 * style choice). Pure navigation: exposes `profile()` and `user()`, and
 * refuses direct resolution the way `WaldeAdmin` itself does.
 */
export class TenantFuture extends Future<never, WaldeAdmin> {
  constructor({ parent, profileRepo }: { parent: WaldeAdmin; profileRepo: ProfileRepository }) {
    super({ parent });
    this.profileRepo = profileRepo;
  }

  private profileRepo: ProfileRepository;

  /** The tenant profile future — the stored description's `get`/`set`. */
  profile(): TenantProfileFuture {
    return new TenantProfileFuture({ parent: this.parent, profileRepo: this.profileRepo });
  }

  /** The ambient conversation user scope — the opener the chat-bound credential resolves. */
  user(): TenantUserFuture {
    return new TenantUserFuture({ parent: this.parent, profileRepo: this.profileRepo });
  }

  async resolve(): Promise<Result<never, string>> {
    throw new Error('TenantFuture is not directly resolvable — call profile() or user()');
  }
}

/**
 * The ambient conversation user future: pure navigation holding nothing
 * but the profile surface — the user resolved from the chat-bound
 * credential, never an identifier.
 */
export class TenantUserFuture extends Future<never, WaldeAdmin> {
  constructor({ parent, profileRepo }: { parent: WaldeAdmin; profileRepo: ProfileRepository }) {
    super({ parent });
    this.profileRepo = profileRepo;
  }

  private profileRepo: ProfileRepository;

  /** The user profile future — the four registry fields' `get`/`set`. */
  profile(): UserProfileFuture {
    return new UserProfileFuture({ parent: this.parent, profileRepo: this.profileRepo });
  }

  async resolve(): Promise<Result<never, string>> {
    throw new Error('TenantUserFuture is not directly resolvable — call profile()');
  }
}
