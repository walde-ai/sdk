import { WaldeConfigurationError } from '@/sdk/domain/errors';
import {
  WALDE_AUTH_DEFAULT_POOL,
  type WaldeAuthAllGroupsRule,
  type WaldeAuthAnyOfRule,
  type WaldeAuthGroupsRule,
  type WaldeAuthOptionalRule,
  type WaldeAuthPoolRule,
  type WaldeAuthPoolTarget,
  type WaldeAuthRule,
  type WaldeAuthUsersRule,
  isDefaultAuthRule,
  isWaldeAuthRule,
} from './auth-rule';
import type { WaldeUserPoolClass } from './user-pool';
import {
  isWaldeUserPoolClass,
  resolveDefaultUserPool,
} from './user-pool-definition-reader';

export type CloudApiAuthMode = 'public' | 'optional' | 'required';

export type CloudApiAuthBranchRule = 'signed-in' | 'groups-any' | 'groups-all' | 'users';

export interface CloudApiAuthBranch {
  readonly pool: string;
  readonly rule: CloudApiAuthBranchRule;
  readonly values: readonly string[];
}

export interface CloudApiAuthRule {
  readonly mode: CloudApiAuthMode;
  readonly branches: readonly CloudApiAuthBranch[];
}

export const PUBLIC_CLOUD_API_AUTH_RULE: CloudApiAuthRule = Object.freeze({
  mode: 'public' as const,
  branches: Object.freeze([]),
});

export interface ReadApiAuthPoolEntry {
  readonly name: string;
  readonly poolClass: WaldeUserPoolClass;
  readonly groups: readonly { readonly name: string }[];
  readonly default: boolean;
}

export interface ReadApiAuthParams {
  readonly apiInstance: unknown;
  readonly pools: readonly ReadApiAuthPoolEntry[];
  readonly filePath: string;
}

/** Where an `auth` member was declared, as a refusal names it. */
export interface AuthRuleSource {
  /** What the refusal starts with, for example `Cloud API file "<path>"`. */
  readonly label: string;
  readonly filePath: string;
}

export interface ReadAuthRuleParams {
  /** The instance that carries the `auth` member. */
  readonly owner: unknown;
  readonly pools: readonly ReadApiAuthPoolEntry[];
  readonly source: AuthRuleSource;
}

export interface PublicManifestApiAuthEntry {
  readonly mode: CloudApiAuthMode;
  readonly pools: readonly string[];
  /** What follows `/_walde/api/` in the URL of the API. */
  readonly path: string;
}

/**
 * Unique pool names named by `rule.branches`, in declaration order. Empty for
 * `public` rules.
 */
export function cloudApiAuthPools(rule: CloudApiAuthRule): readonly string[] {
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const branch of rule.branches) {
    if (!seen.has(branch.pool)) {
      seen.add(branch.pool);
      ordered.push(branch.pool);
    }
  }
  return Object.freeze(ordered);
}

/**
 * Builds the `apis` member of the public `/_walde/manifests/user-pools.json`
 * manifest from normalized per-API rules. Contains only `mode`, `pools` and
 * the public `path` — never group names or user identifiers.
 */
export function buildPublicManifestApis(
  apis: ReadonlyArray<{ readonly name: string; readonly auth: CloudApiAuthRule; readonly path: string }>,
): Record<string, PublicManifestApiAuthEntry> {
  const sorted = [...apis].sort((left, right) =>
    left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
  );
  const result: Record<string, PublicManifestApiAuthEntry> = {};
  for (const api of sorted) {
    result[api.name] = {
      mode: api.auth.mode,
      pools: [...cloudApiAuthPools(api.auth)],
      path: api.path,
    };
  }
  return result;
}

function fail(source: AuthRuleSource, ruleNumber: number, detail: string): WaldeConfigurationError {
  return new WaldeConfigurationError(
    `${source.label} breaks auth rule ${ruleNumber}: ${detail}`,
    { filePath: source.filePath, rule: ruleNumber },
  );
}

function resolveDefaultPoolEntry(
  pools: readonly ReadApiAuthPoolEntry[],
): ReadApiAuthPoolEntry | null {
  if (pools.length === 0) {
    return null;
  }
  const defaultName = resolveDefaultUserPool(
    pools.map((pool) => ({ name: pool.name, declaredDefault: pool.default })),
  );
  if (defaultName === null) {
    return null;
  }
  const matched = pools.find((pool) => pool.name === defaultName);
  if (matched === undefined) {
    throw new WaldeConfigurationError(
      `Resolved default user pool "${defaultName}" was not found among the project's user pools.`,
      { defaultPool: defaultName },
    );
  }
  return matched;
}

