import { ManifestContentV2 } from './manifest-content-v2';

/**
 * V2 contract for manifest data structure: every rebuild writes it, each
 * entry carrying its format and references.
 */
export interface ManifestV2 {
  apiVersion: "2026-12-01";
  contents: ManifestContentV2[];
}
