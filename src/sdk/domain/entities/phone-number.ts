/** The calling codes of two digits (ITU-T E.164). A code that starts with 1 or 7 has one, every other three. */
const TWO_DIGIT_CODES = new Set([
  20, 27, 30, 31, 32, 33, 34, 36, 39, 40, 41, 43, 44, 45, 46, 47, 48, 49, 51, 52, 53, 54, 55, 56, 57, 58, 60, 61, 62, 63, 64, 65, 66,
  81, 82, 84, 86, 90, 91, 92, 93, 94, 95, 98,
].map(String));

/** How many digits each group has, by the digits after the calling code. */
const GROUPS: Readonly<Record<number, readonly number[]>> = { 7: [3, 4], 8: [4, 4], 9: [3, 3, 3], 10: [3, 3, 4], 11: [3, 4, 4], 12: [4, 4, 4] };

/**
 * An E.164 number in groups a person can read: `+390230561180` becomes
 * `+39 02 3056 1180`. The groups follow the length, not the rules of each
 * country; a text that is no E.164 number comes back as it is.
 */
export function formatPhoneNumber(phoneNumber: string): string {
  const digits = /^\+([1-9]\d{6,14})$/.exec(phoneNumber)?.[1];
  if (digits === undefined) return phoneNumber;
  const codeLength = /^[17]/.test(digits) ? 1 : TWO_DIGIT_CODES.has(digits.slice(0, 2)) ? 2 : 3;
  const rest = digits.slice(codeLength);
  // An area code that starts with 0, as in Italy.
  const sizes = rest.length === 10 && rest.startsWith('0') ? [2, 4, 4] : GROUPS[rest.length] ?? [rest.length];
  let start = 0;
  const groups = sizes.map((size) => rest.slice(start, start += size));
  return `+${[digits.slice(0, codeLength), ...groups].join(' ')}`;
}
