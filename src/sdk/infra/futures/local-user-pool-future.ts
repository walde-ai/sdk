import * as path from 'path';

import { Future, type Result, err, ok } from '@/std';
import {
  isValidUserPoolEmail,
  type UserPoolIdentity,
} from '@/sdk/domain/entities/pool-user';
import { WaldeUserPool, userPoolUsername } from '@/sdk/domain/entities/user-pool';
import {
  USER_POOL_COGNITO_ATTRIBUTE_PREFIX,
  UserPoolDefinition,
  type UserPoolAttributeSpec,
} from '@/sdk/domain/entities/user-pool-definition';
import {
  WaldeConfigurationError,
  WaldeValidationError,
  type WaldeError,
  toWaldeError,
} from '@/sdk/domain/errors';
import type { CheckAgents } from '@/sdk/domain/interactors/workspace/check-agents';
import { ReadCloudDescriptor } from '@/sdk/domain/interactors/cloud/read-cloud-descriptor';
import type {
  CloudUserPoolDescriptor,
  ICloudDescriptorRunner,
} from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import type {
  SiteUserCreateResult,
  SiteUserPage,
  SiteUserSelector,
  SiteUserSummary,
} from '@/sdk/domain/ports/out/site-user-pool-repository';
import type { RawPoolUserSummary } from '@/sdk/domain/ports/out/user-pool-admin-engine';
import { listPresetFiles, listUserPoolFiles } from '@/sdk/infra/adapters/cloud-source-files';
import {
  ConsoleUserPoolAdminLog,
  LocalFileUserPoolAdminEngine,
  type IUserPoolAdminLog,
} from '@/sdk/infra/dev/local-file-user-pool-admin-engine';
import { LOCAL_DEV_SERVER_PORT } from '@/sdk/infra/adapters/local-trigger-http-client';
import { businessNameOfPool, LocalSiteUserAccounts } from '@/sdk/infra/dev/local-site-user-accounts';
import { LocalUserPoolStore } from '@/sdk/infra/dev/local-user-pool-store';
import { SiteUserAccountsFuture } from './site-user-accounts-future';
import {
  assertDraftLanguage,
  changesOfDraft,
  draftWithGroups,
  draftWithProfile,
  EMPTY_SITE_USER_DRAFT,
  type SiteUserDraft,
  type SiteUserPoolProfileInput,
} from './site-user-draft';

export interface LocalUserPoolWorkspaceParams {
  /** Absolute path to the workspace root (contains `walde.json`). */
  readonly path: string;
  /** Kebab-case name of the user pool under `dev/cloud/src/user-pools/`. */
  readonly name: string;
  /** Optional log port receiving local-auth output lines. Defaults to console. */
  readonly log?: IUserPoolAdminLog;
  /** The port `walde dev` serves on, for the address of a link code: 3001 unless the developer started it elsewhere. */
  readonly port?: number;
}

interface LocalUserPoolContext {
  readonly params: LocalUserPoolWorkspaceParams;
  readonly runner: ICloudDescriptorRunner;
  readonly agents: Pick<CheckAgents, 'execute'>;
}

function descriptorToDefinition(pool: CloudUserPoolDescriptor): UserPoolDefinition {
  return new UserPoolDefinition({
    poolClass: WaldeUserPool,
    name: pool.name,
    selfSignUp: pool.selfSignUp,
    groups: pool.groups,
    attributes: pool.attributes.map((attr) => ({
      name: attr.name,
      cognitoName: `${USER_POOL_COGNITO_ATTRIBUTE_PREFIX}${attr.name}`,
      type: attr.type,
      required: attr.required,
    })),
    passwordPolicy: pool.passwordPolicy,
    mfa: pool.mfa,
    default: pool.default,
    terminationProtection: pool.terminationProtection,
    identityProviders: pool.identityProviders,
    oauthCallbackPath: pool.oauthCallbackPath,
  });
}

function rawToSiteUserSummary(raw: RawPoolUserSummary): SiteUserSummary {
  return Object.freeze({
    id: raw.id,
    username: raw.username,
    email: raw.email,
    emailVerified: raw.emailVerified,
    name: raw.name ?? '',
    language: raw.language ?? '',
    status: raw.status,
    enabled: raw.enabled,
    attributes: Object.freeze({ ...raw.attributes }),
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  });
}

