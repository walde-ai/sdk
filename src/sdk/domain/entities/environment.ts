import { Option } from '@/std';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { WaldeTask } from './task';
import type { WaldeInputSchema } from './task-input';

/**
 * Anything that declares an `environment` member: a `WaldeTask`, or an
 * instance the deploy path reads without knowing its class.
 */
export type EnvironmentDeclarer = Pick<WaldeTask<unknown, unknown>, 'environment'>;

/** The noun a misshapen `environment` member is reported against. */
const ENVIRONMENT_MEMBER_MESSAGE =
  'The "environment" member of a task must be an object mapping names to WaldeEnv.variable() or WaldeEnv.secret() declarations';

/**
 * Valid environment entry name: 2 to 64 characters starting with an upper-case
 * ASCII letter, followed by upper-case ASCII letters, digits and underscores.
 * Lambda requires keys of at least two characters and reserves the three
 * prefixes below.
 */
export const ENVIRONMENT_NAME_PATTERN = /^[A-Z][A-Z0-9_]{1,63}$/;

export const RESERVED_ENVIRONMENT_PREFIXES = Object.freeze(['WALDE_', 'AWS_', 'LAMBDA_'] as const);

export type EnvironmentEntryKind = 'variable' | 'secret';

/**
 * Plain serializable descriptor of one declared environment entry, carried in
 * the cloud descriptor and the deploy manifest. Validation schemas stay in the
 * bundle and never enter this shape.
 */
export interface CloudApiEnvironmentDeclaration {
  readonly name: string;
  readonly kind: EnvironmentEntryKind;
  readonly required: boolean;
}

const ENV_DECLARATION_BRAND = Symbol.for('walde.env.declaration');

export interface VariableDeclaration<TValue = string, TResult = TValue> {
  readonly kind: 'variable';
  readonly required: boolean;
  readonly schema?: WaldeInputSchema<TValue>;
  /**
   * Phantom type member — never exists at run time. Carries the resolved type
   * the handler reads from `this.env.NAME` so TypeScript resolves every
   * property directly without a conditional type on `this['environment']`.
   */
  readonly valueType: TResult;
  optional(): VariableDeclaration<TValue, Option<TValue>>;
}

export interface SecretDeclaration<TResult = string> {
  readonly kind: 'secret';
  readonly required: boolean;
  /**
   * Phantom type member — never exists at run time.
   */
  readonly valueType: TResult;
  optional(): SecretDeclaration<Option<string>>;
}

export type EnvironmentDeclarationEntry =
  | VariableDeclaration<any, any>
  | SecretDeclaration<any>;

export type EnvironmentDeclaration = Readonly<Record<string, EnvironmentDeclarationEntry>>;

export type WaldeEnvironmentValues<T extends EnvironmentDeclaration> = {
  readonly [K in keyof T]: T[K]['valueType'];
};

export type WaldeEnvironment<T extends EnvironmentDeclaration> =
  WaldeEnvironmentValues<T> & (() => WaldeEnvironmentValues<T>);

export interface VariableDeclarationOptions<TValue> {
  readonly schema: WaldeInputSchema<TValue>;
}

/**
 * Validates one environment entry name against the pattern and reserved
 * prefixes. Returns an error message on refusal, or null when valid.
 */
export function validateEnvironmentName(name: string): string | null {
  if (typeof name !== 'string' || !ENVIRONMENT_NAME_PATTERN.test(name)) {
    return (
      `Environment name "${String(name)}" is invalid: a name must be 2 to 64 characters ` +
      'starting with an upper-case ASCII letter, followed by upper-case ASCII letters, digits, and underscores.'
    );
  }
  for (const prefix of RESERVED_ENVIRONMENT_PREFIXES) {
    if (name.startsWith(prefix)) {
      return `Environment name "${name}" uses the reserved prefix "${prefix}". Names starting with WALDE_, AWS_, or LAMBDA_ are reserved by the platform.`;
    }
  }
  return null;
}

function createVariableDeclaration<TValue, TResult>(params: {
  required: boolean;
  schema?: WaldeInputSchema<TValue>;
}): VariableDeclaration<TValue, TResult> {
  const declaration: Record<PropertyKey, unknown> = {
    [ENV_DECLARATION_BRAND]: true,
    kind: 'variable',
    required: params.required,
    optional(): VariableDeclaration<TValue, Option<TValue>> {
      return createVariableDeclaration<TValue, Option<TValue>>({
        required: false,
        schema: params.schema,
      });
    },
  };
  if (params.schema !== undefined) {
    declaration.schema = params.schema;
  }
  return Object.freeze(declaration) as unknown as VariableDeclaration<TValue, TResult>;
}

function createSecretDeclaration<TResult>(params: { required: boolean }): SecretDeclaration<TResult> {
  const declaration: Record<PropertyKey, unknown> = {
    [ENV_DECLARATION_BRAND]: true,
    kind: 'secret',
    required: params.required,
    optional(): SecretDeclaration<Option<string>> {
      return createSecretDeclaration<Option<string>>({ required: false });
    },
  };
  return Object.freeze(declaration) as unknown as SecretDeclaration<TResult>;
}

