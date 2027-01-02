import { randomBytes, randomUUID } from 'crypto';
import * as fs from 'fs/promises';
import * as path from 'path';

import { type Option, none, some } from '@/std';
import { kebabToPascal } from '@/sdk/domain/entities/resource-names';
import type { WaldeUserAttributeType } from '@/sdk/domain/entities/user-attribute';
import { userPoolUsername } from '@/sdk/domain/entities/user-pool';
import type { UserPoolDefinition } from '@/sdk/domain/entities/user-pool-definition';
import { WaldeConfigurationError, WaldeValidationError } from '@/sdk/domain/errors';

export const LOCAL_USER_POOL_API_VERSION = '2026-12-12' as const;

const CLIENT_ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
const CLIENT_ID_LENGTH = 26;
const SAFE_SUB_PATTERN = /^[A-Za-z0-9_-]+$/;

export interface LocalUserPoolGroupEntry {
  readonly name: string;
  readonly terminationProtection: boolean;
}

export interface LocalUserPoolAttributeEntry {
  readonly name: string;
  readonly type: WaldeUserAttributeType;
  readonly required: boolean;
}

/**
 * Persisted `pool.json` under `dev/cloud/.walde/user-pools/<name>/pool.json`.
 * Holds identity and reconciled settings; carries no signing keys (those live
 * in `auth/signing-keys.json` in Part 3).
 */
export interface LocalUserPoolMetadata {
  readonly apiVersion: '2026-12-12';
  readonly name: string;
  readonly userPoolId: string;
  readonly clientId: string;
  readonly groups: readonly LocalUserPoolGroupEntry[];
  readonly attributes: readonly LocalUserPoolAttributeEntry[];
}

export type LocalUserPoolUserStatus =
  | 'UNCONFIRMED'
  | 'CONFIRMED'
  | 'FORCE_CHANGE_PASSWORD'
  | 'RESET_REQUIRED';

export interface LocalUserPoolPendingCode {
  readonly purpose: 'confirm-sign-up' | 'reset-password' | 'verify-email';
  readonly codeSha256: string;
  readonly expiresAt: string;
}

export interface LocalUserPoolTotp {
  readonly state: 'none' | 'pending' | 'active';
  readonly secret: string;
}

export interface LocalUserPoolSession {
  readonly id: string;
  readonly refreshTokenSha256: string;
  readonly issuedAt: string;
  readonly expiresAt: string;
}

/**
 * Persisted user record at `dev/cloud/.walde/user-pools/<name>/users/<sub>.json`.
 */
