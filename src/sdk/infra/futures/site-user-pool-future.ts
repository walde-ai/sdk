import { Future, type Result, err, ok } from '@/std';
import type { UserPoolIdentity } from '@/sdk/domain/entities/pool-user';
import { WaldeConfigurationError, WaldeValidationError } from '@/sdk/domain/errors';
import type {
  SiteUserCreateResult,
  SiteUserPage,
  SiteUserPoolRepository,
  SiteUserSelector,
} from '@/sdk/domain/ports/out/site-user-pool-repository';

export interface SiteUserPoolProfileInput {
  readonly name?: string;
  readonly attributes?: Readonly<Record<string, string>>;
}

export interface SiteUserPoolFutureParams {
  readonly repo: SiteUserPoolRepository;
  readonly siteId: string;
  readonly poolName: string;
}

function toSelector(identity: UserPoolIdentity): SiteUserSelector {
  if (typeof identity !== 'object' || identity === null || Array.isArray(identity)) {
    throw new WaldeValidationError('User identity must be an object with "email" or "id".');
  }
  const hasEmail = (identity as { email?: unknown }).email !== undefined;
  const hasId = (identity as { id?: unknown }).id !== undefined;
  if (hasEmail === hasId) {
    throw new WaldeValidationError('User identity must specify exactly one of "email" or "id".');
  }
  if (hasEmail) {
    return { by: 'email', value: String((identity as { email: string }).email) };
  }
  return { by: 'id', value: String((identity as { id: string }).id) };
}

function errorMessageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Admin SDK chain returned by `walde.site({ id }).userPool({ name })`.
 */
export class SiteUserPoolFuture extends Future<never, never> {
  constructor(private readonly params: SiteUserPoolFutureParams) {
    super({ parent: undefined as never });
    if (!params.siteId || params.siteId.trim().length === 0) {
      throw new WaldeConfigurationError('Site ID required for user pool operations');
    }
    if (!params.poolName || params.poolName.trim().length === 0) {
      throw new WaldeValidationError('Pool name is required for user pool operations');
    }
  }

  users(): SiteUserPoolUsersFuture {
    return new SiteUserPoolUsersFuture(this.params, '');
  }

  user(identity: UserPoolIdentity): SiteUserPoolUserFuture {
    return new SiteUserPoolUserFuture(this.params, toSelector(identity));
  }

  async resolve(): Promise<Result<never, string>> {
    return err('Specify an operation on userPool(): .users() or .user(identity).');
  }
}

export class SiteUserPoolUsersFuture extends Future<SiteUserPage, never> {
  constructor(
    private readonly params: SiteUserPoolFutureParams,
    private readonly cursorValue: string,
  ) {
    super({ parent: undefined as never });
  }

  cursor(value: string): SiteUserPoolUsersFuture {
    return new SiteUserPoolUsersFuture(this.params, value);
  }

  async resolve(): Promise<Result<SiteUserPage, string>> {
    try {
      const page = await this.params.repo.list({
        siteId: this.params.siteId,
        poolName: this.params.poolName,
        cursor: this.cursorValue,
      });
      return ok(page);
    } catch (error) {
      return err(errorMessageOf(error));
    }
  }
}

export class SiteUserPoolUserFuture extends Future<never, never> {
  constructor(
    private readonly params: SiteUserPoolFutureParams,
    private readonly selector: SiteUserSelector,
  ) {
    super({ parent: undefined as never });
  }

  profile(values: SiteUserPoolProfileInput): SiteUserPoolUserDraftFuture {
    return new SiteUserPoolUserDraftFuture(
      this.params,
      this.selector,
      values.name ?? '',
      { ...(values.attributes ?? {}) },
      [],
    );
  }

  groups(...names: string[]): SiteUserPoolUserDraftFuture {
    return new SiteUserPoolUserDraftFuture(
      this.params,
      this.selector,
      '',
      {},
      [...names],
    );
  }

  create(): SiteUserPoolCreateFuture {
    return new SiteUserPoolCreateFuture(this.params, this.selector, '', {}, []);
  }

  group(name: string): SiteUserPoolUserGroupFuture {
    return new SiteUserPoolUserGroupFuture(this.params, this.selector, name);
  }

  disable(): SiteUserPoolDisableFuture {
    return new SiteUserPoolDisableFuture(this.params, this.selector);
  }

  enable(): SiteUserPoolEnableFuture {
    return new SiteUserPoolEnableFuture(this.params, this.selector);
  }

  resetPassword(): SiteUserPoolResetPasswordFuture {
    return new SiteUserPoolResetPasswordFuture(this.params, this.selector);
  }

  delete(): SiteUserPoolDeleteFuture {
    return new SiteUserPoolDeleteFuture(this.params, this.selector);
  }

  async resolve(): Promise<Result<never, string>> {
    return err('Specify a user operation such as .create(), .group(...), .disable(), .enable(), .resetPassword(), or .delete().');
  }
}

export class SiteUserPoolUserDraftFuture extends Future<never, never> {
  constructor(
    private readonly params: SiteUserPoolFutureParams,
    private readonly selector: SiteUserSelector,
    private readonly nameValue: string,
    private readonly attributesValue: Readonly<Record<string, string>>,
    private readonly groupsValue: readonly string[],
  ) {
    super({ parent: undefined as never });
  }

