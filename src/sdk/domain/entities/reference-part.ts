import { FormatPart } from './format-part';

/**
 * Format part that validates reference values: the empty string, meaning no
 * post referenced, or a non-empty content id. The target checks are the
 * server's rules.
 */
export class ReferencePart implements FormatPart {
  public readonly name: string = 'reference';

  /**
   * Validates if the given value is the empty string or a non-empty string
   * @param value - The value to validate
   * @returns true if the value is a string
   */
  public validate(value: unknown): boolean {
    return typeof value === 'string';
  }
}