function toSelector(identity: UserPoolIdentity): SiteUserSelector {
  if (typeof identity !== 'object' || identity === null || Array.isArray(identity)) {
    throw new WaldeValidationError(
      'user-pool/identity: User identity must be an object with "email" or "id".',
    );
  }
  const hasEmail = (identity as { email?: unknown }).email !== undefined;
  const hasId = (identity as { id?: unknown }).id !== undefined;
  if (hasEmail === hasId) {
    throw new WaldeValidationError(
      'user-pool/identity: User identity must specify exactly one of "email" or "id".',
    );
  }
  if (hasEmail) {
    return { by: 'email', value: String((identity as { email: string }).email) };
  }
  return { by: 'id', value: String((identity as { id: string }).id) };
}

function validateSelector(selector: SiteUserSelector, poolName: string): SiteUserSelector {
  if (selector.value.trim().length === 0) {
    throw new WaldeValidationError(
      `user-pool/identity: User selector "${selector.by}" for user pool "${poolName}" requires a non-empty value.`,
    );
  }
  if (selector.by === 'email') {
    if (!isValidUserPoolEmail(selector.value)) {
      throw new WaldeValidationError(
        `user-pool/identity: Invalid email "${selector.value}" for user pool "${poolName}"; an email must contain one "@" between non-empty parts.`,
      );
    }
    return { by: 'email', value: userPoolUsername(selector.value) };
  }
  return selector;
}

function validateGroup(definition: UserPoolDefinition, groupName: string): void {
  const declared = definition.groups.map((g) => g.name);
  if (groupName.length === 0 || !declared.includes(groupName)) {
    const list = declared.length > 0 ? declared.join(', ') : 'none';
    throw new WaldeValidationError(
      `user-pool/unknown-group: Group "${groupName}" does not exist on user pool "${definition.name}". Declared groups: ${list}.`,
    );
  }
}

function validateStringAttributes(
  definition: UserPoolDefinition,
  rawAttributes: Readonly<Record<string, string>>,
): Readonly<Record<string, string>> {
  const specsByName = new Map<string, UserPoolAttributeSpec>(
    definition.attributes.map((spec): [string, UserPoolAttributeSpec] => [spec.name, spec]),
  );
  const validated: Record<string, string> = {};

  for (const [name, value] of Object.entries(rawAttributes)) {
    const spec = specsByName.get(name);
    if (spec === undefined) {
      throw new WaldeValidationError(
        `user-pool/attribute: Unknown custom attribute "${name}" on user pool "${definition.name}".`,
      );
    }
    if (spec.type === 'number') {
      const parsed = value.trim().length > 0 ? Number(value) : Number.NaN;
      if (!Number.isFinite(parsed)) {
        throw new WaldeValidationError(
          `user-pool/attribute: Custom attribute "${name}" on user pool "${definition.name}" expects a finite number (received "${value}").`,
        );
      }
      validated[name] = String(parsed);
    } else if (spec.type === 'boolean') {
      if (value !== 'true' && value !== 'false') {
        throw new WaldeValidationError(
          `user-pool/attribute: Custom attribute "${name}" on user pool "${definition.name}" expects "true" or "false" (received "${value}").`,
        );
      }
      validated[name] = value;
    } else {
      validated[name] = value;
    }
  }

  for (const spec of definition.attributes) {
    if (spec.required && !Object.prototype.hasOwnProperty.call(validated, spec.name)) {
      throw new WaldeValidationError(
        `user-pool/attribute: Missing required custom attribute "${spec.name}" when inviting a user to user pool "${definition.name}".`,
      );
    }
  }

  return Object.freeze(validated);
}

async function openLocalPoolEngine(
  ctx: LocalUserPoolContext,
): Promise<
  Result<{ readonly definition: UserPoolDefinition; readonly store: LocalUserPoolStore; readonly engine: LocalFileUserPoolAdminEngine }, WaldeError>