  profile(values: SiteUserPoolProfileInput): SiteUserPoolUserDraftFuture {
    return new SiteUserPoolUserDraftFuture(
      this.params,
      this.selector,
      values.name !== undefined ? values.name : this.nameValue,
      { ...this.attributesValue, ...(values.attributes ?? {}) },
      this.groupsValue,
    );
  }

  groups(...names: string[]): SiteUserPoolUserDraftFuture {
    return new SiteUserPoolUserDraftFuture(
      this.params,
      this.selector,
      this.nameValue,
      this.attributesValue,
      [...this.groupsValue, ...names],
    );
  }

  create(): SiteUserPoolCreateFuture {
    return new SiteUserPoolCreateFuture(
      this.params,
      this.selector,
      this.nameValue,
      this.attributesValue,
      this.groupsValue,
    );
  }

  async resolve(): Promise<Result<never, string>> {
    return err('Call .create().resolve() on a site user draft.');
  }
}

export class SiteUserPoolUserGroupFuture extends Future<never, never> {
  constructor(
    private readonly params: SiteUserPoolFutureParams,
    private readonly selector: SiteUserSelector,
    private readonly groupName: string,
  ) {
    super({ parent: undefined as never });
  }

  add(): SiteUserPoolGroupAddFuture {
    return new SiteUserPoolGroupAddFuture(this.params, this.selector, this.groupName);
  }

  remove(): SiteUserPoolGroupRemoveFuture {
    return new SiteUserPoolGroupRemoveFuture(this.params, this.selector, this.groupName);
  }

  async resolve(): Promise<Result<never, string>> {
    return err('Call .add().resolve() or .remove().resolve() on a user group future.');
  }
}

export class SiteUserPoolCreateFuture extends Future<SiteUserCreateResult, never> {
  constructor(
    private readonly params: SiteUserPoolFutureParams,
    private readonly selector: SiteUserSelector,
    private readonly nameValue: string,
    private readonly attributesValue: Readonly<Record<string, string>>,
    private readonly groupsValue: readonly string[],
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<SiteUserCreateResult, string>> {
    if (this.selector.by !== 'email') {
      return err('user-pool/identity: create() requires an email selector.');
    }
    try {
      const created = await this.params.repo.create({
        siteId: this.params.siteId,
        poolName: this.params.poolName,
        email: this.selector.value,
        name: this.nameValue,
        attributes: this.attributesValue,
        groups: this.groupsValue,
      });
      return ok(created);
    } catch (error) {
      return err(errorMessageOf(error));
    }
  }
}

export class SiteUserPoolGroupAddFuture extends Future<void, never> {
  constructor(
    private readonly params: SiteUserPoolFutureParams,
    private readonly selector: SiteUserSelector,
    private readonly groupName: string,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<void, string>> {
    try {
      await this.params.repo.addGroup({
        siteId: this.params.siteId,
        poolName: this.params.poolName,
        user: this.selector,
        group: this.groupName,
      });
      return ok(undefined);
    } catch (error) {
      return err(errorMessageOf(error));
    }
  }
}

export class SiteUserPoolGroupRemoveFuture extends Future<void, never> {
  constructor(
    private readonly params: SiteUserPoolFutureParams,
    private readonly selector: SiteUserSelector,
    private readonly groupName: string,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<void, string>> {
    try {
      await this.params.repo.removeGroup({
        siteId: this.params.siteId,
        poolName: this.params.poolName,
        user: this.selector,
        group: this.groupName,
      });
      return ok(undefined);
    } catch (error) {
      return err(errorMessageOf(error));
    }
  }
}

export class SiteUserPoolDisableFuture extends Future<void, never> {
  constructor(
    private readonly params: SiteUserPoolFutureParams,
    private readonly selector: SiteUserSelector,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<void, string>> {
    try {
      await this.params.repo.disable({
        siteId: this.params.siteId,
        poolName: this.params.poolName,
        user: this.selector,
      });
      return ok(undefined);
    } catch (error) {
      return err(errorMessageOf(error));
    }
  }
}

export class SiteUserPoolEnableFuture extends Future<void, never> {
  constructor(
    private readonly params: SiteUserPoolFutureParams,
    private readonly selector: SiteUserSelector,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<void, string>> {
    try {
      await this.params.repo.enable({
        siteId: this.params.siteId,
        poolName: this.params.poolName,
        user: this.selector,
      });
      return ok(undefined);
    } catch (error) {
      return err(errorMessageOf(error));
    }
  }
}

export class SiteUserPoolResetPasswordFuture extends Future<void, never> {
  constructor(
    private readonly params: SiteUserPoolFutureParams,
    private readonly selector: SiteUserSelector,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<void, string>> {
    try {
      await this.params.repo.resetPassword({
        siteId: this.params.siteId,
        poolName: this.params.poolName,
        user: this.selector,
      });
      return ok(undefined);
    } catch (error) {
      return err(errorMessageOf(error));
    }
  }
}

export class SiteUserPoolDeleteFuture extends Future<void, never> {
  constructor(
    private readonly params: SiteUserPoolFutureParams,
    private readonly selector: SiteUserSelector,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<void, string>> {
    try {
      await this.params.repo.delete({
        siteId: this.params.siteId,
        poolName: this.params.poolName,
        user: this.selector,
      });
      return ok(undefined);
    } catch (error) {
      return err(errorMessageOf(error));
    }
  }
}
