/**
 * One file store of a site as the admin clients list it, from the site's
 * registry: its name, access, accepted content types, size limit and
 * termination protection.
 */
export interface SiteFileStore {
  readonly name: string;
  readonly access: 'private' | 'public';
  readonly accept: readonly string[];
  readonly maxSizeBytes: number;
  readonly terminationProtection: boolean;
}
