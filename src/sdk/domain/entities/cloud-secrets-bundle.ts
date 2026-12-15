/**
 * Wire contract for the encrypted secrets bundle injected into Cloud API
 * Lambdas under `WALDE_SECRETS`.
 *
 * Mirrored in `packages/api` (the SDK never imports the API); a parity test in
 * `packages/api` pins `CLOUD_SECRETS_BUNDLE_VERSION`, `WALDE_SECRETS_VARIABLE`,
 * and `siteSecretAad` between both packages.
 */
export const CLOUD_SECRETS_BUNDLE_VERSION = 1 as const;

export const WALDE_SECRETS_VARIABLE = 'WALDE_SECRETS' as const;

export type CloudSecretCiphertextTuple =
  | readonly [iv: string, ciphertext: string, tag: string]
  | readonly [iv: string, ciphertext: string, tag: string, keyVersion: number];

export interface CloudSecretsBundleV1 {
  readonly v: typeof CLOUD_SECRETS_BUNDLE_VERSION;
  readonly k: number;
  readonly s: Readonly<Record<string, CloudSecretCiphertextTuple>>;
}

export interface SiteSecretAadParams {
  readonly tenantId: string;
  readonly siteId: string;
  readonly name: string;
  readonly keyVersion: number;
}

/**
 * Additional authenticated data (AAD) for AES-256-GCM encryption/decryption of
 * one site secret: UTF-8 encoding of
 * `walde:site-secret:v1:<tenantId>:<siteId>:<name>:<keyVersion>`.
 */
export function siteSecretAad(params: SiteSecretAadParams): Buffer {
  return Buffer.from(
    `walde:site-secret:v1:${params.tenantId}:${params.siteId}:${params.name}:${params.keyVersion}`,
    'utf8',
  );
}

/**
 * SSM Parameter Store parameter name for one version of a site's 256-bit
 * secrets data encryption key.
 */
export function siteSecretKeyParameterName(params: {
  readonly siteId: string;
  readonly keyVersion: number;
}): string {
  return `/walde/sites/${params.siteId}/secrets-dek/${params.keyVersion}`;
}
