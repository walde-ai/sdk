import { WaldeFilesGrant } from './files-grant';
import { PUBLIC_SAFE_CONTENT_TYPES } from './public-safe-content-types';

/**
 * The static side of any file store class, typed widely: the constructor
 * type `this.cloud().files(...)` and `WaldeFiles.grant()` accept.
 */
export type WaldeFilesClass = typeof WaldeFiles;

/**
 * Where a file store keeps its files: `private` files leave only through a
 * signed download target; `public` files are served to everyone at
 * `/_walde/files/<store>/<path>` on the site's own origin.
 */
export type WaldeFilesAccess = 'private' | 'public';

/**
 * `WaldeFiles`, the base class of every file store a project declares: a
 * place in the site's files bucket where handlers store, read, list and
 * delete files, and hand a private file to a visitor through a short-lived
 * signed address.
 *
 * A public store (`access = WaldeFiles.PUBLIC`) must declare `accept`, every
 * entry an exact member of `WaldeFiles.PUBLIC_SAFE_CONTENT_TYPES`.
 *
 * A file store is one file under `dev/cloud/src/files` exporting one class
 * that extends this one, named as the PascalCase form of the file name with
 * no suffix. Its four settings are static readonly members typed widely
 * with safe defaults, so an empty subclass is a private store that accepts
 * any content type, files up to 10 MiB, and keeps termination protection.
 * A subclass overrides a setting by declaring it again.
 */
export class WaldeFiles {
  /** The files live under the store's private prefix and leave only through a signed download target. */
  static readonly PRIVATE: 'private' = 'private';
  /**
   * The files are served to everyone at `/_walde/files/<store>/<path>` on the
   * site's origin, cached at the edge for five minutes. A public store
   * declares `accept` from `WaldeFiles.PUBLIC_SAFE_CONTENT_TYPES` alone.
   */
  static readonly PUBLIC: 'public' = 'public';
  /**
   * The closed list of content types a public store may accept: raster
   * images, video, audio and fonts, served inline, and `application/pdf`,
   * `text/plain`, `text/csv`, `application/json` and `application/zip`,
   * served as a download.
   */
  static readonly PUBLIC_SAFE_CONTENT_TYPES: readonly string[] = PUBLIC_SAFE_CONTENT_TYPES;
  /** The `accept` setting that admits every content type. */
  static readonly ANY_CONTENT_TYPE: readonly string[] = Object.freeze(['*/*']);
  /** The default `maxSizeBytes`: 10 MiB. */
  static readonly DEFAULT_MAX_SIZE_BYTES: number = 10 * 1024 * 1024;
  /** The largest `maxSizeBytes` a store may declare: 5 GiB, the largest single S3 PUT. */
  static readonly MAX_SIZE_BYTES: number = 5 * 1024 * 1024 * 1024;
  static readonly TERMINATION_PROTECTION_ENABLED: true = true;
  static readonly TERMINATION_PROTECTION_DISABLED: false = false;

  /** Where the store keeps its files: `WaldeFiles.PRIVATE` (the default) or `WaldeFiles.PUBLIC`, fixed once deployed. */
  static readonly access: WaldeFilesAccess = WaldeFiles.PRIVATE;
  /** The content types a write may carry: lowercase `type/subtype` or `type/*` entries, at most 50. */
  static readonly accept: readonly string[] = WaldeFiles.ANY_CONTENT_TYPE;
  /** The largest file a write may store, in bytes, from 1 to `WaldeFiles.MAX_SIZE_BYTES`. */
  static readonly maxSizeBytes: number = WaldeFiles.DEFAULT_MAX_SIZE_BYTES;
  /** While on, a push that stops declaring the store and a site deletion are refused. */
  static readonly terminationProtection: boolean = WaldeFiles.TERMINATION_PROTECTION_ENABLED;

  /**
   * Start a permission grant for this file store class. Chain `.read()`,
   * `.write()` or both and place the result in a Cloud API handler's
   * `readonly permissions`: `read` covers `get`, `read`, `list` and
   * `downloadTarget`, `write` covers `put`, `delete` and `uploadTarget`.
   */
  static grant<TFilesClass extends WaldeFilesClass>(
    this: TFilesClass,
  ): WaldeFilesGrant<TFilesClass, never> {
    return new WaldeFilesGrant<TFilesClass, never>(this, []);
  }
}
