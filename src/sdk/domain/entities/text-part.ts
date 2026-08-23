import { FormatPart } from './format-part';

/**
 * Format part that validates multiline plain text values (string values)
 */
export class TextPart implements FormatPart {
  public readonly name: string = 'text';

  /**
   * Validates if the given value is a string
   * @param value - The value to validate
   * @returns true if the value is a string, including the empty string and multiline text
   */
  public validate(value: unknown): boolean {
    return typeof value === 'string';
  }
}
