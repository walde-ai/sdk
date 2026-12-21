/**
 * The content types a public file store may accept (spec
 * issues/2026-12-18-file-storage, part 2): the closed list of types a
 * site's own origin serves without letting a file run script there. Raster
 * images, video, audio and fonts are served inline; the five document
 * types download. `text/html`, `application/xhtml+xml`, `image/svg+xml`,
 * `text/xml` and `application/xml` are deliberately absent.
 *
 * This file imports nothing: `packages/api` keeps a copy in
 * `domain/entities/files/public-safe-content-types.ts` and a parity test
 * transpiles this one to compare them. Add a member to both in one change.
 */
export const PUBLIC_SAFE_CONTENT_TYPES: readonly string[] = Object.freeze([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/bmp',
  'image/x-icon',
  'image/vnd.microsoft.icon',
  'image/heic',
  'image/heif',
  'image/tiff',
  'video/mp4',
  'video/webm',
  'video/ogg',
  'video/quicktime',
  'audio/mpeg',
  'audio/mp4',
  'audio/ogg',
  'audio/wav',
  'audio/webm',
  'audio/aac',
  'audio/flac',
  'font/woff',
  'font/woff2',
  'font/ttf',
  'font/otf',
  'application/pdf',
  'text/plain',
  'text/csv',
  'application/json',
  'application/zip',
]);

/**
 * The members of `PUBLIC_SAFE_CONTENT_TYPES` a browser is shown inline: the
 * image, video, audio and font types, in the same order. Every other
 * response of a public file store carries `Content-Disposition: attachment`.
 */
export const PUBLIC_INLINE_CONTENT_TYPES: readonly string[] = Object.freeze(
  PUBLIC_SAFE_CONTENT_TYPES.filter((contentType): boolean => /^(image|video|audio|font)\//.test(contentType)),
);