export interface LocalUserPoolUserRecord {
  readonly apiVersion: '2026-12-12';
  readonly sub: string;
  readonly username: string;
  readonly attributes: Readonly<Record<string, string>>;
  readonly status: LocalUserPoolUserStatus;
  readonly enabled: boolean;
  readonly groups: readonly string[];
  readonly srp: { readonly salt: string; readonly verifier: string };
  readonly codes: readonly LocalUserPoolPendingCode[];
  readonly totp: LocalUserPoolTotp;
  readonly sessions: readonly LocalUserPoolSession[];
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CreateLocalUserInput {
  readonly sub?: string;
  readonly email: string;
  readonly attributes: Readonly<Record<string, string>>;
  readonly status: LocalUserPoolUserStatus;
  readonly enabled: boolean;
  readonly groups: readonly string[];
  readonly srp: { readonly salt: string; readonly verifier: string };
  readonly codes: readonly LocalUserPoolPendingCode[];
  readonly totp: LocalUserPoolTotp;
  readonly sessions: readonly LocalUserPoolSession[];
}

function generateLocalClientId(): string {
  const bytes = randomBytes(CLIENT_ID_LENGTH);
  let value = '';
  for (let i = 0; i < CLIENT_ID_LENGTH; i += 1) {
    value += CLIENT_ID_ALPHABET[bytes[i] % CLIENT_ID_ALPHABET.length];
  }
  return value;
}

/** Whether a file or a folder is not there. */
export function isMissing(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'ENOENT';
}

/** Writes a JSON file so that a reader sees the old text or the new one, and never a part. */
export async function writeJsonAtomic(filePath: string, data: unknown): Promise<void> {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  const tmpPath = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${randomUUID()}.tmp`);
  try {
    await fs.writeFile(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
    await fs.rename(tmpPath, filePath);
  } catch (error) {
    await fs.unlink(tmpPath).catch(() => undefined);
    throw error;
  }
}

function cleanAttributes(attributes: Readonly<Record<string, string>>): Readonly<Record<string, string>> {
  const cleaned: Record<string, string> = {};
  for (const key of Object.keys(attributes).sort()) {
    const value = attributes[key];
    if (typeof value === 'string') {
      cleaned[key] = value;
    }
  }
  return cleaned;
}

/**
 * File-backed storage for one local user pool under
 * `dev/cloud/.walde/user-pools/<name>/`. Owns `pool.json`, `users/<sub>.json`,
 * and creates the reserved `auth/` directory for Part 3.
 */
export class LocalUserPoolStore {
  constructor(
    public readonly poolDirectory: string,
    public readonly definition: UserPoolDefinition,
  ) {}

  get poolFilePath(): string {
    return path.join(this.poolDirectory, 'pool.json');
  }

  get usersDirectory(): string {
    return path.join(this.poolDirectory, 'users');
  }

  get authDirectory(): string {
    return path.join(this.poolDirectory, 'auth');
  }

  /**
   * Initializes or reconciles `pool.json` against `definition`. Refuses
   * incompatible schema/group changes with a message naming the pool, the rule,
   * and the reset command (`delete dev/cloud/.walde/user-pools/<name> to start
   * the local pool over`). Drops undeclared unprotected groups and prunes
   * their memberships from every local user file.
   */
  async reconcile(): Promise<LocalUserPoolMetadata> {
    await fs.mkdir(this.usersDirectory, { recursive: true });
    await fs.mkdir(this.authDirectory, { recursive: true });

    const declaredGroups: LocalUserPoolGroupEntry[] = this.definition.groups.map((group) => ({
      name: group.name,
      terminationProtection: group.terminationProtection,
    }));
    const declaredAttributes: LocalUserPoolAttributeEntry[] = this.definition.attributes.map((attr) => ({
      name: attr.name,
      type: attr.type,
      required: attr.required,
    }));

    const existing = await this.readMetadataIfPresent();
    if (existing === null) {
      const created: LocalUserPoolMetadata = {
        apiVersion: LOCAL_USER_POOL_API_VERSION,
        name: this.definition.name,
        userPoolId: `local_${kebabToPascal(this.definition.name)}`,
        clientId: generateLocalClientId(),
        groups: declaredGroups,
        attributes: declaredAttributes,
      };
      await writeJsonAtomic(this.poolFilePath, created);
      return created;
    }

    const resetHint = `delete dev/cloud/.walde/user-pools/${this.definition.name} to start the local pool over`;
    const declaredAttrsByName = new Map(declaredAttributes.map((attr) => [attr.name, attr]));
    const existingAttrsByName = new Map(existing.attributes.map((attr) => [attr.name, attr]));

    for (const storedAttr of existing.attributes) {
      const declared = declaredAttrsByName.get(storedAttr.name);
      if (declared === undefined) {
        throw new WaldeConfigurationError(
          `Local user pool "${this.definition.name}" cannot remove attribute "${storedAttr.name}": Cognito attributes are permanent (${resetHint}).`,
          { pool: this.definition.name, attribute: storedAttr.name },
        );
      }
      if (declared.type !== storedAttr.type) {
        throw new WaldeConfigurationError(
          `Local user pool "${this.definition.name}" cannot change attribute "${storedAttr.name}" from "${storedAttr.type}" to "${declared.type}": Cognito attributes cannot be retyped (${resetHint}).`,
          { pool: this.definition.name, attribute: storedAttr.name },
        );
      }
    }

    for (const declaredAttr of declaredAttributes) {
      if (!declaredAttr.required) {
        continue;
      }
      const stored = existingAttrsByName.get(declaredAttr.name);
      if (stored === undefined || !stored.required) {
        throw new WaldeConfigurationError(
          `Local user pool "${this.definition.name}" already exists, so attribute "${declaredAttr.name}" cannot be added as required or made required: existing users have no value for it (${resetHint}).`,
          { pool: this.definition.name, attribute: declaredAttr.name },
        );
      }
    }

    const declaredGroupNames = new Set(declaredGroups.map((group) => group.name));
    const removedUnprotectedGroups: string[] = [];
    for (const storedGroup of existing.groups) {
      if (!declaredGroupNames.has(storedGroup.name)) {
        if (storedGroup.terminationProtection) {
          throw new WaldeConfigurationError(
            `Group "${storedGroup.name}" of local user pool "${this.definition.name}" has termination protection enabled and cannot be removed (${resetHint}).`,
            { pool: this.definition.name, group: storedGroup.name },
          );
        }
        removedUnprotectedGroups.push(storedGroup.name);
      }
    }

    if (removedUnprotectedGroups.length > 0) {
      const dropped = new Set(removedUnprotectedGroups);
      const users = await this.listUsers();
      for (const user of users) {
        const remainingGroups = user.groups.filter((groupName) => !dropped.has(groupName));
        if (remainingGroups.length !== user.groups.length) {
          await writeJsonAtomic(this.userFilePath(user.sub), {
            ...user,
            groups: remainingGroups,
            updatedAt: new Date().toISOString(),
          });
        }
      }
    }

    const reconciled: LocalUserPoolMetadata = {
      apiVersion: LOCAL_USER_POOL_API_VERSION,
      name: this.definition.name,
      userPoolId: existing.userPoolId,
      clientId: existing.clientId,
      groups: declaredGroups,
      attributes: declaredAttributes,
    };
    await writeJsonAtomic(this.poolFilePath, reconciled);
    return reconciled;
  }

  async readMetadata(): Promise<LocalUserPoolMetadata> {
    const metadata = await this.readMetadataIfPresent();
    if (metadata === null) {
      throw new WaldeConfigurationError(
        `Local user pool "${this.definition.name}" has not been initialized at ${this.poolFilePath}.`,
        { pool: this.definition.name, poolFilePath: this.poolFilePath },
      );
    }
    return metadata;
  }

  async listUsers(): Promise<LocalUserPoolUserRecord[]> {
    let entries;
    try {
      entries = await fs.readdir(this.usersDirectory, { withFileTypes: true });
    } catch (error) {
      if (isMissing(error)) {
        return [];
      }
      throw error;
    }

    const users: LocalUserPoolUserRecord[] = [];
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.json') || entry.name.startsWith('.')) {
        continue;
      }
      const raw = await fs.readFile(path.join(this.usersDirectory, entry.name), 'utf8');
      users.push(JSON.parse(raw) as LocalUserPoolUserRecord);
    }
    return users.sort(
      (left, right) => left.createdAt.localeCompare(right.createdAt) || left.sub.localeCompare(right.sub),
    );
  }

  async findBySub(sub: string): Promise<Option<LocalUserPoolUserRecord>> {
    if (!SAFE_SUB_PATTERN.test(sub)) {
      return none();
    }
    try {
      const raw = await fs.readFile(this.userFilePath(sub), 'utf8');
      return some(JSON.parse(raw) as LocalUserPoolUserRecord);
    } catch (error) {
      if (isMissing(error)) {
        return none();
      }
      throw error;
    }
  }

  async findByEmail(email: string): Promise<Option<LocalUserPoolUserRecord>> {
    const targetUsername = userPoolUsername(email);
    const users = await this.listUsers();
    const match = users.find((user) => user.username === targetUsername);
    return match !== undefined ? some(match) : none();
  }

  async createUser(input: CreateLocalUserInput): Promise<LocalUserPoolUserRecord> {
    const username = userPoolUsername(input.email);
    const existing = await this.findByEmail(input.email);
    if (existing.isSome()) {
      throw new WaldeValidationError(
        `A user with email "${input.email}" already exists in user pool "${this.definition.name}".`,
        { pool: this.definition.name, username },
      );
    }

    const sub = input.sub ?? randomUUID();
    if (!SAFE_SUB_PATTERN.test(sub)) {
      throw new WaldeValidationError(`Invalid user sub "${sub}".`, { sub });
    }
    const now = new Date().toISOString();
    const attributes = cleanAttributes({
      ...input.attributes,
      email: input.attributes.email ?? input.email,
    });
    const record: LocalUserPoolUserRecord = {
      apiVersion: LOCAL_USER_POOL_API_VERSION,
      sub,
      username,
      attributes,
      status: input.status,
      enabled: input.enabled,
      groups: [...new Set(input.groups)].sort(),
      srp: { salt: input.srp.salt, verifier: input.srp.verifier },
      codes: input.codes.map((code) => ({ ...code })),
      totp: { state: input.totp.state, secret: input.totp.secret },
      sessions: input.sessions.map((session) => ({ ...session })),
      createdAt: now,
      updatedAt: now,
    };

    await writeJsonAtomic(this.userFilePath(sub), record);
    return record;
  }

  async saveUser(user: LocalUserPoolUserRecord): Promise<LocalUserPoolUserRecord> {
    if (!SAFE_SUB_PATTERN.test(user.sub)) {
      throw new WaldeValidationError(`Invalid user sub "${user.sub}".`, { sub: user.sub });
    }
    const existingOpt = await this.findBySub(user.sub);
    if (existingOpt.isSome()) {
      const existing = existingOpt.value;
      if (user.username !== existing.username) {
        throw new WaldeValidationError(
          `Cannot change username of user "${existing.sub}" in user pool "${this.definition.name}".`,
          { pool: this.definition.name, sub: existing.sub },
        );
      }
      if (user.attributes.email !== existing.attributes.email) {
        throw new WaldeValidationError(
          `Cannot change immutable attribute "email" of user "${existing.sub}" in user pool "${this.definition.name}".`,
          { pool: this.definition.name, sub: existing.sub },
        );
      }
    }
    const updated: LocalUserPoolUserRecord = {
      ...user,
      apiVersion: LOCAL_USER_POOL_API_VERSION,
      attributes: cleanAttributes(user.attributes),
      groups: [...new Set(user.groups)].sort(),
      updatedAt: new Date().toISOString(),
    };
    await writeJsonAtomic(this.userFilePath(updated.sub), updated);
    return updated;
  }

  async deleteUser(sub: string): Promise<boolean> {
    if (!SAFE_SUB_PATTERN.test(sub)) {
      return false;
    }
    try {
      await fs.unlink(this.userFilePath(sub));
      return true;
    } catch (error) {
      if (isMissing(error)) {
        return false;
      }
      throw error;
    }
  }

  private userFilePath(sub: string): string {
    return path.join(this.usersDirectory, `${sub}.json`);
  }

  private async readMetadataIfPresent(): Promise<LocalUserPoolMetadata | null> {
    try {
      const raw = await fs.readFile(this.poolFilePath, 'utf8');
      return JSON.parse(raw) as LocalUserPoolMetadata;
    } catch (error) {
      if (isMissing(error)) {
        return null;
      }
      throw error;
    }
  }
}