> {
  try {
    const cloudDir = path.join(ctx.params.path, 'dev', 'cloud');
    const storesDirectory = path.join(cloudDir, 'src', 'stores');
    const userPoolsDirectory = path.join(cloudDir, 'src', 'user-pools');
    const userPoolFilePaths = await listUserPoolFiles(userPoolsDirectory);
    const presetFilePaths = await listPresetFiles(path.join(cloudDir, 'src', 'presets'));
    const descriptor = await new ReadCloudDescriptor(ctx.runner).execute({
      taskFilePaths: [],
      storeFilePaths: [],
      userPoolFilePaths,
      presetFilePaths,
      storesDirectoryPath: storesDirectory,
    });

    const poolDesc = descriptor.userPools.find((candidate) => candidate.name === ctx.params.name);
    if (poolDesc === undefined) {
      if (descriptor.userPools.length === 0) {
        return err(
          new WaldeConfigurationError(
            `user-pool/not-found: Workspace has no local user pools. Create one with "walde user-pool create", then run your command again.`,
          ),
        );
      }
      const names = descriptor.userPools.map((p) => p.name).join(', ');
      return err(
        new WaldeConfigurationError(
          `user-pool/not-found: Workspace has no local user pool named "${ctx.params.name}". Local user pools: ${names}.`,
        ),
      );
    }

    const definition = descriptorToDefinition(poolDesc);
    const poolDir = path.join(cloudDir, '.walde', 'user-pools', definition.name);
    const store = new LocalUserPoolStore(poolDir, definition);
    await store.reconcile();
    const engine = new LocalFileUserPoolAdminEngine({
      store,
      log: ctx.params.log ?? new ConsoleUserPoolAdminLog(),
    });
    return ok({ definition, store, engine });
  } catch (error) {
    return err(toWaldeError(error));
  }
}

/**
 * Local workspace chain returned by
 * `MakeWaldeWorkspace().localUserPool({ path, name, log })`. Drives
 * `LocalFileUserPoolAdminEngine` directly against `dev/cloud/.walde/user-pools/<name>/`
 * with no running `walde dev` and no login required.
 */
export class LocalUserPoolFuture extends Future<never, never> {
  private readonly ctx: LocalUserPoolContext;

  constructor(params: LocalUserPoolWorkspaceParams, runner: ICloudDescriptorRunner, agents: Pick<CheckAgents, 'execute'>) {
    super({ parent: undefined as never });
    if (!params.path || params.path.trim().length === 0) {
      throw new WaldeValidationError('Workspace path is required for local user pool operations.');
    }
    if (!params.name || params.name.trim().length === 0) {
      throw new WaldeValidationError('Pool name is required for local user pool operations.');
    }
    this.ctx = { params, runner, agents };
  }

  users(): LocalUserPoolUsersFuture {
    return new LocalUserPoolUsersFuture(this.ctx, '');
  }

  user(identity: UserPoolIdentity): LocalUserPoolUserFuture {
    return new LocalUserPoolUserFuture(this.ctx, toSelector(identity));
  }

  async resolve(): Promise<Result<never, WaldeError>> {
    return err(
      new WaldeValidationError(
        'Specify an operation on localUserPool(): .users() or .user(identity).',
      ),
    );
  }
}

export class LocalUserPoolUsersFuture extends Future<SiteUserPage, never> {
  constructor(
    private readonly ctx: LocalUserPoolContext,
    private readonly cursorValue: string,
  ) {
    super({ parent: undefined as never });
  }

  cursor(value: string): LocalUserPoolUsersFuture {
    return new LocalUserPoolUsersFuture(this.ctx, value);
  }

  async resolve(): Promise<Result<SiteUserPage, WaldeError>> {
    const opened = await openLocalPoolEngine(this.ctx);
    if (opened.isErr()) {
      return err(opened.error);
    }
    const pageResult = await opened.value.engine.listUsers({
      limit: 60,
      cursor: this.cursorValue.length > 0 ? this.cursorValue : undefined,
    });
    if (pageResult.isErr()) {
      return err(pageResult.error);
    }
    return ok({
      items: Object.freeze(pageResult.value.items.map(rawToSiteUserSummary)),
      nextCursor: pageResult.value.nextCursor,
    });
  }
}

export class LocalUserPoolUserFuture extends Future<never, never> {
  constructor(
    private readonly ctx: LocalUserPoolContext,
    private readonly selector: SiteUserSelector,
  ) {
    super({ parent: undefined as never });
  }

  profile(values: SiteUserPoolProfileInput): LocalUserPoolUserDraftFuture {
    return new LocalUserPoolUserDraftFuture(this.ctx, this.selector, draftWithProfile(EMPTY_SITE_USER_DRAFT, values));
  }

  groups(...names: string[]): LocalUserPoolUserDraftFuture {
    return new LocalUserPoolUserDraftFuture(this.ctx, this.selector, draftWithGroups(EMPTY_SITE_USER_DRAFT, names));
  }

  create(): LocalUserPoolCreateFuture {
    return new LocalUserPoolCreateFuture(this.ctx, this.selector, EMPTY_SITE_USER_DRAFT);
  }

  group(name: string): LocalUserPoolUserGroupFuture {
    return new LocalUserPoolUserGroupFuture(this.ctx, this.selector, name);
  }

