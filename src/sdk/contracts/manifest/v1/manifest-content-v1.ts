import { ManifestEntryReferences } from '@/sdk/domain/entities/manifest-content';

/**
 * V1 contract for manifest content metadata: the four attributes of the
 * original entry plus two optional additive ones, `formatId` (the content
 * record's format, `''` when a rendered file has no content row) and
 * `references`, the ids held per reference field. They are optional because
 * a v1 document written before they existed carries neither; the manifest
 * keeps the v1 stamp because every deployed frontend SDK refuses any other.
 */
export interface ManifestContentV1 {
  apiVersion: "2025-11-15";
  id: string;
  name: string;
  key: string;
  format: string;
  locales: string[];
  formatId?: string;
  references?: ManifestEntryReferences;
}
