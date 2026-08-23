import { FormatPart } from './format-part';

/**
 * Format part that validates ISO-8601 calendar dates.
 *
 * A valid value is the empty string (meaning "no date") or a ten-character
 * string of the `YYYY-MM-DD` shape where the month is 01 through 12 and the
 * day is a real calendar day of that month and year (February 29 is valid
 * only in leap years).
 */
export class DatePart implements FormatPart {
  public readonly name: string = 'date';

  /**
   * Validates if the given value is a calendar date or the empty string
   * @param value - The value to validate
   * @returns true if the value is the empty string or a valid ISO-8601 calendar date
   */
  public validate(value: unknown): boolean {
    if (typeof value !== 'string') {
      return false;
    }
    if (value === '') {
      return true;
    }

    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (match === null) {
      return false;
    }

    const year = parseInt(match[1], 10);
    const month = parseInt(match[2], 10);
    const day = parseInt(match[3], 10);

    if (month < 1 || month > 12) {
      return false;
    }

    return day >= 1 && day <= this.daysInMonth(year, month);
  }

  /**
   * Computes the number of days of a month of a year
   * @param year - The four-digit year
   * @param month - The month, 1 through 12
   * @returns The last calendar day of the month
   */
  private daysInMonth(year: number, month: number): number {
    if (month === 2) {
      return this.isLeapYear(year) ? 29 : 28;
    }
    if (month === 4 || month === 6 || month === 9 || month === 11) {
      return 30;
    }
    return 31;
  }

  /**
   * Checks if a year is a leap year under the Gregorian rule
   * @param year - The four-digit year
   * @returns true if the year is a leap year
   */
  private isLeapYear(year: number): boolean {
    return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  }
}