  disable(): LocalUserPoolDisableFuture {
    return new LocalUserPoolDisableFuture(this.ctx, this.selector);
  }

  enable(): LocalUserPoolEnableFuture {
    return new LocalUserPoolEnableFuture(this.ctx, this.selector);
  }

  resetPassword(): LocalUserPoolResetPasswordFuture {
    return new LocalUserPoolResetPasswordFuture(this.ctx, this.selector);
  }

  delete(): LocalUserPoolDeleteFuture {
    return new LocalUserPoolDeleteFuture(this.ctx, this.selector);
  }

  /** The accounts that a page of `walde dev` links, which stands for a phone. */
  linkedAccounts(): SiteUserAccountsFuture {
    return new SiteUserAccountsFuture(async () => {
      const opened = await openLocalPoolEngine(this.ctx);
      if (opened.isErr()) {
        throw opened.error;
      }
      const { params: { path: targetPath, port = LOCAL_DEV_SERVER_PORT }, agents } = this.ctx;
      const { definition, store } = opened.value;
      return new LocalSiteUserAccounts({
        users: store,
        businessName: async (pool) => {
          const checked = await agents.execute({ targetPath });
          if (checked.isErr()) {
            throw checked.error;
          }
          return businessNameOfPool(checked.value.profiles, pool);
        },
        port,
        now: () => new Date(),
      }, validateSelector(this.selector, definition.name));
    });
  }

  async resolve(): Promise<Result<never, WaldeError>> {
    return err(
      new WaldeValidationError(
        'Specify a local user operation such as .create(), .profile(...).update(), .group(...), .disable(), .enable(), .resetPassword(), .delete(), or .linkedAccounts().',
      ),
    );
  }
}

export class LocalUserPoolUserDraftFuture extends Future<never, never> {
  constructor(
    private readonly ctx: LocalUserPoolContext,
    private readonly selector: SiteUserSelector,
    private readonly draft: SiteUserDraft,
  ) {
    super({ parent: undefined as never });
  }

  profile(values: SiteUserPoolProfileInput): LocalUserPoolUserDraftFuture {
    return new LocalUserPoolUserDraftFuture(this.ctx, this.selector, draftWithProfile(this.draft, values));
  }

  groups(...names: string[]): LocalUserPoolUserDraftFuture {
    return new LocalUserPoolUserDraftFuture(this.ctx, this.selector, draftWithGroups(this.draft, names));
  }

  create(): LocalUserPoolCreateFuture {
    return new LocalUserPoolCreateFuture(this.ctx, this.selector, this.draft);
  }

  /** Changes the name and the language of the user, and leaves alone what profile() did not name. */
  update(): LocalUserPoolUpdateFuture {
    return new LocalUserPoolUpdateFuture(this.ctx, this.selector, this.draft);
  }

  async resolve(): Promise<Result<never, WaldeError>> {
    return err(new WaldeValidationError('Call .create().resolve() or .update().resolve() on a local user draft.'));
  }
}

export class LocalUserPoolUserGroupFuture extends Future<never, never> {
  constructor(
    private readonly ctx: LocalUserPoolContext,
    private readonly selector: SiteUserSelector,
    private readonly groupName: string,
  ) {
    super({ parent: undefined as never });
  }

  add(): LocalUserPoolGroupAddFuture {
    return new LocalUserPoolGroupAddFuture(this.ctx, this.selector, this.groupName);
  }

  remove(): LocalUserPoolGroupRemoveFuture {
    return new LocalUserPoolGroupRemoveFuture(this.ctx, this.selector, this.groupName);
  }

  async resolve(): Promise<Result<never, WaldeError>> {
    return err(
      new WaldeValidationError('Call .add().resolve() or .remove().resolve() on a local user group.'),
    );
  }
}

