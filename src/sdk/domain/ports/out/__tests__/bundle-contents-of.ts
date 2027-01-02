import type { BundleContents } from '@/sdk/domain/ports/out/bundle-builder';

/** The contents of a finished bundle, for the tests that build none. */
export function bundleContentsOf(code: string | Uint8Array): BundleContents {
  const bytes = typeof code === 'string' ? new TextEncoder().encode(code) : code;
  return { size: bytes.length, read: async () => bytes };
}
