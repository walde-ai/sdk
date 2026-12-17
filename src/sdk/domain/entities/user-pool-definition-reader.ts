import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { ENVIRONMENT_NAME_PATTERN, RESERVED_ENVIRONMENT_PREFIXES } from './environment';
import { isWaldeIdentityProvider, type WaldeIdentityProviderSpec } from './identity-provider';
import { RESOURCE_NAME_PATTERN, kebabToPascal, pascalToKebab } from './resource-names';
import { isWaldeUserAttributeDefinition } from './user-attribute';
import { isWaldeUserGroupDefinition } from './user-group';
import {
  WaldeUserPool,
  type WaldeUserPoolClass,
  type WaldeUserPoolMfa,
  type WaldeUserPoolPasswordPolicy,
} from './user-pool';
import {
  USER_POOL_ATTRIBUTE_NAME_PATTERN,
  USER_POOL_COGNITO_ATTRIBUTE_PREFIX,
  USER_POOL_GROUP_NAME_PATTERN,
  USER_POOL_MAX_ATTRIBUTES,
  USER_POOL_MAX_COUNT,
  USER_POOL_MAX_GROUPS,
  USER_POOL_PASSWORD_MAX_LENGTH,
  USER_POOL_PASSWORD_MIN_LENGTH,
  UserPoolDefinition,
  type UserPoolAttributeSpec,
  type UserPoolGroupSpec,
} from './user-pool-definition';

const USER_POOL_FILE_EXTENSION = '.ts';
const USER_POOL_CLASS_SUFFIX = 'UserPool';

const VALID_MFA_MODES: ReadonlySet<string> = new Set([
  WaldeUserPool.MFA_OFF,
  WaldeUserPool.MFA_OPTIONAL,
  WaldeUserPool.MFA_REQUIRED,
]);

const PASSWORD_POLICY_KEYS: ReadonlySet<string> = new Set([
  'minimumLength',
  'requireUppercase',
  'requireLowercase',
  'requireNumbers',
  'requireSymbols',
]);

const USER_POOL_FILE_RULES: Readonly<Record<number, string>> = Object.freeze({
  1: 'export exactly one class that extends WaldeUserPool, by name and never as the default export (the file may also export constants and types)',
  2: 'name the class that extends WaldeUserPool as the PascalCase form of the file name followed by "UserPool"',
  3: 'declare selfSignUp, default and terminationProtection as booleans',
  4: 'declare groups as a plain object of at most 100 entries whose keys match /^[a-z][a-z0-9_-]{0,63}$/ and whose values are built with WaldeUserGroup.group()',
  5: 'declare attributes as a plain object of at most 50 entries whose keys match /^[A-Za-z][A-Za-z0-9]{0,19}$/ and whose values are built with WaldeUserAttribute.string(), .number() or .boolean()',
  6: 'declare passwordPolicy as an object with exactly minimumLength (integer from 8 to 99), requireUppercase, requireLowercase, requireNumbers and requireSymbols (booleans)',
  7: 'declare mfa as WaldeUserPool.MFA_OFF, WaldeUserPool.MFA_OPTIONAL or WaldeUserPool.MFA_REQUIRED',
  8: 'declare no required custom attribute when selfSignUp is enabled',
  9: 'declare identityProviders as an array of providers built with WaldeIdentityProvider.google(), at most one per kind, whose clientIdVariable and clientSecretSecret are environment entry names (2 to 64 characters matching /^[A-Z][A-Z0-9_]{1,63}$/, not starting with WALDE_, AWS_ or LAMBDA_) and differ',
  10: 'declare oauthCallbackPath as a path that starts with "/", contains no "?" or "#", and does not start with "/_walde/"',
  11: 'enable selfSignUp when it declares an identity provider',
});

type ReportViolation = (rule: number, detail: string) => WaldeConfigurationError;

interface UserPoolSettings {
  readonly selfSignUp: boolean;
  readonly groups: readonly UserPoolGroupSpec[];
  readonly attributes: readonly UserPoolAttributeSpec[];
  readonly passwordPolicy: WaldeUserPoolPasswordPolicy;
  readonly mfa: WaldeUserPoolMfa;
  readonly default: boolean;
  readonly terminationProtection: boolean;
  readonly identityProviders: readonly WaldeIdentityProviderSpec[];
  readonly oauthCallbackPath: string;
}