export class LocalUserPoolCreateFuture extends Future<SiteUserCreateResult, never> {
  constructor(
    private readonly ctx: LocalUserPoolContext,
    private readonly selector: SiteUserSelector,
    private readonly draft: SiteUserDraft,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<SiteUserCreateResult, WaldeError>> {
    if (this.selector.by !== 'email') {
      return err(
        new WaldeValidationError('user-pool/identity: create() requires an email selector.'),
      );
    }
    const opened = await openLocalPoolEngine(this.ctx);
    if (opened.isErr()) {
      return err(opened.error);
    }
    const { definition, engine } = opened.value;

    try {
      const normalized = validateSelector(this.selector, definition.name);
      assertDraftLanguage(this.draft);
      const { groups, language, name = '' } = this.draft;
      const attributes = validateStringAttributes(definition, this.draft.attributes);
      const uniqueGroups = [...new Set(groups)];
      for (const groupName of uniqueGroups) {
        validateGroup(definition, groupName);
      }

      const created = await engine.createUser({
        email: normalized.value,
        name: name.length > 0 ? name : undefined,
        language,
        attributes,
      });
      if (created.isErr()) {
        return err(created.error);
      }

      for (const groupName of uniqueGroups) {
        const added = await engine.addUserToGroup({
          identity: { by: 'email', value: normalized.value },
          groupName,
        });
        if (added.isErr()) {
          return err(added.error);
        }
      }

      return ok({
        user: rawToSiteUserSummary(created.value),
        groups: Object.freeze(uniqueGroups),
      });
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}

export class LocalUserPoolUpdateFuture extends Future<void, never> {
  constructor(
    private readonly ctx: LocalUserPoolContext,
    private readonly selector: SiteUserSelector,
    private readonly draft: SiteUserDraft,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<void, WaldeError>> {
    const opened = await openLocalPoolEngine(this.ctx);
    if (opened.isErr()) {
      return err(opened.error);
    }
    const { definition, engine } = opened.value;
    try {
      const identity = validateSelector(this.selector, definition.name);
      const { language, name } = changesOfDraft(this.draft);
      return await engine.updateUserAttributes({ identity, name, language, attributes: {} });
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}

export class LocalUserPoolGroupAddFuture extends Future<void, never> {
  constructor(
    private readonly ctx: LocalUserPoolContext,
    private readonly selector: SiteUserSelector,
    private readonly groupName: string,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<void, WaldeError>> {
    const opened = await openLocalPoolEngine(this.ctx);
    if (opened.isErr()) {
      return err(opened.error);
    }
    const { definition, engine } = opened.value;
    try {
      const normalized = validateSelector(this.selector, definition.name);
      validateGroup(definition, this.groupName);
      return await engine.addUserToGroup({ identity: normalized, groupName: this.groupName });
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}

export class LocalUserPoolGroupRemoveFuture extends Future<void, never> {
  constructor(
    private readonly ctx: LocalUserPoolContext,
    private readonly selector: SiteUserSelector,
    private readonly groupName: string,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<void, WaldeError>> {
    const opened = await openLocalPoolEngine(this.ctx);
    if (opened.isErr()) {
      return err(opened.error);
    }
    const { definition, engine } = opened.value;
    try {
      const normalized = validateSelector(this.selector, definition.name);
      validateGroup(definition, this.groupName);
      return await engine.removeUserFromGroup({ identity: normalized, groupName: this.groupName });
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}

export class LocalUserPoolDisableFuture extends Future<void, never> {
  constructor(
    private readonly ctx: LocalUserPoolContext,
    private readonly selector: SiteUserSelector,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<void, WaldeError>> {
    const opened = await openLocalPoolEngine(this.ctx);
    if (opened.isErr()) {
      return err(opened.error);
    }
    try {
      const normalized = validateSelector(this.selector, opened.value.definition.name);
      return await opened.value.engine.disableUser(normalized);
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}

export class LocalUserPoolEnableFuture extends Future<void, never> {
  constructor(
    private readonly ctx: LocalUserPoolContext,
    private readonly selector: SiteUserSelector,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<void, WaldeError>> {
    const opened = await openLocalPoolEngine(this.ctx);
    if (opened.isErr()) {
      return err(opened.error);
    }
    try {
      const normalized = validateSelector(this.selector, opened.value.definition.name);
      return await opened.value.engine.enableUser(normalized);
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}

export class LocalUserPoolResetPasswordFuture extends Future<void, never> {
  constructor(
    private readonly ctx: LocalUserPoolContext,
    private readonly selector: SiteUserSelector,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<void, WaldeError>> {
    const opened = await openLocalPoolEngine(this.ctx);
    if (opened.isErr()) {
      return err(opened.error);
    }
    try {
      const normalized = validateSelector(this.selector, opened.value.definition.name);
      return await opened.value.engine.resetPassword(normalized);
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}

export class LocalUserPoolDeleteFuture extends Future<void, never> {
  constructor(
    private readonly ctx: LocalUserPoolContext,
    private readonly selector: SiteUserSelector,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<void, WaldeError>> {
    const opened = await openLocalPoolEngine(this.ctx);
    if (opened.isErr()) {
      return err(opened.error);
    }
    try {
      const normalized = validateSelector(this.selector, opened.value.definition.name);
      return await opened.value.engine.deleteUser(normalized);
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}
