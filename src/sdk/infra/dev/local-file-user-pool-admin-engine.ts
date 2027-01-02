import { createHash, randomInt } from 'crypto';

import { type Option, type Result, err, none, ok, some } from '@/std';
import { SrpVerifierFactory } from '@/sdk/domain/entities/auth/srp-verifier-factory';
import { mapCognitoUserStatus } from '@/sdk/domain/entities/pool-user';
import { USER_LANGUAGE_ATTRIBUTE, userLanguageOf } from '@/sdk/domain/entities/user-language';
import {
  userPoolUsername,
  type WaldeUserPoolPasswordPolicy,
} from '@/sdk/domain/entities/user-pool';
import {
  USER_POOL_COGNITO_ATTRIBUTE_PREFIX,
  type UserPoolDefinition,
} from '@/sdk/domain/entities/user-pool-definition';
import {
  WaldeUserPoolEngineError,
  WaldeUserPoolUserError,
  type WaldeError,
} from '@/sdk/domain/errors';
import type {
  CreatePoolUserEngineInput,
  IUserPoolAdminEngine,
  ListPoolGroupUsersEngineInput,
  ListPoolUsersEngineInput,
  PoolUserGroupMembershipEngineInput,
  RawPoolUser,
  RawPoolUserPage,
  RawPoolUserSummary,
  UpdatePoolUserAttributesEngineInput,
  UserPoolAdminIdentity,
} from '@/sdk/domain/ports/out/user-pool-admin-engine';
import { WebCryptoSrpCrypto } from '@/sdk/infra/adapters/auth/web-crypto-srp-crypto';
import {
  LocalUserPoolStore,
  type LocalUserPoolPendingCode,
  type LocalUserPoolUserRecord,
} from './local-user-pool-store';

const MIN_TEMP_PASSWORD_LENGTH = 12;
const PASSWORD_RESET_CODE_TTL_MS = 60 * 60 * 1000;

const LOWERCASE_CHARS = 'abcdefghijkmnopqrstuvwxyz';
const UPPERCASE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const NUMBER_CHARS = '23456789';
const SYMBOL_CHARS = '!@#$%^&*-_+=';

/**
 * Output port for local-auth console lines emitted by
 * `LocalFileUserPoolAdminEngine` (temporary passwords and password reset codes).
 * Under `walde dev` this writes to stdout (which gains the `[api]` prefix);
 * under `walde user --local` the CLI presenter prints the lines unprefixed.
 */
export interface IUserPoolAdminLog {
  writeLine(line: string): void;
}

/**
 * Default log adapter writing directly to `console.log`.
 */
export class ConsoleUserPoolAdminLog implements IUserPoolAdminLog {
  writeLine(line: string): void {
    console.log(line);
  }
}

export interface LocalFileUserPoolAdminEngineParams {
  readonly store: LocalUserPoolStore;
  readonly log: IUserPoolAdminLog;
  readonly verifierFactory?: SrpVerifierFactory;
  readonly nowMs?: () => number;
}

/**
 * Generates a cryptographically secure temporary password of at least 12
 * characters (or `policy.minimumLength`, whichever is larger) containing at
 * least one character from every class the pool's password policy requires.
 */
export function generateTemporaryPassword(policy: WaldeUserPoolPasswordPolicy): string {
  const length = Math.max(MIN_TEMP_PASSWORD_LENGTH, policy.minimumLength);
  const requiredSets: string[] = [];
  if (policy.requireUppercase) {
    requiredSets.push(UPPERCASE_CHARS);
  }
  if (policy.requireLowercase) {
    requiredSets.push(LOWERCASE_CHARS);
  }
  if (policy.requireNumbers) {
    requiredSets.push(NUMBER_CHARS);
  }
  if (policy.requireSymbols) {
    requiredSets.push(SYMBOL_CHARS);
  }

  const alphabet =
    requiredSets.length > 0
      ? requiredSets.join('')
      : `${UPPERCASE_CHARS}${LOWERCASE_CHARS}${NUMBER_CHARS}`;

  const chars: string[] = [];
  for (const set of requiredSets) {
    chars.push(set[randomInt(0, set.length)]);
  }
  while (chars.length < length) {
    chars.push(alphabet[randomInt(0, alphabet.length)]);
  }

  // Fisher-Yates shuffle using crypto.randomInt.
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = randomInt(0, i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }

  return chars.join('');
}

function generateSixDigitCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function encodeCursor(offset: number): string {
  return Buffer.from(JSON.stringify({ o: offset }), 'utf8').toString('base64url');
}

