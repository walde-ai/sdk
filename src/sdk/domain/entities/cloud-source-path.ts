const CLOUD_PACKAGE_SEGMENT = '/dev/cloud/';

/**
 * A cloud source file as a developer reads it: the path from `dev/cloud` on,
 * with forward slashes, such as `dev/cloud/src/tools/get-order.ts`. A path
 * outside a `dev/cloud` package is answered as it is. The push reads files by
 * absolute path, and its messages name them this way.
 */
export function cloudSourcePathOf(filePath: string): string {
  const posixPath = filePath.split('\\').join('/');
  const start = posixPath.lastIndexOf(CLOUD_PACKAGE_SEGMENT);
  return start === -1 ? posixPath : posixPath.slice(start + 1);
}