function resolveTargetPool(params: {
  readonly target: unknown;
  readonly pools: readonly ReadApiAuthPoolEntry[];
  readonly defaultPool: ReadApiAuthPoolEntry | null;
  readonly source: AuthRuleSource;
}): ReadApiAuthPoolEntry {
  const { target, pools, defaultPool, source } = params;
  if (pools.length === 0) {
    throw fail(
      source,
      2,
      'an auth rule other than WaldeAuth.public() cannot be declared on a project that declares no user pool.',
    );
  }
  if (target === WALDE_AUTH_DEFAULT_POOL) {
    if (defaultPool === null) {
      throw fail(
        source,
        2,
        'no default user pool is available for this auth rule.',
      );
    }
    return defaultPool;
  }
  if (!isWaldeUserPoolClass(target)) {
    throw fail(
      source,
      3,
      'expected a user pool class extending WaldeUserPool declared under dev/cloud/src/user-pools/.',
    );
  }
  const matched = pools.find((pool) => pool.poolClass === target);
  if (matched === undefined) {
    throw fail(
      source,
      3,
      `user pool class "${target.name || '(anonymous)'}" is not defined under dev/cloud/src/user-pools/.`,
    );
  }
  return matched;
}

function validateStringList(params: {
  readonly raw: unknown;
  readonly label: 'groups' | 'users';
  readonly source: AuthRuleSource;
}): readonly string[] {
  const { raw, label, source } = params;
  if (!Array.isArray(raw) || raw.length === 0) {
    throw fail(source, 5, `the ${label} list must contain at least one non-empty string.`);
  }
  const seen = new Set<string>();
  const values: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string' || item.trim().length === 0) {
      throw fail(source, 5, `every entry in the ${label} list must be a non-empty string.`);
    }
    if (seen.has(item)) {
      throw fail(
        source,
        5,
        `the ${label} list contains duplicate entry "${item}"; repeats are not allowed.`,
      );
    }
    seen.add(item);
    values.push(item);
  }
  return Object.freeze(values);
}

function validateGroupsOnPool(params: {
  readonly names: readonly string[];
  readonly pool: ReadApiAuthPoolEntry;
  readonly source: AuthRuleSource;
}): void {
  const declared = new Set(params.pool.groups.map((group) => group.name));
  for (const name of params.names) {
    if (!declared.has(name)) {
      throw fail(
        params.source,
        4,
        `group "${name}" is not declared on user pool "${params.pool.name}".`,
      );
    }
  }
}

function normalizeBranch(params: {
  readonly rawBranch: unknown;
  readonly pools: readonly ReadApiAuthPoolEntry[];
  readonly defaultPool: ReadApiAuthPoolEntry | null;
  readonly source: AuthRuleSource;
  readonly insideAnyOf: boolean;
}): CloudApiAuthBranch {
  const { rawBranch, pools, defaultPool, source, insideAnyOf } = params;
  if (!isWaldeAuthRule(rawBranch)) {
    throw fail(
      source,
      insideAnyOf ? 6 : 1,
      insideAnyOf
        ? 'every branch of WaldeAuth.anyOf(...) must be a pool, groups, allGroups, or users rule built by WaldeAuth.'
        : 'auth must be a rule built by WaldeAuth.',
    );
  }

  if (rawBranch.kind === 'pool') {
    const typed = rawBranch as WaldeAuthPoolRule;
    const pool = resolveTargetPool({ target: typed.pool, pools, defaultPool, source });
    return Object.freeze({
      pool: pool.name,
      rule: 'signed-in' as const,
      values: Object.freeze([]),
    });
  }

  if (rawBranch.kind === 'groups') {
    const typed = rawBranch as WaldeAuthGroupsRule<WaldeAuthPoolTarget, string>;
    const pool = resolveTargetPool({ target: typed.pool, pools, defaultPool, source });
    const names = validateStringList({ raw: typed.groups, label: 'groups', source });
    validateGroupsOnPool({ names, pool, source });
    return Object.freeze({
      pool: pool.name,
      rule: 'groups-any' as const,
      values: names,
    });
  }

  if (rawBranch.kind === 'all-groups') {
    const typed = rawBranch as WaldeAuthAllGroupsRule<WaldeAuthPoolTarget, string>;
    const pool = resolveTargetPool({ target: typed.pool, pools, defaultPool, source });
    const names = validateStringList({ raw: typed.groups, label: 'groups', source });
    validateGroupsOnPool({ names, pool, source });
    return Object.freeze({
      pool: pool.name,
      rule: 'groups-all' as const,
      values: names,
    });
  }

  if (rawBranch.kind === 'users') {
    const typed = rawBranch as WaldeAuthUsersRule<WaldeAuthPoolTarget>;
    const pool = resolveTargetPool({ target: typed.pool, pools, defaultPool, source });
    const identifiers = validateStringList({ raw: typed.users, label: 'users', source });
    return Object.freeze({
      pool: pool.name,
      rule: 'users' as const,
      values: identifiers,
    });
  }

  throw fail(
    source,
    6,
    `WaldeAuth.anyOf(...) accepts only pool, groups, allGroups, or users branches (received "${rawBranch.kind}").`,
  );
}

