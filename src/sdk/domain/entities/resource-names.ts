import { sha256Hex } from './sha256-hex';


/**
 * Shared resource naming helpers used by both stores and user pools.
 *
 * A resource is named by its file stem: one to sixty lowercase letters,
 * digits or dashes, never starting or ending with a dash.
 */
export const RESOURCE_NAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;

/**
 * The PascalCase form of a kebab-case name: `contact-requests` becomes
 * `ContactRequests`.
 */
export function kebabToPascal(name: string): string {
  return name
    .split('-')
    .map((part): string => (part.length > 0 ? part[0].toUpperCase() + part.slice(1) : ''))
    .join('');
}

/**
 * The kebab-case form of a PascalCase name: `ContactRequests` becomes
 * `contact-requests`.
 */
export function pascalToKebab(name: string): string {
  return name
    .replace(/([A-Z])/g, (match, char, offset): string =>
      offset === 0 ? char.toLowerCase() : `-${char.toLowerCase()}`,
    )
    .replace(/^-/, '');
}

/**
 * The full name of the DynamoDB table the platform creates for one chart of
 * accounts of one site: `<siteId>-chart-<name>`. `packages/api` mirrors it
 * in `ledger-table-names.ts`, and a parity test transpiles this file on its
 * own, so the module imports nothing but `sha256-hex`.
 */
export function chartTableName(siteId: string, name: string): string {
  return `${siteId}-chart-${name}`;
}

/**
 * The full name of a ledger's journal table: `<siteId>-ledger-<name>-journal`.
 * `packages/api` mirrors it in `ledger-table-names.ts`, pinned by the parity
 * test.
 */
export function ledgerJournalTableName(siteId: string, name: string): string {
  return `${siteId}-ledger-${name}-journal`;
}

/**
 * The full name of a ledger's balances table: `<siteId>-ledger-<name>-balances`.
 */
export function ledgerBalancesTableName(siteId: string, name: string): string {
  return `${siteId}-ledger-${name}-balances`;
}

/**
 * The Cognito domain prefix of a federated user pool:
 * `w-<siteId>-<hash8 of the pool name>`, where hash8 is the first eight hex
 * characters of the SHA-256 of the pool name. The API computes the same value
 * (`packages/api/src/domain/entities/user-pool/cognito-domain-prefix.ts`); a
 * parity test pins the two together.
 */
export function cognitoDomainPrefix(siteId: string, poolName: string): string {
  return `w-${siteId}-${sha256Hex(poolName).slice(0, 8)}`;
}

/**
 * The redirect URI to register on the Google OAuth client of a federated pool:
 * Cognito's `idpresponse` endpoint on the pool's prefix domain.
 */
export function cognitoRedirectUri(domainPrefix: string, region: string): string {
  return `https://${domainPrefix}.auth.${region}.amazoncognito.com/oauth2/idpresponse`;
}

/**
 * The name of a site's files bucket, which holds the files of every file
 * store of the site: `<siteId>-files`. `packages/api` mirrors it in
 * `files-naming.ts`, pinned by a parity test that transpiles this file.
 */
export function filesBucketName(siteId: string): string {
  return `${siteId}-files`;
}

/**
 * The key prefix of one file store inside the site's files bucket:
 * `<access>/<storeName>/`, `private/` or `public/` by the store's access. A
 * file's key is the prefix followed by its path. The distribution serves
 * the `public/` root alone.
 */
export function filesPrefix(access: 'private' | 'public', storeName: string): string {
  return `${access}/${storeName}/`;
}

/**
 * The name of the role a task assumes to sign a download target:
 * `CloudApiFilesSignerRole-<siteId>-<hash8>`, under the IAM path
 * `/walde/cloud-api/`, where `hash8` is the last eight characters of the
 * task's Lambda name.
 */
export function filesSignerRoleName(siteId: string, hash8: string): string {
  return `CloudApiFilesSignerRole-${siteId}-${hash8}`;
}
