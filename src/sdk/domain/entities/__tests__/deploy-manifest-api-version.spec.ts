import { describe, expect, it } from 'vitest';

import { deployManifestApiVersionFor } from '@/sdk/domain/entities/deploy-manifest-api-version';
import { DEPLOY_MANIFEST_API_VERSION, MODEL_NEEDS_MANIFEST_API_VERSION } from '@/sdk/domain/ports/out/deploy-bucket-uploader';

describe('deployManifestApiVersionFor', () => {
  it('writes the current version, which carries the needs of a model too, for a push from an SDK that reads every directory', () => {
    expect(deployManifestApiVersionFor({ unread: [], hasModelNeeds: false })).toBe(DEPLOY_MANIFEST_API_VERSION);
    expect(deployManifestApiVersionFor({ unread: [], hasModelNeeds: true })).toBe(DEPLOY_MANIFEST_API_VERSION);
  });

  it('writes the last version without the directory the SDK left unread', () => {
    expect(deployManifestApiVersionFor({ unread: ['templates'], hasModelNeeds: false })).toBe('2027-01-10');
    expect(deployManifestApiVersionFor({ unread: ['steps', 'templates'], hasModelNeeds: false })).toBe('2026-12-30');
  });

  it('writes the oldest version that carries the needs of a model when the SDK left the templates unread, and no older one', () => {
    expect(deployManifestApiVersionFor({ unread: ['templates'], hasModelNeeds: true })).toBe(MODEL_NEEDS_MANIFEST_API_VERSION);
    expect(MODEL_NEEDS_MANIFEST_API_VERSION).toBe('2027-01-11');
    expect(DEPLOY_MANIFEST_API_VERSION).toBe('2027-01-12');
  });
});
