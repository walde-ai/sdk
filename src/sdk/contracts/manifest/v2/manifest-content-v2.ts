import { ManifestEntryReferences } from '@/sdk/domain/entities/manifest-content';

/**
 * V2 contract for manifest content metadata: the four attributes of the v1
 * entry plus the content record's `formatId` (the empty string when a
 * rendered file has no content row) and `references`, the reference ids held
 * per reference field.
 */
export interface ManifestContentV2 {
  apiVersion: "2026-12-01";
  id: string;
  name: string;
  key: string;
  locales: string[];
  formatId: string;
  references: ManifestEntryReferences;
}
