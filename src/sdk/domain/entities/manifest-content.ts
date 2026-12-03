/**
 * The reference ids a manifest entry holds, per reference field name.
 */
export type ManifestEntryReferences = Record<string, string[]>;

/**
 * Content metadata within the manifest. A v2 manifest entry carries the
 * content record's `formatId` and its `references`; a v1 entry reads back
 * with `''` and `{`. The legacy `format` attribute is the one the v1
 * contract declared and the platform never wrote.
 */
export class ManifestContent {
  constructor(
    public readonly id: string,
    public readonly name: string,
    public readonly key: string,
    public readonly format: string,
    public readonly locales: string[],
    public readonly formatId: string,
    public readonly references: ManifestEntryReferences
  ) {}
}