/**
 * Reduces a Cloud API handler instance's `auth` declaration against the
 * project's user pool definitions into a validated, frozen `CloudApiAuthRule`.
 *
 * Used identically by the push descriptor runner, `WaldeDevServer` startup,
 * and `WaldeApiHandler` cold start.
 */
export function readApiAuth(params: ReadApiAuthParams): CloudApiAuthRule {
  const { apiInstance, pools, filePath } = params;
  return readAuthRule({ owner: apiInstance, pools, source: { label: `Cloud API file "${filePath}"`, filePath } });
}

/**
 * The same reduction for any declaration that carries an `auth` member, a
 * feed included. A refusal starts with the source's label.
 */
export function readAuthRule(params: ReadAuthRuleParams): CloudApiAuthRule {
  const { owner, pools, source } = params;
  const defaultPool = resolveDefaultPoolEntry(pools);

  const rawAuth =
    typeof owner === 'object' && owner !== null
      ? (owner as { auth?: unknown }).auth
      : undefined;

  // Omitted `auth` (including duck-typed handlers or base `WaldeApi` default marker).
  if (rawAuth === undefined || isDefaultAuthRule(rawAuth)) {
    if (defaultPool === null) {
      return PUBLIC_CLOUD_API_AUTH_RULE;
    }
    return Object.freeze({
      mode: 'required' as const,
      branches: Object.freeze([
        Object.freeze({
          pool: defaultPool.name,
          rule: 'signed-in' as const,
          values: Object.freeze([]),
        }),
      ]),
    });
  }

  if (!isWaldeAuthRule(rawAuth)) {
    throw fail(source, 1, 'auth must be a rule built with WaldeAuth.');
  }

  const rule: WaldeAuthRule = rawAuth;

  if (rule.kind === 'public') {
    return PUBLIC_CLOUD_API_AUTH_RULE;
  }

  if (rule.kind === 'optional') {
    const typed = rule as WaldeAuthOptionalRule;
    const pool = resolveTargetPool({ target: typed.pool, pools, defaultPool, source });
    return Object.freeze({
      mode: 'optional' as const,
      branches: Object.freeze([
        Object.freeze({
          pool: pool.name,
          rule: 'signed-in' as const,
          values: Object.freeze([]),
        }),
      ]),
    });
  }

  if (rule.kind === 'any-of') {
    const typed = rule as WaldeAuthAnyOfRule;
    if (pools.length === 0) {
      throw fail(
        source,
        2,
        'an auth rule other than WaldeAuth.public() cannot be declared on a project that declares no user pool.',
      );
    }
    if (!Array.isArray(typed.branches) || typed.branches.length < 2) {
      throw fail(
        source,
        6,
        'WaldeAuth.anyOf(...) requires at least two branches.',
      );
    }
    const normalizedBranches = typed.branches.map((branch) =>
      normalizeBranch({
        rawBranch: branch,
        pools,
        defaultPool,
        source,
        insideAnyOf: true,
      }),
    );
    return Object.freeze({
      mode: 'required' as const,
      branches: Object.freeze(normalizedBranches),
    });
  }

  const singleBranch = normalizeBranch({
    rawBranch: rule,
    pools,
    defaultPool,
    source,
    insideAnyOf: false,
  });
  return Object.freeze({
    mode: 'required' as const,
    branches: Object.freeze([singleBranch]),
  });
}
