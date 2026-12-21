import { WaldeValidationError } from '@/sdk/domain/errors';
import { validateFilePath } from '@/sdk/domain/entities/files-definition';
import { RESOURCE_NAME_PATTERN } from '@/sdk/domain/entities/resource-names';
import { toSiteOrigin } from '@/sdk/domain/entities/site-origin';

/** The path every public file is served under on the site's origin. */
export const PUBLIC_FILES_ROUTE = '/_walde/files/';

/** The sentence a call of `url` on a private store fails to compile with. */
export type WaldePrivateFilesUrlRefusal = 'this file store is private: mint a downloadTarget from a handler';

/** `walde.files('<name>')` of a public store: the address of each file, computed with no I/O. */
export interface WaldePublicFilesAddress {
  /** The address the site serves the file at, `<origin>/_walde/files/<store>/<path>`. */
  url(path: string): string;
}

/**
 * `walde.files('<name>')` of a private store: `url` does not compile,
 * because a private file has no public address; a handler hands one out
 * through `downloadTarget`.
 */
export interface WaldePrivateFilesAddress {
  url(this: WaldePrivateFilesUrlRefusal, path: string): never;
}

/**
 * What `walde.files('<name>')` answers for the store class the registry
 * names: the `url` method when its `access` is the literal
 * `WaldeFiles.PUBLIC`, and a `url` that refuses to compile otherwise.
 */
export type WaldeFilesAddressOf<TFilesClass> =
  TFilesClass extends { readonly access: infer TAccess }
    ? [TAccess] extends ['public'] ? WaldePublicFilesAddress : WaldePrivateFilesAddress
    : WaldePrivateFilesAddress;

/**
 * `FrontendFilesFuture`: the address of a public store's file on the
 * configured site origin, from the store's name and the path, with no I/O.
 * The frontend knows a store by its name alone, the generated registry
 * typing it: a store class imported into the UI would be renamed by the
 * bundler's minifier, and the name is what the address holds. Whether the
 * store is public is checked at compile time through the registry.
 */
export class FrontendFilesFuture implements WaldePublicFilesAddress {
  constructor(private readonly siteOrigin: string, private readonly storeName: string) {
    if (typeof storeName !== 'string' || !RESOURCE_NAME_PATTERN.test(storeName)) {
      throw new WaldeValidationError(
        `walde.files(name) takes the kebab-case name of a file store, as its file under dev/cloud/src/files names it; received ${typeof storeName === 'string' ? `"${storeName}"` : typeof storeName}.`,
      );
    }
  }

  url(path: string): string {
    validateFilePath(this.storeName, path);
    const encodedPath = path.split('/').map((segment): string => encodeURIComponent(segment)).join('/');
    return `${toSiteOrigin(this.siteOrigin)}${PUBLIC_FILES_ROUTE}${this.storeName}/${encodedPath}`;
  }
}
