import { Manifest, ManifestContent } from '@/sdk/domain/entities';
import { ManifestV1 } from '@/sdk/contracts/manifest/v1/manifest-v1';
import { ManifestContentV1 } from '@/sdk/contracts/manifest/v1/manifest-content-v1';
import { ManifestV2 } from '@/sdk/contracts/manifest/v2/manifest-v2';
import { WaldeUnexpectedError } from '@/sdk/domain/errors';

/**
 * DTO mapper for manifest data with version routing. The content manifest is
 * a public read document consumed by frontends that bundle this SDK at build
 * time, and every published SDK before this one refuses any stamp but v1
 * (`2025-11-15`). The platform therefore writes the v1 envelope carrying
 * each entry's format and references as additive attributes, which this
 * mapper reads; a v1 entry written before the attributes existed reads back
 * with an empty `formatId` and empty `references` while the legacy `format`
 * attribute keeps travelling as it always did. The v2 stamp (`2026-12-01`)
 * is read too: it is what the reference-fields rollout wrote between its
 * gamma deploy on 2026-12-02 and the additive-v1 fix. Writes stay v1.
 */
export class ManifestDtoMapper {
  /**
   * Convert contract to domain entity based on apiVersion
   */
  toDomain(contract: any): Manifest {
    switch (contract.apiVersion) {
      case "2025-11-15":
        return this.v1ToDomain(contract as ManifestV1);
      case "2026-12-01":
        return this.v2ToDomain(contract as ManifestV2);
      default:
        throw new WaldeUnexpectedError(`Unsupported manifest API version: ${contract.apiVersion}`, new Error('Unsupported API version'));
    }
  }

  /**
   * Convert domain entity to V1 contract
   */
  domainToV1(manifest: Manifest): ManifestV1 {
    return {
      apiVersion: "2025-11-15",
      contents: manifest.contents.map(content => this.manifestContentToV1(content))
    };
  }

  /**
   * Convert V1 contract to domain entity
   */
  private v1ToDomain(contract: ManifestV1): Manifest {
    const contents = contract.contents.map(contentContract => 
      new ManifestContent(
        contentContract.id,
        contentContract.name,
        contentContract.key,
        contentContract.format,
        contentContract.locales,
        contentContract.formatId ?? '',
        contentContract.references ?? {}
      )
    );

    return new Manifest(contents);
  }

  /**
   * Convert V2 contract to domain entity
   */
  private v2ToDomain(contract: ManifestV2): Manifest {
    const contents = contract.contents.map(contentContract =>
      new ManifestContent(
        contentContract.id,
        contentContract.name,
        contentContract.key,
        '',
        contentContract.locales,
        contentContract.formatId,
        contentContract.references
      )
    );

    return new Manifest(contents);
  }

  /**
   * Convert ManifestContent domain entity to V1 contract
   */
  private manifestContentToV1(content: ManifestContent): ManifestContentV1 {
    return {
      apiVersion: "2025-11-15",
      id: content.id,
      name: content.name,
      key: content.key,
      format: content.format,
      locales: content.locales,
      formatId: content.formatId,
      references: content.references
    };
  }
}