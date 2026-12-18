/**
 * A JSON Merge Patch (RFC 7396) of a properties type: every member optional,
 * a nested object patched member by member, `null` deleting a member, and
 * any other value, arrays included, replacing it.
 */
export type WaldeJsonMergePatch<T> = T extends readonly unknown[]
  ? T
  : T extends Record<string, unknown>
    ? { [K in keyof T]?: WaldeJsonMergePatchMember<T[K]> }
    : T;

type WaldeJsonMergePatchMember<T> = T extends readonly unknown[]
  ? T | null
  : T extends Record<string, unknown>
    ? WaldeJsonMergePatch<T> | Exclude<T, Record<string, unknown>> | null
    : T | null;

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Apply a JSON Merge Patch (RFC 7396) to a target and return the result,
 * leaving both inputs unchanged. A patch that is not an object replaces the
 * target; an object patch merges into the target (an object, or `{}` when the
 * target is not one): a `null` member deletes that member, an object member
 * merges recursively, and any other member replaces it. The API mirrors this
 * function, and both pass the shared fixture
 * `packages/api/src/domain/entities/chart/json-merge-patch.fixtures.json`.
 */
export function applyJsonMergePatch(target: unknown, patch: unknown): unknown {
  if (!isJsonObject(patch)) {
    return patch;
  }
  const result: Record<string, unknown> = isJsonObject(target) ? { ...target } : {};
  for (const [name, value] of Object.entries(patch)) {
    if (value === null) {
      delete result[name];
    } else {
      result[name] = applyJsonMergePatch(result[name], value);
    }
  }
  return result;
}
