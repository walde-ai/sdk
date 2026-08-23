import { FormatPart } from './format-part';

/**
 * Format part that validates finite JSON numbers.
 *
 * Booleans, numeric strings, null, undefined, objects, arrays, and the
 * non-finite numbers NaN, Infinity, and negative Infinity are all invalid.
 */
export class NumberPart implements FormatPart {
  public readonly name: string = 'number';

  /**
   * Validates if the given value is a finite number
   * @param value - The value to validate
   * @returns true if the value is a finite number, including zero, negatives, and fractions
   */
  public validate(value: unknown): boolean {
    return typeof value === 'number' && Number.isFinite(value);
  }
}
