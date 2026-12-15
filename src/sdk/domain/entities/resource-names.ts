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
