import { FormatPart } from './format-part';

/**
 * Format part that validates reference list values: an array of distinct
 * non-empty content ids, the empty array meaning no post referenced.
 */
export class ReferenceListPart implements FormatPart {
  public readonly name: string = 'referenceList';

  /**
   * Validates if the given value is an array of distinct non-empty strings
   * @param value - The value to validate
   * @returns true if the value is an array of non-empty strings with no duplicate
   */
  public validate(value: unknown): boolean {
    if (!Array.isArray(value)) {
      return false;
    }
    const seen = new Set<string>();
    for (const element of value) {
      if (typeof element !== 'string' || element === '' || seen.has(element)) {
        return false;
      }
      seen.add(element);
    }
    return true;
  }
}
