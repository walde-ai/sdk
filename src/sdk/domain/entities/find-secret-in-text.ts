/** A declared secret with its value. */
export interface NamedSecret {
  readonly name: string;
  readonly value: string;
}

/**
 * The name of the first secret whose value a JSON text contains, in the form
 * the value takes inside a JSON string; null when there is none. A secret
 * without characters is skipped. It finds a secret as it is stored: one that
 * was encoded, split or shortened is not found.
 */
export function findSecretInText(text: string, secrets: readonly NamedSecret[]): string | null {
  const found = secrets.find(({ value }) => value !== '' && text.includes(JSON.stringify(value).slice(1, -1)));
  return found === undefined ? null : found.name;
}
