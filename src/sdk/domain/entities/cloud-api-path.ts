/**
 * What follows `/_walde/api/` in the URL of a Cloud API: the path its class
 * declares, or its name. The push, the dev server and the platform apply the
 * same rule. The API keeps a copy of this module in
 * `packages/api/src/domain/entities/task/cloud-api-path.ts`, and a parity test
 * holds the two together, so this file imports nothing.
 */
export const CLOUD_API_URL_PREFIX = '/_walde/api/';

/** The most characters of a path. */
export const CLOUD_API_PATH_MAX_LENGTH = 120;

/** The most parts of a path. */
export const CLOUD_API_PATH_MAX_PARTS = 5;

/** A part follows the rule of task names. */
const PART_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;

/** The first parts API Gateway answers itself, as its health check. */
const RESERVED_FIRST_PARTS: readonly string[] = ['ping', 'sping'];

export type CloudApiPathReading =
  | { readonly ok: true; readonly path: string }
  /** `refusal` continues a sentence whose subject is the task. */
  | { readonly ok: false; readonly refusal: string };

export interface CloudApiPathDeclaration {
  /** The name of the API, which passed the rule of task names. */
  readonly name: string;
  /** The `path` member of the API as found; `undefined` when it declares none. */
  readonly declared: unknown;
}

/** An API and its effective path. */
export interface CloudApiPathEntry {
  readonly name: string;
  readonly path: string;
}

export type CloudApiPathConflict =
  /** The path of `api` is the name of the API `other`, wherever `other` answers. */
  | { readonly kind: 'api-name'; readonly path: string; readonly api: string; readonly other: string }
  /** `api` and `other` declare one path. */
  | { readonly kind: 'same-path'; readonly path: string; readonly api: string; readonly other: string };

function describe(value: unknown): string {
  if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) {
    return JSON.stringify(value);
  }
  return `of type ${typeof value}`;
}

function refused(refusal: string): CloudApiPathReading {
  return { ok: false, refusal };
}

/** Whether a value has the syntax of a path. A route of the site's HTTP API is a Cloud API's when its path has it. */
export function isCloudApiPath(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > CLOUD_API_PATH_MAX_LENGTH) {
    return false;
  }
  const parts = value.split('/');
  return parts.length <= CLOUD_API_PATH_MAX_PARTS && parts.every((part) => PART_PATTERN.test(part));
}

/** The effective path of an API, or why it is refused. */
export function readCloudApiPath({ name, declared }: CloudApiPathDeclaration): CloudApiPathReading {
  if (declared === undefined) {
    return RESERVED_FIRST_PARTS.includes(name)
      ? refused(`is reached over HTTP, but the route name "${name}" is reserved: API Gateway answers /${name} itself as its health check, so the task would never be invoked. Rename the task (for example "${name}-status").`)
      : { ok: true, path: name };
  }
  if (typeof declared === 'string' && (declared.startsWith('/') || declared.startsWith('_walde'))) {
    return refused(`declares the path ${describe(declared)}; write only what follows ${CLOUD_API_URL_PREFIX}, such as "webhooks/stripe".`);
  }
  if (!isCloudApiPath(declared)) {
    return refused(`declares the path ${describe(declared)}; a path is 1 to ${CLOUD_API_PATH_MAX_PARTS} parts joined by "/", at most ${CLOUD_API_PATH_MAX_LENGTH} characters, and each part is lowercase letters, digits or dashes that never start or end with a dash, such as "webhooks/stripe".`);
  }
  if (RESERVED_FIRST_PARTS.includes(declared.split('/')[0])) {
    return refused(`declares the path "${declared}"; API Gateway answers /ping and /sping itself as its health check, so a path cannot start with them.`);
  }
  return { ok: true, path: declared };
}

/**
 * The first two APIs of a project that cannot live together, by name, or
 * null. A path equal to the name of another API is refused also when that API
 * answers at a path of its own: a caller that still uses its former URL would
 * reach a different API.
 */
export function cloudApiPathConflict(apis: readonly CloudApiPathEntry[]): CloudApiPathConflict | null {
  const sorted = [...apis].sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
  const names = new Set(sorted.map((api) => api.name));
  const owners = new Map<string, string>();
  for (const { name, path } of sorted) {
    if (path !== name && names.has(path)) {
      return { kind: 'api-name', path, api: name, other: path };
    }
    const owner = owners.get(path);
    if (owner !== undefined) {
      return { kind: 'same-path', path, api: owner, other: name };
    }
    owners.set(path, name);
  }
  return null;
}