function isBrandedDeclaration(value: unknown): value is EnvironmentDeclarationEntry {
  if (value === null || typeof value !== 'object') {
    return false;
  }
  const candidate = value as Record<PropertyKey, unknown>;
  if (candidate[ENV_DECLARATION_BRAND] !== true) {
    return false;
  }
  if (candidate.kind !== 'variable' && candidate.kind !== 'secret') {
    return false;
  }
  return typeof candidate.required === 'boolean';
}

function assertValidSchemaOption(schema: unknown): void {
  if (schema === null || typeof schema !== 'object' || typeof (schema as { safeParse?: unknown }).safeParse !== 'function') {
    throw new WaldeConfigurationError(
      'WaldeEnv.variable({ schema }) requires a schema with a safeParse(input) method.',
    );
  }
}

export interface WaldeEnvBuilder {
  variable(): VariableDeclaration<string, string>;
  variable<TValue>(options: VariableDeclarationOptions<TValue>): VariableDeclaration<TValue, TValue>;
  secret(): SecretDeclaration<string>;
}

/**
 * Authoring helpers for declaring configuration on a task's `environment`
 * member.
 */
export const WaldeEnv: WaldeEnvBuilder = Object.freeze({
  variable<TValue = string>(options?: VariableDeclarationOptions<TValue>): VariableDeclaration<TValue, TValue> {
    if (options !== undefined) {
      if (options === null || typeof options !== 'object' || !('schema' in options)) {
        throw new WaldeConfigurationError(
          'WaldeEnv.variable(options) expects an object carrying a schema property.',
        );
      }
      assertValidSchemaOption(options.schema);
      return createVariableDeclaration<TValue, TValue>({
        required: true,
        schema: options.schema,
      });
    }
    return createVariableDeclaration<TValue, TValue>({ required: true });
  },

  secret(): SecretDeclaration<string> {
    return createSecretDeclaration<string>({ required: true });
  },
});

/**
 * Validates and extracts the environment declarations of a task instance,
 * sorted by name. Called by the push's generated descriptor entry inside the
 * child process.
 */
export function readApiEnvironmentDeclarations(
  task: EnvironmentDeclarer,
): CloudApiEnvironmentDeclaration[] {
  return readEnvironmentDeclarationsOf(task);
}

/**
 * The declarations of a task as plain data, sorted by name, validated with
 * the rules of the authoring surface. Shared by the push's descriptor reader
 * and kept as its own step so both read the same member the same way.
 */
function readEnvironmentDeclarationsOf(task: EnvironmentDeclarer): CloudApiEnvironmentDeclaration[] {
  const declared = (task as { environment?: unknown }).environment;
  if (declared === undefined) {
    return [];
  }
  if (declared === null || typeof declared !== 'object' || Array.isArray(declared)) {
    throw new WaldeConfigurationError(
      `${ENVIRONMENT_MEMBER_MESSAGE}; received ${declared === null ? 'null' : Array.isArray(declared) ? 'array' : typeof declared}.`,
    );
  }

  const entries: CloudApiEnvironmentDeclaration[] = [];
  const seen = new Set<string>();
  for (const [name, value] of Object.entries(declared)) {
    const nameError = validateEnvironmentName(name);
    if (nameError !== null) {
      throw new WaldeConfigurationError(nameError, { name });
    }
    if (seen.has(name)) {
      throw new WaldeConfigurationError(
        `Environment name "${name}" is declared more than once on this task.`,
        { name },
      );
    }
    if (!isBrandedDeclaration(value)) {
      throw new WaldeConfigurationError(
        `Environment entry "${name}" must be created with WaldeEnv.variable() or WaldeEnv.secret().`,
        { name },
      );
    }
    seen.add(name);
    entries.push(
      Object.freeze({
        name,
        kind: value.kind,
        required: value.required,
      }),
    );
  }

  entries.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
  return entries;
}

/**
 * Extracts raw declaration entries (including schemas) for runtime resolution
 * inside `WaldeTask.loadEnvironment`. Validates names and declaration shapes
 * again because esbuild strips TypeScript types.
 */
export function readRuntimeEnvironmentEntries(
  task: EnvironmentDeclarer,
): ReadonlyArray<{ readonly name: string; readonly declaration: EnvironmentDeclarationEntry }> {
  const declared = (task as { environment?: unknown }).environment;
  if (declared === undefined) {
    return [];
  }
  if (declared === null || typeof declared !== 'object' || Array.isArray(declared)) {
    throw new WaldeConfigurationError(
      `${ENVIRONMENT_MEMBER_MESSAGE}; received ${declared === null ? 'null' : Array.isArray(declared) ? 'array' : typeof declared}.`,
    );
  }

  const entries: Array<{ readonly name: string; readonly declaration: EnvironmentDeclarationEntry }> = [];
  for (const [name, value] of Object.entries(declared)) {
    const nameError = validateEnvironmentName(name);
    if (nameError !== null) {
      throw new WaldeConfigurationError(nameError, { name });
    }
    if (!isBrandedDeclaration(value)) {
      throw new WaldeConfigurationError(
        `Environment entry "${name}" must be created with WaldeEnv.variable() or WaldeEnv.secret().`,
        { name },
      );
    }
    entries.push({ name, declaration: value });
  }
  entries.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
  return entries;
}