function decodeCursor(cursor: string | undefined): number | null {
  if (cursor === undefined || cursor.length === 0) {
    return 0;
  }
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { o?: unknown };
    if (typeof parsed.o === 'number' && Number.isInteger(parsed.o) && parsed.o >= 0) {
      return parsed.o;
    }
    return null;
  } catch {
    return null;
  }
}

function recordToRawSummary(record: LocalUserPoolUserRecord): RawPoolUserSummary {
  const customAttributes: Record<string, string> = {};
  for (const [key, value] of Object.entries(record.attributes)) {
    if (key.startsWith(USER_POOL_COGNITO_ATTRIBUTE_PREFIX)) {
      customAttributes[key.slice(USER_POOL_COGNITO_ATTRIBUTE_PREFIX.length)] = value;
    }
  }
  return {
    id: record.sub,
    username: record.username,
    email: record.attributes.email ?? record.username,
    emailVerified: record.attributes.email_verified === 'true',
    name: record.attributes.name,
    language: userLanguageOf(record.attributes[USER_LANGUAGE_ATTRIBUTE]),
    status: mapCognitoUserStatus(record.status),
    enabled: record.enabled,
    attributes: customAttributes,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    // A local link is written as Cognito writes it: the `identities`
    // attribute, a JSON array string.
    identities: record.attributes.identities,
  };
}

function recordToRawUser(record: LocalUserPoolUserRecord): RawPoolUser {
  return {
    ...recordToRawSummary(record),
    groups: [...record.groups],
  };
}

function describeIdentity(identity: UserPoolAdminIdentity): string {
  return `${identity.by} "${identity.value}"`;
}

/**
 * Local file-backed implementation of `IUserPoolAdminEngine`, reading and
 * writing exclusively through Part 2's `LocalUserPoolStore` and deriving SRP
 * verifiers exclusively through Part 3's `SrpVerifierFactory`.
 */
export class LocalFileUserPoolAdminEngine implements IUserPoolAdminEngine {
  private readonly verifierFactory: SrpVerifierFactory;
  private readonly nowMs: () => number;

  constructor(private readonly params: LocalFileUserPoolAdminEngineParams) {
    this.verifierFactory =
      params.verifierFactory ?? new SrpVerifierFactory(new WebCryptoSrpCrypto());
    this.nowMs = params.nowMs ?? (() => Date.now());
  }

  private get definition(): UserPoolDefinition {
    return this.params.store.definition;
  }

  async getUser(identity: UserPoolAdminIdentity): Promise<Result<Option<RawPoolUser>, WaldeError>> {
    try {
      const found = await this.findRecord(identity);
      if (found.isNone()) {
        return ok(none());
      }
      return ok(some(recordToRawUser(found.value)));
    } catch (error) {
      return err(this.engineError('get', error));
    }
  }

  async listUsers(input: ListPoolUsersEngineInput): Promise<Result<RawPoolUserPage, WaldeError>> {
    try {
      const offset = decodeCursor(input.cursor);
      if (offset === null) {
        return err(
          new WaldeUserPoolEngineError(
            'InvalidParameterException',
            `User pool "${this.definition.name}": invalid pagination cursor.`,
            undefined,
            { pool: this.definition.name, operation: 'list' },
          ),
        );
      }
      const all = await this.params.store.listUsers();
      const limit = input.limit ?? 60;
      const slice = all.slice(offset, offset + limit);
      const nextOffset = offset + slice.length;
      const nextCursor = nextOffset < all.length ? encodeCursor(nextOffset) : '';
      return ok({
        items: slice.map(recordToRawSummary),
        nextCursor,
      });
    } catch (error) {
      return err(this.engineError('list', error));
    }
  }

  async listUsersInGroup(
    input: ListPoolGroupUsersEngineInput,
  ): Promise<Result<RawPoolUserPage, WaldeError>> {
    try {
      if (!this.hasGroup(input.groupName)) {
        return err(
          new WaldeUserPoolUserError(
            'group-not-found',
            `Group "${input.groupName}" does not exist in user pool "${this.definition.name}".`,
            { pool: this.definition.name, groupName: input.groupName },
          ),
        );
      }
      const offset = decodeCursor(input.cursor);
      if (offset === null) {
        return err(
          new WaldeUserPoolEngineError(
            'InvalidParameterException',
            `User pool "${this.definition.name}": invalid pagination cursor.`,
            undefined,
            { pool: this.definition.name, operation: 'group.users' },
          ),
        );
      }
      const all = (await this.params.store.listUsers()).filter((record) =>
        record.groups.includes(input.groupName),
      );
      const limit = input.limit ?? 60;
      const slice = all.slice(offset, offset + limit);
      const nextOffset = offset + slice.length;
      const nextCursor = nextOffset < all.length ? encodeCursor(nextOffset) : '';
      return ok({
        items: slice.map(recordToRawSummary),
        nextCursor,
      });
    } catch (error) {
      return err(this.engineError('group.users', error));
    }
  }

