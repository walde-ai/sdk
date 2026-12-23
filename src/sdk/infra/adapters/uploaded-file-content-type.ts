/**
 * The content type of each file extension a UI build or an asset folder
 * carries. The uploads store it with the object, and CloudFront serves the
 * stored type unchanged, so an extension missing here reaches the browser as
 * `UNKNOWN_EXTENSION_CONTENT_TYPE`: a browser refuses a module script of that
 * type, and may ignore a web app manifest.
 */
const CONTENT_TYPES_BY_EXTENSION: ReadonlyMap<string, string> = new Map([
  ['html', 'text/html'],
  ['css', 'text/css'],
  ['js', 'application/javascript'],
  ['mjs', 'application/javascript'],
  ['json', 'application/json'],
  ['webmanifest', 'application/manifest+json'],
  ['wasm', 'application/wasm'],
  ['xml', 'application/xml'],
  ['txt', 'text/plain'],
  ['pdf', 'application/pdf'],
  ['png', 'image/png'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['gif', 'image/gif'],
  ['svg', 'image/svg+xml'],
  ['ico', 'image/x-icon'],
  ['webp', 'image/webp'],
  ['avif', 'image/avif'],
  ['woff', 'font/woff'],
  ['woff2', 'font/woff2'],
  ['ttf', 'font/ttf'],
  ['otf', 'font/otf'],
]);

const UNKNOWN_EXTENSION_CONTENT_TYPE = 'application/octet-stream';

/** The content type an uploaded file is stored with, from its extension, case ignored. */
export function contentTypeOfUploadedFile(filePath: string): string {
  const extension = filePath.slice(filePath.lastIndexOf('.') + 1).toLowerCase();
  return CONTENT_TYPES_BY_EXTENSION.get(extension) ?? UNKNOWN_EXTENSION_CONTENT_TYPE;
}
