const ASCII_CONTROL_LIMIT = 32;
const ASCII_DELETE = 127;
const ASCII_BACKSLASH = 92;

function hasForbiddenCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < ASCII_CONTROL_LIMIT || code === ASCII_DELETE || code === ASCII_BACKSLASH) {
      return true;
    }
  }
  return false;
}

/**
 * Normalizes a redirect target to a same-origin path (`pathname + search +
 * hash`), or answers `null` when it is not one. The rule is the one
 * `redirectBack()` of `@walde.ai/vue` applies to the `redirect` query: a single
 * string that starts with exactly one `/`, carries no backslash or control
 * character, and parses to `origin`.
 */
export function safeRedirectPath(raw: unknown, origin: string): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  if (raw.length === 0 || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) {
    return null;
  }
  if (hasForbiddenCharacter(raw)) {
    return null;
  }
  try {
    const base = new URL(origin);
    if (base.origin === 'null') {
      return null;
    }
    const parsed = new URL(raw, base.origin);
    if (parsed.origin !== base.origin) {
      return null;
    }
    const normalized = `${parsed.pathname}${parsed.search}${parsed.hash}`;
    if (!normalized.startsWith('/') || normalized.startsWith('//')) {
      return null;
    }
    return normalized;
  } catch {
    return null;
  }
}