  async createUser(
    input: CreatePoolUserEngineInput,
  ): Promise<Result<RawPoolUserSummary, WaldeError>> {
    try {
      const metadata = await this.ensureMetadata();
      const lowerEmail = userPoolUsername(input.email);
      const existing = await this.params.store.findByEmail(lowerEmail);
      if (existing.isSome()) {
        return err(
          new WaldeUserPoolUserError(
            'user-exists',
            `User email "${lowerEmail}" already exists in user pool "${this.definition.name}".`,
            { pool: this.definition.name, email: lowerEmail },
          ),
        );
      }

      const tempPassword = generateTemporaryPassword(this.definition.passwordPolicy);
      const srp = await this.verifierFactory.create({
        userPoolId: metadata.userPoolId,
        userIdForSrp: lowerEmail,
        password: tempPassword,
      });

      const storedAttributes: Record<string, string> = {
        email: lowerEmail,
        email_verified: 'true',
      };
      if (input.name !== undefined) {
        storedAttributes['name'] = input.name;
      }
      if (input.language !== undefined) {
        storedAttributes[USER_LANGUAGE_ATTRIBUTE] = input.language;
      }
      for (const [attrName, attrValue] of Object.entries(input.attributes)) {
        storedAttributes[`${USER_POOL_COGNITO_ATTRIBUTE_PREFIX}${attrName}`] = attrValue;
      }

      const created = await this.params.store.createUser({
        email: lowerEmail,
        attributes: storedAttributes,
        status: 'FORCE_CHANGE_PASSWORD',
        enabled: true,
        groups: [],
        srp,
        codes: [],
        totp: { state: 'none', secret: '' },
        sessions: [],
      });

      this.params.log.writeLine(
        `Local auth (${this.definition.name}): temporary password for ${lowerEmail} is ${tempPassword}`,
      );

      return ok(recordToRawSummary(created));
    } catch (error) {
      return err(this.engineError('create', error));
    }
  }

  async updateUserAttributes(
    input: UpdatePoolUserAttributesEngineInput,
  ): Promise<Result<void, WaldeError>> {
    try {
      const found = await this.findRecord(input.identity);
      if (found.isNone()) {
        return err(this.notFound(input.identity));
      }
      const nextAttributes: Record<string, string> = { ...found.value.attributes };
      if (input.name !== undefined) {
        nextAttributes['name'] = input.name;
      }
      if (input.language !== undefined) {
        nextAttributes[USER_LANGUAGE_ATTRIBUTE] = input.language;
      }
      for (const [attrName, attrValue] of Object.entries(input.attributes)) {
        nextAttributes[`${USER_POOL_COGNITO_ATTRIBUTE_PREFIX}${attrName}`] = attrValue;
      }
      await this.params.store.saveUser({
        ...found.value,
        attributes: nextAttributes,
      });
      return ok(undefined);
    } catch (error) {
      return err(this.engineError('update', error));
    }
  }

  async addUserToGroup(
    input: PoolUserGroupMembershipEngineInput,
  ): Promise<Result<void, WaldeError>> {
    try {
      if (!this.hasGroup(input.groupName)) {
        return err(
          new WaldeUserPoolUserError(
            'group-not-found',
            `Group "${input.groupName}" does not exist in user pool "${this.definition.name}".`,
            { pool: this.definition.name, groupName: input.groupName },
          ),
        );
      }
      const found = await this.findRecord(input.identity);
      if (found.isNone()) {
        return err(this.notFound(input.identity));
      }
      if (found.value.groups.includes(input.groupName)) {
        return ok(undefined);
      }
      await this.params.store.saveUser({
        ...found.value,
        groups: [...found.value.groups, input.groupName],
      });
      return ok(undefined);
    } catch (error) {
      return err(this.engineError('group.add', error));
    }
  }

  async removeUserFromGroup(
    input: PoolUserGroupMembershipEngineInput,
  ): Promise<Result<void, WaldeError>> {
    try {
      const found = await this.findRecord(input.identity);
      if (found.isNone()) {
        return err(this.notFound(input.identity));
      }
      if (!found.value.groups.includes(input.groupName)) {
        return ok(undefined);
      }
      await this.params.store.saveUser({
        ...found.value,
        groups: found.value.groups.filter((g) => g !== input.groupName),
      });
      return ok(undefined);
    } catch (error) {
      return err(this.engineError('group.remove', error));
    }
  }

