import { FormatPart } from './format-part';

/**
 * Length of the site-relative asset URL prefix every image value must carry
 * after its first character onward when it is not the empty string.
 */
const ASSET_URL_PREFIX = 'assets/';

/**
 * Format part that validates image values.
 *
 * A valid value is the empty string (meaning "no image selected") or a
 * non-empty string holding the site-relative URL of an uploaded asset: the
 * first seven characters must be exactly `assets/` (case-sensitive) followed
 * by at least one further character.
 */
export class ImagePart implements FormatPart {
  public readonly name: string = 'image';

  /**
   * Validates if the given value is an asset URL or the empty string
   * @param value - The value to validate
   * @returns true if the value is the empty string or a site-relative `assets/` URL
   */
  public validate(value: unknown): boolean {
    if (typeof value !== 'string') {
      return false;
    }
    if (value === '') {
      return true;
    }
    return value.length > ASSET_URL_PREFIX.length && value.startsWith(ASSET_URL_PREFIX);
  }
}
