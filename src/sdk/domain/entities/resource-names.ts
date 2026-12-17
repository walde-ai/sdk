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
