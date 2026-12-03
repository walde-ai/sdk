import { Result, ok, err } from '@/std';

/**
 * The plain wire shape of a resolved future. The SDK's `Result` carries
 * methods, which do not structured-clone, so results crossing a mediation
 * boundary (service worker message plane, IndexedDB command cache) travel in
 * this serialized form and are reconstructed into a real `Result` at the
 * consuming seam.
 */
export type SerializedResult =
  | { ok: true; value: unknown }
  | { ok: false; error: string };

/**
 * Converts a real `Result` into its structured-clone-safe serialized shape.
 */
export function serializeResult(result: Result<unknown, string>): SerializedResult {
  if (result.isOk()) {
    return { ok: true, value: result.value };
  }
  return { ok: false, error: result.error };
}

/**
 * Reconstructs a real `Result` from its serialized shape.
 */
export function deserializeResult<T = unknown>(serialized: SerializedResult): Result<T, string> {
  if (serialized.ok) {
    return ok(serialized.value as T);
  }
  return err(serialized.error);
}
