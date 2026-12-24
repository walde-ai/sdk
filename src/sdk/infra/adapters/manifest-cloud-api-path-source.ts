import { type Result, err, ok } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { ICloudApiPathSource } from '@/sdk/domain/ports/out/cloud-api-path-source';
import { type IUserPoolManifestReader, publishesNoManifest } from '@/sdk/domain/ports/out/user-pool-manifest-reader';

/**
 * Reads the path of an API from the `apis` member of the site's public
 * manifest, through the reader the token source uses, so a call that needs
 * both reads it once. A site that publishes no manifest, or one that does not
 * name the API or its path, was deployed before APIs had paths: the API
 * answers at its name. That answer is kept too, so a site without a manifest
 * is asked once.
 */
export class ManifestCloudApiPathSource implements ICloudApiPathSource {
  private withoutManifest = false;

  constructor(private readonly manifestReader: IUserPoolManifestReader) {}

  async pathOf(apiName: string): Promise<Result<string, WaldeError>> {
    if (this.withoutManifest) {
      return ok(apiName);
    }
    const manifest = await this.manifestReader.read();
    if (manifest.isErr()) {
      if (!publishesNoManifest(manifest.error)) {
        return err(manifest.error);
      }
      this.withoutManifest = true;
      return ok(apiName);
    }
    const apis = manifest.value.apis;
    const entry: unknown = Object.prototype.hasOwnProperty.call(apis, apiName) ? apis[apiName] : undefined;
    const path = typeof entry === 'object' && entry !== null ? (entry as { path?: unknown }).path : undefined;
    return ok(typeof path === 'string' && path !== '' ? path : apiName);
  }
}
