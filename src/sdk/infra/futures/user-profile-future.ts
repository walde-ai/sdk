import { Future, Result, ok, err } from '@/std';
import type { WaldeAdmin } from './walde-admin-future';
import { ProfileRepository } from '@/sdk/domain/ports/out/profile-repository';
import { UserProfile, ProfileOperationAuthor } from '@/sdk/domain/entities/profile';

/**
 * The user profile future (spec
 * issues/2026-10-25-agent-session-context): the ambient conversation
 * user's `profile()` — the opener the chat-bound credential resolves —
 * with `get` and `set`, the two operations the endpoint's `user-get` /
 * `user-set` ops map onto one-to-one. `set` is a full replace (all four
 * fields), and the optional `author` is the agent caller's
 * self-identification.
 */
export class UserProfileFuture extends Future<never, WaldeAdmin> {
  constructor({ parent, profileRepo }: { parent: WaldeAdmin; profileRepo: ProfileRepository }) {
    super({ parent });
    this.profileRepo = profileRepo;
  }

  private profileRepo: ProfileRepository;

  get(): GetUserProfileFuture {
    return new GetUserProfileFuture({ parent: this.parent, profileRepo: this.profileRepo });
  }

  set(input: {
    firstName: string;
    lastName: string;
    language: string;
    description: string;
    author?: ProfileOperationAuthor;
  }): SetUserProfileFuture {
    return new SetUserProfileFuture({ parent: this.parent, profileRepo: this.profileRepo, input });
  }

  async resolve(): Promise<Result<never, string>> {
    throw new Error('UserProfileFuture is not directly resolvable — call get or set');
  }
}

/** The opener's profile read: resolves to the `UserProfile`. */
export class GetUserProfileFuture extends Future<UserProfile, WaldeAdmin> {
  constructor({ parent, profileRepo }: { parent: WaldeAdmin; profileRepo: ProfileRepository }) {
    super({ parent });
    this.profileRepo = profileRepo;
  }

  private profileRepo: ProfileRepository;

  async resolve(): Promise<Result<UserProfile, string>> {
    try {
      return ok(await this.profileRepo.getUserProfile());
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : String(e));
    }
  }
}

/** The opener's profile write (a full replace): resolves to the stored `UserProfile`. */
export class SetUserProfileFuture extends Future<UserProfile, WaldeAdmin> {
  constructor({ parent, profileRepo, input }: {
    parent: WaldeAdmin;
    profileRepo: ProfileRepository;
    input: {
      firstName: string;
      lastName: string;
      language: string;
      description: string;
      author?: ProfileOperationAuthor;
    };
  }) {
    super({ parent });
    this.profileRepo = profileRepo;
    this.input = input;
  }

  private profileRepo: ProfileRepository;
  private input: {
    firstName: string;
    lastName: string;
    language: string;
    description: string;
    author?: ProfileOperationAuthor;
  };

  async resolve(): Promise<Result<UserProfile, string>> {
    try {
      return ok(await this.profileRepo.setUserProfile(this.input));
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : String(e));
    }
  }
}