export function isWaldeUserPoolClass(value: unknown): value is WaldeUserPoolClass {
  return (
    typeof value === 'function' &&
    value !== WaldeUserPool &&
    (value as { prototype?: unknown }).prototype instanceof WaldeUserPool
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function describeValue(value: unknown): string {
  if (typeof value === 'function') {
    return `the class or function "${value.name || '(anonymous)'}"`;
  }
  if (value === null) {
    return 'null';
  }
  return Array.isArray(value) ? 'an array' : typeof value;
}

function nameViolation(filePath: string, detail: string): WaldeConfigurationError {
  return new WaldeConfigurationError(
    `User pool file "${filePath}" breaks the user pool name rule: a user pool is named by its file, "<name>.ts", where <name> is one to sixty lowercase letters, digits or dashes and never starts or ends with a dash. ${detail}`,
    { filePath },
  );
}

function fileViolation(filePath: string): ReportViolation {
  return (rule, detail): WaldeConfigurationError =>
    new WaldeConfigurationError(
      `User pool file "${filePath}" breaks rule ${rule}: a user pool file must ${USER_POOL_FILE_RULES[rule]}. ${detail}`,
      { filePath, rule },
    );
}

function classViolation(poolClass: WaldeUserPoolClass): ReportViolation {
  return (rule, detail): WaldeConfigurationError =>
    new WaldeConfigurationError(
      `User pool class "${poolClass.name}" breaks rule ${rule}: a user pool must ${USER_POOL_FILE_RULES[rule]}. ${detail}`,
      { poolClass: poolClass.name, rule },
    );
}

function readGroups(raw: unknown, report: ReportViolation): readonly UserPoolGroupSpec[] {
  if (!isPlainObject(raw)) {
    throw report(4, `Received ${describeValue(raw)} for groups.`);
  }
  const entries = Object.entries(raw);
  if (entries.length > USER_POOL_MAX_GROUPS) {
    throw report(
      4,
      `Found ${entries.length} groups; a user pool declares at most ${USER_POOL_MAX_GROUPS}.`,
    );
  }
  const groups: UserPoolGroupSpec[] = [];
  for (const [name, descriptor] of entries) {
    if (!USER_POOL_GROUP_NAME_PATTERN.test(name)) {
      throw report(
        4,
        `Group name "${name}" does not match /^[a-z][a-z0-9_-]{0,63}$/.`,
      );
    }
    if (!isWaldeUserGroupDefinition(descriptor)) {
      throw report(
        4,
        `Group "${name}" must be built with WaldeUserGroup.group() (received ${describeValue(descriptor)}).`,
      );
    }
    groups.push({ name, terminationProtection: descriptor.terminationProtection });
  }
  return groups.sort((left, right) => left.name.localeCompare(right.name));
}

function readAttributes(raw: unknown, report: ReportViolation): readonly UserPoolAttributeSpec[] {
  if (!isPlainObject(raw)) {
    throw report(5, `Received ${describeValue(raw)} for attributes.`);
  }
  const entries = Object.entries(raw);
  if (entries.length > USER_POOL_MAX_ATTRIBUTES) {
    throw report(
      5,
      `Found ${entries.length} attributes; a user pool declares at most ${USER_POOL_MAX_ATTRIBUTES}.`,
    );
  }
  const attributes: UserPoolAttributeSpec[] = [];
  for (const [name, descriptor] of entries) {
    if (!USER_POOL_ATTRIBUTE_NAME_PATTERN.test(name)) {
      throw report(
        5,
        `Attribute name "${name}" does not match /^[A-Za-z][A-Za-z0-9]{0,19}$/.`,
      );
    }
    if (!isWaldeUserAttributeDefinition(descriptor)) {
      throw report(
        5,
        `Attribute "${name}" must be built with WaldeUserAttribute.string(), .number() or .boolean() (received ${describeValue(descriptor)}).`,
      );
    }
    attributes.push({
      name,
      cognitoName: `${USER_POOL_COGNITO_ATTRIBUTE_PREFIX}${name}`,
      type: descriptor.type,
      required: descriptor.required,
    });
  }
  return attributes.sort((left, right) => left.name.localeCompare(right.name));
}

function readPasswordPolicy(raw: unknown, report: ReportViolation): WaldeUserPoolPasswordPolicy {
  if (!isPlainObject(raw)) {
    throw report(6, `Received ${describeValue(raw)} for passwordPolicy.`);
  }
  const keys = Object.keys(raw);
  const unknownKeys = keys.filter((key) => !PASSWORD_POLICY_KEYS.has(key));
  if (unknownKeys.length > 0) {
    throw report(6, `Unexpected passwordPolicy member(s): ${unknownKeys.join(', ')}.`);
  }
  const missingKeys = [...PASSWORD_POLICY_KEYS].filter((key) => !Object.prototype.hasOwnProperty.call(raw, key));
  if (missingKeys.length > 0) {
    throw report(6, `Missing passwordPolicy member(s): ${missingKeys.join(', ')}.`);
  }
  const minimumLength = raw.minimumLength;
  if (
    typeof minimumLength !== 'number' ||
    !Number.isInteger(minimumLength) ||
    minimumLength < USER_POOL_PASSWORD_MIN_LENGTH ||
    minimumLength > USER_POOL_PASSWORD_MAX_LENGTH
  ) {
    throw report(
      6,
      `passwordPolicy.minimumLength must be an integer from ${USER_POOL_PASSWORD_MIN_LENGTH} to ${USER_POOL_PASSWORD_MAX_LENGTH}.`,
    );
  }
  for (const field of ['requireUppercase', 'requireLowercase', 'requireNumbers', 'requireSymbols'] as const) {
    if (typeof raw[field] !== 'boolean') {
      throw report(6, `passwordPolicy.${field} must be a boolean; received ${describeValue(raw[field])}.`);
    }
  }
  return {
    minimumLength,
    requireUppercase: raw.requireUppercase as boolean,
    requireLowercase: raw.requireLowercase as boolean,
    requireNumbers: raw.requireNumbers as boolean,
    requireSymbols: raw.requireSymbols as boolean,
  };
}

function isValidEnvironmentName(name: unknown): name is string {
  return (
    typeof name === 'string' &&
    ENVIRONMENT_NAME_PATTERN.test(name) &&
    !RESERVED_ENVIRONMENT_PREFIXES.some((prefix) => name.startsWith(prefix))
  );
}

function readIdentityProviders(
  raw: unknown,
  report: ReportViolation,
): readonly WaldeIdentityProviderSpec[] {
  if (!Array.isArray(raw)) {
    throw report(9, `Received ${describeValue(raw)} for identityProviders.`);
  }
  const providers: WaldeIdentityProviderSpec[] = [];
  const kinds = new Set<string>();
  raw.forEach((provider: unknown, index: number): void => {
    if (!isWaldeIdentityProvider(provider)) {
      throw report(
        9,
        `identityProviders[${index}] must be built with WaldeIdentityProvider.google() (received ${describeValue(provider)}).`,
      );
    }
    if (kinds.has(provider.kind)) {
      throw report(9, `identityProviders declares the "${provider.kind}" provider twice.`);
    }
    kinds.add(provider.kind);
    for (const field of ['clientIdVariable', 'clientSecretSecret'] as const) {
      if (!isValidEnvironmentName(provider[field])) {
        throw report(
          9,
          `identityProviders[${index}].${field} "${String(provider[field])}" is not a valid environment entry name.`,
        );
      }
    }
    if (provider.clientIdVariable === provider.clientSecretSecret) {
      throw report(
        9,
        `identityProviders[${index}] names "${provider.clientIdVariable}" as both its variable and its secret.`,
      );
    }
    providers.push({
      kind: provider.kind,
      clientIdVariable: provider.clientIdVariable,
      clientSecretSecret: provider.clientSecretSecret,
    });
  });
  return providers;
}

function readOauthCallbackPath(raw: unknown, report: ReportViolation): string {
  if (typeof raw !== 'string') {
    throw report(10, `oauthCallbackPath is ${describeValue(raw)}.`);
  }
  if (!raw.startsWith('/') || raw.includes('?') || raw.includes('#') || raw.startsWith('/_walde/')) {
    throw report(10, `oauthCallbackPath is "${raw}".`);
  }
  return raw;
}

function readSettings(
  poolClass: WaldeUserPoolClass,
  subject: string,
  report: ReportViolation,
): UserPoolSettings {
  const settings = poolClass as unknown as Record<string, unknown>;

  if (typeof settings.selfSignUp !== 'boolean') {
    throw report(3, `selfSignUp is ${describeValue(settings.selfSignUp)}.`);
  }
  if (typeof settings.default !== 'boolean') {
    throw report(3, `default is ${describeValue(settings.default)}.`);
  }
  if (typeof settings.terminationProtection !== 'boolean') {
    throw report(3, `terminationProtection is ${describeValue(settings.terminationProtection)}.`);
  }

  const groups = readGroups(settings.groups, report);
  const attributes = readAttributes(settings.attributes, report);
  const passwordPolicy = readPasswordPolicy(settings.passwordPolicy, report);

  const mfa = settings.mfa;
  if (typeof mfa !== 'string' || !VALID_MFA_MODES.has(mfa)) {
    throw report(7, `mfa is ${describeValue(mfa)}.`);
  }

  if (settings.selfSignUp === true) {
    const firstRequired = attributes.find((attribute) => attribute.required);
    if (firstRequired !== undefined) {
      throw new WaldeConfigurationError(
        `${subject}: a pool with self sign-up enabled cannot declare the required attribute '${firstRequired.name}', because users who sign up cannot set custom attributes. Declare it with .optional(), or disable self sign-up.`,
        { subject, rule: 8, attribute: firstRequired.name },
      );
    }
  }

  const identityProviders = readIdentityProviders(settings.identityProviders, report);
  const oauthCallbackPath = readOauthCallbackPath(settings.oauthCallbackPath, report);
  if (identityProviders.length > 0 && settings.selfSignUp !== true) {
    throw report(
      11,
      `The pool declares the identity provider "${identityProviders[0].kind}" with selfSignUp false; set selfSignUp to true.`,
    );
  }

  return {
    selfSignUp: settings.selfSignUp,
    groups,
    attributes,
    passwordPolicy,
    mfa: mfa as WaldeUserPoolMfa,
    default: settings.default,
    terminationProtection: settings.terminationProtection,
    identityProviders,
    oauthCallbackPath,
  };
}

function poolNameFromFilePath(filePath: string): string {
  const fileName = filePath.split(/[\\/]/).pop() ?? '';
  if (!fileName.endsWith(USER_POOL_FILE_EXTENSION)) {
    throw nameViolation(
      filePath,
      `The file "${fileName}" is not a TypeScript file ("${USER_POOL_FILE_EXTENSION}").`,
    );
  }
  const poolName = fileName.slice(0, -USER_POOL_FILE_EXTENSION.length);
  if (!RESOURCE_NAME_PATTERN.test(poolName)) {
    throw nameViolation(filePath, `The file name "${fileName}" does not match the pattern.`);
  }
  return poolName;
}

function poolNameFromClassName(poolClass: WaldeUserPoolClass): string {
  const className = poolClass.name;
  if (!className.endsWith(USER_POOL_CLASS_SUFFIX) || className.length <= USER_POOL_CLASS_SUFFIX.length) {
    throw new WaldeConfigurationError(
      `User pool class must end with "${USER_POOL_CLASS_SUFFIX}", the PascalCase form of the pool name followed by "${USER_POOL_CLASS_SUFFIX}"; received "${className || '(anonymous)'}".`,
      { poolClass: className },
    );
  }
  const poolName = pascalToKebab(className.slice(0, -USER_POOL_CLASS_SUFFIX.length));
  if (!RESOURCE_NAME_PATTERN.test(poolName)) {
    throw new WaldeConfigurationError(
      `Cannot derive a user pool name from class "${className}": "${poolName}" is not one to sixty lowercase letters, digits or dashes that never start or end with a dash.`,
      { poolClass: className, poolName },
    );
  }
  return poolName;
}

/**
 * Derives the kebab-case pool name from a `WaldeUserPool` subclass using Part
 * 2's class-naming convention (`<PascalName>UserPool` -> `<kebab-name>`),
 * returning `null` if the argument is not a valid user pool subclass.
 */
export function deriveUserPoolNameFromClass(poolClass: unknown): string | null {
  if (!isWaldeUserPoolClass(poolClass)) {
    return null;
  }
  try {
    return poolNameFromClassName(poolClass);
  } catch {
    return null;
  }
}

/**
 * Entry consumed by `resolveDefaultUserPool`. Works uniformly on
 * `UserPoolDefinition` objects and raw push-descriptor pool entries.
 */
export interface DefaultUserPoolCandidate {
  readonly name: string;
  readonly declaredDefault: boolean;
  readonly filePath?: string;
}

/**
 * Applies the project-level default user pool rule and the 10-pool count cap:
 * - 0 pools -> returns `null`
 * - 1 pool -> returns that pool's name regardless of its `default` flag
 * - 2..10 pools -> requires exactly one pool with `default = true`
 * - > 10 pools -> throws `WaldeConfigurationError` naming count and limit
 */
export function resolveDefaultUserPool(
  pools: ReadonlyArray<DefaultUserPoolCandidate>,
): string | null {
  if (pools.length > USER_POOL_MAX_COUNT) {
    throw new WaldeConfigurationError(
      `Found ${pools.length} user pools, which exceeds the limit of ${USER_POOL_MAX_COUNT} user pools per project.`,
      { count: pools.length, limit: USER_POOL_MAX_COUNT },
    );
  }
  if (pools.length === 0) {
    return null;
  }
  if (pools.length === 1) {
    return pools[0].name;
  }

  const label = (pool: DefaultUserPoolCandidate): string =>
    pool.filePath ?? `${pool.name}.ts`;
  const sorted = [...pools].sort((left, right) => left.name.localeCompare(right.name));
  const allFiles = sorted.map(label).join(', ');
  const marked = sorted.filter((pool) => pool.declaredDefault);

  if (marked.length === 0) {
    throw new WaldeConfigurationError(
      `With two or more user pools, exactly one must set 'static readonly default = true'. Pool files: ${allFiles}.`,
      { poolFiles: sorted.map(label), markedFiles: [] },
    );
  }
  if (marked.length > 1) {
    const markedFiles = marked.map(label).join(', ');
    throw new WaldeConfigurationError(
      `With two or more user pools, exactly one must set 'static readonly default = true'; found ${marked.length} marked as default (${markedFiles}). Pool files: ${allFiles}.`,
      { poolFiles: sorted.map(label), markedFiles: marked.map(label) },
    );
  }
  return marked[0].name;
}

/**
 * `UserPoolDefinitionReader` is the single place that turns a user pool
 * declaration into validated data.
 */
export class UserPoolDefinitionReader {
  fromModule(moduleNamespace: object, filePath: string): UserPoolDefinition {
    const report = fileViolation(filePath);
    const poolName = poolNameFromFilePath(filePath);

    const exports = Object.values(moduleNamespace as Record<string, unknown>);
    const defaultExport = (moduleNamespace as { default?: unknown }).default;
    if (isWaldeUserPoolClass(defaultExport)) {
      throw report(
        1,
        `The user pool class "${defaultExport.name}" is the default export; export it by name instead.`,
      );
    }
    const poolClasses = exports.filter(isWaldeUserPoolClass);
    if (poolClasses.length === 0) {
      throw report(1, 'The file exports no class that extends WaldeUserPool.');
    }
    if (poolClasses.length > 1) {
      throw report(
        1,
        `The file exports ${poolClasses.length} classes that extend WaldeUserPool (${poolClasses.map((poolClass): string => `"${poolClass.name}"`).join(', ')}); export exactly one.`,
      );
    }

    const poolClass = poolClasses[0];
    const expectedClassName = `${kebabToPascal(poolName)}${USER_POOL_CLASS_SUFFIX}`;
    if (poolClass.name !== expectedClassName) {
      throw report(
        2,
        `For "${poolName}.ts" the class must be named "${expectedClassName}"; found "${poolClass.name || '(anonymous)'}".`,
      );
    }

    const settings = readSettings(poolClass, filePath, report);
    return new UserPoolDefinition({
      poolClass,
      name: poolName,
      selfSignUp: settings.selfSignUp,
      groups: settings.groups,
      attributes: settings.attributes,
      passwordPolicy: settings.passwordPolicy,
      mfa: settings.mfa,
      default: settings.default,
      terminationProtection: settings.terminationProtection,
      identityProviders: settings.identityProviders,
      oauthCallbackPath: settings.oauthCallbackPath,
    });
  }

  fromClass(poolClass: unknown): UserPoolDefinition {
    if (!isWaldeUserPoolClass(poolClass)) {
      throw new WaldeConfigurationError(
        `Expected a user pool class that extends WaldeUserPool, exported by name from a file under dev/cloud/src/user-pools. Received ${describeValue(poolClass)}.`,
      );
    }
    const poolName = poolNameFromClassName(poolClass);
    const settings = readSettings(poolClass, poolClass.name, classViolation(poolClass));
    return new UserPoolDefinition({
      poolClass,
      name: poolName,
      selfSignUp: settings.selfSignUp,
      groups: settings.groups,
      attributes: settings.attributes,
      passwordPolicy: settings.passwordPolicy,
      mfa: settings.mfa,
      default: settings.default,
      terminationProtection: settings.terminationProtection,
      identityProviders: settings.identityProviders,
      oauthCallbackPath: settings.oauthCallbackPath,
    });
  }
}
