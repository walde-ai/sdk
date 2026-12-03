import { FormatPart } from './format-part';

/**
 * Format part that validates select values: a string, the empty one meaning
 * nothing selected. Membership of the field's options is the server's rule.
 */
export class SelectPart implements FormatPart {
  public readonly name: string = 'select';

  /**
   * Validates if the given value is a string
   * @param value - The value to validate
   * @returns true if the value is a string
   */
  public validate(value: unknown): boolean {
    return typeof value === 'string';
  }
}
