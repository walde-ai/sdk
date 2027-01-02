import { Future, type Result, err } from '@/std';
import {
  assertRequiredAttributesForCreate,
  encodeUserPoolProfile,
  type UserPoolProfile,
} from '@/sdk/domain/entities/pool-user';
import type { WaldeUserPoolClass, WaldeUserPoolGroupName } from '@/sdk/domain/entities/user-pool';
import type { UserPoolDefinition } from '@/sdk/domain/entities/user-pool-definition';
import { WaldeValidationError } from '@/sdk/domain/errors';
import type { UserPoolAdminIdentity } from '@/sdk/domain/ports/out/user-pool-admin-engine';
import { SiteUserAccountsFuture } from './site-user-accounts-future';
import { UserPoolCreateFuture } from './user-pool-create-future';
import { UserPoolDeleteFuture } from './user-pool-delete-future';
import { UserPoolDisableFuture } from './user-pool-disable-future';
import { UserPoolEnableFuture } from './user-pool-enable-future';
import type { UserPoolFutureDependencies } from './user-pool-future-deps';
import { UserPoolGetFuture } from './user-pool-get-future';
import { UserPoolResetPasswordFuture } from './user-pool-reset-password-future';
import { UserPoolSignOutFuture } from './user-pool-sign-out-future';
import {
  UserPoolUserDraftFuture,
  assertDeclaredPoolGroup,
} from './user-pool-user-draft-future';
import { UserPoolUserGroupFuture } from './user-pool-user-group-future';

export interface UserPoolUserFutureParams {
  readonly definition: UserPoolDefinition;
  readonly identity: UserPoolAdminIdentity;
}

/**
 * Navigation future returned by `userPool(...).user(identity)`. Reusable across
 * multiple operations on the same user.
 */
export class UserPoolUserFuture<TPool extends WaldeUserPoolClass> extends Future<
  UserPoolUserFuture<TPool>,
  UserPoolUserFuture<TPool>
> {
  constructor(
    private readonly dependencies: UserPoolFutureDependencies,
    private readonly params: UserPoolUserFutureParams,
  ) {
    super({ parent: undefined as unknown as UserPoolUserFuture<TPool> });
  }

  get(): UserPoolGetFuture<TPool> {
    return new UserPoolGetFuture<TPool>(this.dependencies, {
      definition: this.params.definition,
      identity: this.params.identity,
    });
  }

  create(): UserPoolCreateFuture<TPool> {
    if (this.params.identity.by !== 'email') {
      throw new WaldeValidationError(
        `User pool "${this.params.definition.name}": create() requires an email selector (user({ email })), because Cognito assigns the user id.`,
        { pool: this.params.definition.name },
      );
    }
    assertRequiredAttributesForCreate(this.params.definition, {});
    return new UserPoolCreateFuture<TPool>(this.dependencies, {
      definition: this.params.definition,
      email: this.params.identity.value,
      name: undefined,
      language: undefined,
      attributes: Object.freeze({}),
      groups: Object.freeze([]),
    });
  }

  profile(values: UserPoolProfile<TPool>): UserPoolUserDraftFuture<TPool> {
    const encoded = encodeUserPoolProfile(this.params.definition, values);
    return new UserPoolUserDraftFuture<TPool>(this.dependencies, {
      definition: this.params.definition,
      identity: this.params.identity,
      name: encoded.name,
      language: encoded.language,
      attributes: encoded.attributes,
      groups: Object.freeze([]),
      hasGroups: false,
    });
  }

  groups(...names: WaldeUserPoolGroupName<TPool>[]): UserPoolUserDraftFuture<TPool> {
    if (this.params.identity.by !== 'email') {
      throw new WaldeValidationError(
        `User pool "${this.params.definition.name}": groups(...) is only available when inviting a user with user({ email }).`,
        { pool: this.params.definition.name },
      );
    }
    if (names.length === 0) {
      throw new WaldeValidationError(
        `User pool "${this.params.definition.name}": groups(...) requires at least one group name.`,
        { pool: this.params.definition.name },
      );
    }
    const validated = names.map((name): string =>
      assertDeclaredPoolGroup(this.params.definition, name),
    );
    return new UserPoolUserDraftFuture<TPool>(this.dependencies, {
      definition: this.params.definition,
      identity: this.params.identity,
      name: undefined,
      language: undefined,
      attributes: Object.freeze({}),
      groups: Object.freeze(validated),
      hasGroups: true,
    });
  }

  group(name: WaldeUserPoolGroupName<TPool>): UserPoolUserGroupFuture {
    const groupName = assertDeclaredPoolGroup(this.params.definition, name);
    return new UserPoolUserGroupFuture(this.dependencies, {
      definition: this.params.definition,
      identity: this.params.identity,
      groupName,
    });
  }

  disable(): UserPoolDisableFuture {
    return new UserPoolDisableFuture(this.dependencies, {
      definition: this.params.definition,
      identity: this.params.identity,
    });
  }

  enable(): UserPoolEnableFuture {
    return new UserPoolEnableFuture(this.dependencies, {
      definition: this.params.definition,
      identity: this.params.identity,
    });
  }

  signOut(): UserPoolSignOutFuture {
    return new UserPoolSignOutFuture(this.dependencies, {
      definition: this.params.definition,
      identity: this.params.identity,
    });
  }

  resetPassword(): UserPoolResetPasswordFuture {
    return new UserPoolResetPasswordFuture(this.dependencies, {
      definition: this.params.definition,
      identity: this.params.identity,
    });
  }

  delete(): UserPoolDeleteFuture {
    return new UserPoolDeleteFuture(this.dependencies, {
      definition: this.params.definition,
      identity: this.params.identity,
    });
  }

  /** The accounts on WhatsApp and Telegram from which the user talks with the agent of the site. */
  linkedAccounts(): SiteUserAccountsFuture {
    return new SiteUserAccountsFuture(() => this.dependencies.openAccounts.execute(this.params));
  }

  async resolve(): Promise<Result<never, WaldeValidationError>> {
    return err(
      new WaldeValidationError(
        `User of pool "${this.params.definition.name}" is reached through an operation such as .get(), .create(), .profile(...).update(), .group(...).add(), .disable(), .enable(), .signOut(), .resetPassword(), .delete(), or .linkedAccounts().`,
        { pool: this.params.definition.name },
      ),
    );
  }
}