  async disableUser(identity: UserPoolAdminIdentity): Promise<Result<void, WaldeError>> {
    try {
      const found = await this.findRecord(identity);
      if (found.isNone()) {
        return err(this.notFound(identity));
      }
      await this.params.store.saveUser({
        ...found.value,
        enabled: false,
      });
      return ok(undefined);
    } catch (error) {
      return err(this.engineError('disable', error));
    }
  }

  async enableUser(identity: UserPoolAdminIdentity): Promise<Result<void, WaldeError>> {
    try {
      const found = await this.findRecord(identity);
      if (found.isNone()) {
        return err(this.notFound(identity));
      }
      await this.params.store.saveUser({
        ...found.value,
        enabled: true,
      });
      return ok(undefined);
    } catch (error) {
      return err(this.engineError('enable', error));
    }
  }

  async globalSignOut(identity: UserPoolAdminIdentity): Promise<Result<void, WaldeError>> {
    try {
      const found = await this.findRecord(identity);
      if (found.isNone()) {
        return err(this.notFound(identity));
      }
      await this.params.store.saveUser({
        ...found.value,
        sessions: [],
      });
      return ok(undefined);
    } catch (error) {
      return err(this.engineError('signOut', error));
    }
  }

  async resetPassword(identity: UserPoolAdminIdentity): Promise<Result<void, WaldeError>> {
    try {
      const found = await this.findRecord(identity);
      if (found.isNone()) {
        return err(this.notFound(identity));
      }
      const user = found.value;
      if (user.status !== 'CONFIRMED' && user.status !== 'RESET_REQUIRED') {
        return err(
          new WaldeUserPoolEngineError(
            'NotAuthorizedException',
            `User pool "${this.definition.name}": NotAuthorizedException — User password cannot be reset in the current state.`,
            undefined,
            { pool: this.definition.name, operation: 'resetPassword', status: user.status },
          ),
        );
      }
      if (user.attributes.email_verified !== 'true') {
        return err(
          new WaldeUserPoolEngineError(
            'InvalidParameterException',
            `User pool "${this.definition.name}": InvalidParameterException — Cannot reset password for the user as there is no registered/verified email or phone_number.`,
            undefined,
            { pool: this.definition.name, operation: 'resetPassword' },
          ),
        );
      }

      const code = generateSixDigitCode();
      const pendingCode: LocalUserPoolPendingCode = {
        purpose: 'reset-password',
        codeSha256: sha256Hex(code),
        expiresAt: new Date(this.nowMs() + PASSWORD_RESET_CODE_TTL_MS).toISOString(),
      };
      await this.params.store.saveUser({
        ...user,
        status: 'RESET_REQUIRED',
        codes: [
          ...user.codes.filter((entry) => entry.purpose !== 'reset-password'),
          pendingCode,
        ],
      });
      this.params.log.writeLine(
        `Local auth (${this.definition.name}): password reset code for ${user.username} is ${code}`,
      );
      return ok(undefined);
    } catch (error) {
      return err(this.engineError('resetPassword', error));
    }
  }

  async deleteUser(identity: UserPoolAdminIdentity): Promise<Result<void, WaldeError>> {
    try {
      const found = await this.findRecord(identity);
      if (found.isNone()) {
        return err(this.notFound(identity));
      }
      await this.params.store.deleteUser(found.value.sub);
      return ok(undefined);
    } catch (error) {
      return err(this.engineError('delete', error));
    }
  }

  private async ensureMetadata() {
    try {
      return await this.params.store.readMetadata();
    } catch {
      return await this.params.store.reconcile();
    }
  }

  private hasGroup(groupName: string): boolean {
    return this.definition.groups.some((group): boolean => group.name === groupName);
  }

  private async findRecord(
    identity: UserPoolAdminIdentity,
  ): Promise<Option<LocalUserPoolUserRecord>> {
    if (identity.by === 'email') {
      return await this.params.store.findByEmail(identity.value);
    }
    return await this.params.store.findBySub(identity.value);
  }

  private notFound(identity: UserPoolAdminIdentity): WaldeUserPoolUserError {
    return new WaldeUserPoolUserError(
      'user-not-found',
      `User ${describeIdentity(identity)} was not found in user pool "${this.definition.name}".`,
      { pool: this.definition.name, identity },
    );
  }

  private engineError(operation: string, error: unknown): WaldeUserPoolEngineError {
    const cause = error instanceof Error ? error : undefined;
    const errorName = cause?.name ?? 'LocalUserPoolError';
    const message = cause?.message ?? String(error);
    return new WaldeUserPoolEngineError(
      errorName,
      `User pool "${this.definition.name}": ${errorName} — ${message}`,
      cause,
      { pool: this.definition.name, operation },
    );
  }
}
