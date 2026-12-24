import type { CloudApiAuthMode } from './cloud-api-auth-rule';
import { CLOUD_API_URL_PREFIX, cloudApiPathConflict, readCloudApiPath } from './cloud-api-path';
import { WaldeConfigurationError } from '@/sdk/domain/errors';

/** An API that declares a path of its own. */
export interface CloudApiCustomPath {
  /** The name of the API, which its logs and `walde.cloud().api()` keep using. */
  readonly apiName: string;
  /** The path in the URL of the site, such as `/_walde/api/webhooks/stripe`. */
  readonly urlPath: string;
  /** Who may call it: a path says nothing about that. */
  readonly auth: CloudApiAuthMode;
}

/** An API with its effective path and the file that declares it. */
export interface CloudApiPathOwner {
  readonly name: string;
  readonly path: string;
  readonly file: string;
}

export interface ReadDeclaredApiPathParams {
  readonly instance: unknown;
  readonly name: string;
  /** The file as the refusal names it. */
  readonly file: string;
}

/** The path of an API as its class declares it, beside the one it answers at. */
export interface DeclaredApiPath {
  readonly path: string;
  /** Whether the class declares a path; without one, `path` is the name. */
  readonly declared: boolean;
}

const AUTH_LABELS: Readonly<Record<CloudApiAuthMode, string>> = {
  public: 'public',
  optional: 'sign-in optional',
  required: 'sign-in required',
};

/** Reads the `path` member of an API, or refuses the file that declares it. */
export function readDeclaredApiPath({ instance, name, file }: ReadDeclaredApiPathParams): DeclaredApiPath {
  const declared = typeof instance === 'object' && instance !== null ? (instance as { path?: unknown }).path : undefined;
  const reading = readCloudApiPath({ name, declared });
  if (!reading.ok) {
    throw new WaldeConfigurationError(`The task file "${file}" ${reading.refusal}`, { file, name });
  }
  return { path: reading.path, declared: declared !== undefined };
}

/** Refuses two APIs of one project whose paths cannot live together, naming their files. */
export function assertCloudApiPaths(apis: readonly CloudApiPathOwner[]): void {
  const conflict = cloudApiPathConflict(apis);
  if (conflict === null) {
    return;
  }
  const fileOf = (name: string): string => apis.find((api) => api.name === name)?.file ?? name;
  const [file, other] = [fileOf(conflict.api), fileOf(conflict.other)];
  throw new WaldeConfigurationError(
    conflict.kind === 'api-name'
      ? `The task file "${file}" declares the path "${conflict.path}", which is the name of the API in "${other}"; choose another path.`
      : `The task files "${file}" and "${other}" both declare the path "${conflict.path}"; give each API its own path.`,
    { files: [file, other], path: conflict.path, apis: [conflict.api, conflict.other] },
  );
}

/** The custom path of an API as a push reports it. */
export function describeCustomPath(api: { readonly name: string; readonly path: string; readonly auth: CloudApiAuthMode }): CloudApiCustomPath {
  return Object.freeze({ apiName: api.name, urlPath: `${CLOUD_API_URL_PREFIX}${api.path}`, auth: api.auth });
}

/**
 * The block a push and `walde dev` print, one row per API with a path of its
 * own, sorted by API; nothing when there is none.
 *
 * ```text
 * Custom paths (2):
 *   order-status    /_walde/api/orders/status    sign-in required
 *   stripe-webhook  /_walde/api/webhooks/stripe  public
 * ```
 */
export function renderCloudApiCustomPaths(customPaths: readonly CloudApiCustomPath[]): string {
  if (customPaths.length === 0) {
    return '';
  }
  const rows = [...customPaths].sort((left, right) => (left.apiName < right.apiName ? -1 : left.apiName > right.apiName ? 1 : 0));
  const nameWidth = Math.max(...rows.map((row) => row.apiName.length));
  const pathWidth = Math.max(...rows.map((row) => row.urlPath.length));
  return [
    `Custom paths (${rows.length}):`,
    ...rows.map((row) => `  ${row.apiName.padEnd(nameWidth)}  ${row.urlPath.padEnd(pathWidth)}  ${AUTH_LABELS[row.auth]}`),
  ].join('\n');
}
