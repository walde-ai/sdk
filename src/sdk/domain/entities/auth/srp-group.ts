import { WaldeConfigurationError, WaldeValidationError } from '@/sdk/domain/errors';
import type { ISrpCrypto } from '@/sdk/domain/ports/out/srp-crypto';

/**
 * 3072-bit MODP prime from RFC 3526 (Group 15) used by Amazon Cognito SRP.
 */
const N_HEX =
  'FFFFFFFFFFFFFFFFC90FDAA22168C234C4C6628B80DC1CD1' +
  '29024E088A67CC74020BBEA63B139B22514A08798E3404DD' +
  'EF9519B3CD3A431B302B0A6DF25F14374FE1356D6D51C245' +
  'E485B576625E7EC6F44C42E9A637ED6B0BFF5CB6F406B7ED' +
  'EE386BFB5A899FA5AE9F24117C4B1FE649286651ECE45B3D' +
  'C2007CB8A163BF0598DA48361C55D39A69163FA8FD24CF5F' +
  '83655D23DCA3AD961C62F356208552BB9ED529077096966D' +
  '670C354E4ABC9804F1746C08CA18217C32905E462E36CE3B' +
  'E39E772C180E86039B2783A2EC07A28FB5C55DF06F4C52C9' +
  'DE2BCBF6955817183995497CEA956AE515D2261898FA0510' +
  '15728E5A8AAAC42DAD33170D04507A33A85521ABDF1CBA64' +
  'ECFB850458DBEF0A8AEA71575D060C7DB3970F85A6E1E4C7' +
  'ABF5AE8CDB0933D71E8C94E04A25619DCEE3D2261AD2EE6B' +
  'F12FFA06D98A0864D87602733EC86A64521F2B18177B200C' +
  'BBE117577A615D6C770988C0BAD946E208E24FA074E5AB31' +
  '43DB5BFCE0FD108E4B82D120A93AD2CAFFFFFFFFFFFFFFFF';

const HKDF_INFO_LABEL = 'Caldera Derived Key';
const HEX_MSB_REGEX = /^[89a-f]/i;
const VALID_HEX_REGEX = /^[0-9a-f]+$/i;
const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

const WEEK_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const COGNITO_TIMESTAMP_PATTERN =
  /^(Sun|Mon|Tue|Wed|Thu|Fri|Sat) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) ([1-9]|[12]\d|3[01]) (\d{2}):(\d{2}):(\d{2}) UTC (\d{4})$/;

const TEXT_ENCODER = new TextEncoder();

/**
 * Pure SRP group mathematics and encoding rules matching Cognito's reference
 * library (`amazon-cognito-identity-js` 6.3). Browser- and Node-safe with zero
 * Node-only imports.
 */
export class CognitoSrpGroup {
  static readonly N: bigint = BigInt(`0x${N_HEX}`);
  static readonly G: bigint = 2n;

  /**
   * Minimal even-length lowercase hex of a non-negative `bigint`, prefixed
   * with `00` when the most significant nibble is 8 or higher (Java BigInteger
   * two's-complement positive encoding used by Cognito).
   */
  static padHex(value: bigint): string {
    if (value < 0n) {
      throw new WaldeValidationError('CognitoSrpGroup.padHex requires a non-negative integer');
    }
    let hex = value.toString(16);
    if (hex.length % 2 !== 0) {
      hex = `0${hex}`;
    }
    if (HEX_MSB_REGEX.test(hex)) {
      hex = `00${hex}`;
    }
    return hex;
  }

  static hexToBytes(hex: string): Uint8Array {
    if (hex.length === 0 || hex.length % 2 !== 0 || !VALID_HEX_REGEX.test(hex)) {
      throw new WaldeValidationError('Invalid even-length hexadecimal string');
    }
    const bytes = new Uint8Array(hex.length / 2);
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    }
    return bytes;
  }

  static bytesToHex(bytes: Uint8Array): string {
    let out = '';
    for (let i = 0; i < bytes.length; i += 1) {
      out += bytes[i].toString(16).padStart(2, '0');
    }
    return out;
  }

  static bytesToBigInt(bytes: Uint8Array): bigint {
    if (bytes.length === 0) {
      return 0n;
    }
    return BigInt(`0x${CognitoSrpGroup.bytesToHex(bytes)}`);
  }

  static hexToBigInt(hex: string): bigint {
    const trimmed = hex.trim();
    if (trimmed.length === 0 || !VALID_HEX_REGEX.test(trimmed)) {
      throw new WaldeValidationError('Invalid hexadecimal integer');
    }
    return BigInt(`0x${trimmed}`);
  }

  static utf8ToBytes(value: string): Uint8Array {
    return TEXT_ENCODER.encode(value);
  }

  static concatBytes(parts: readonly Uint8Array[]): Uint8Array {
    let total = 0;
    for (const part of parts) {
      total += part.length;
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const part of parts) {
      merged.set(part, offset);
      offset += part.length;
    }
    return merged;
  }

  static bytesToBase64(bytes: Uint8Array): string {
    let out = '';
    for (let i = 0; i < bytes.length; i += 3) {
      const b0 = bytes[i];
      const hasB1 = i + 1 < bytes.length;
      const hasB2 = i + 2 < bytes.length;
      const b1 = hasB1 ? bytes[i + 1] : 0;
      const b2 = hasB2 ? bytes[i + 2] : 0;

      out += BASE64_ALPHABET[b0 >>> 2];
      out += BASE64_ALPHABET[((b0 & 0x03) << 4) | (b1 >>> 4)];
      out += hasB1 ? BASE64_ALPHABET[((b1 & 0x0f) << 2) | (b2 >>> 6)] : '=';
      out += hasB2 ? BASE64_ALPHABET[b2 & 0x3f] : '=';
    }
    return out;
  }

  static base64ToBytes(encoded: string): Uint8Array {
    const cleaned = encoded.trim();
    if (cleaned.length === 0) {
      return new Uint8Array(0);
    }
    if (cleaned.length % 4 !== 0) {
      throw new WaldeValidationError('Invalid base64 string length');
    }
    const output: number[] = [];
    for (let i = 0; i < cleaned.length; i += 4) {
      const c0 = BASE64_ALPHABET.indexOf(cleaned[i]);
      const c1 = BASE64_ALPHABET.indexOf(cleaned[i + 1]);
      const c2 = cleaned[i + 2] === '=' ? -1 : BASE64_ALPHABET.indexOf(cleaned[i + 2]);
      const c3 = cleaned[i + 3] === '=' ? -1 : BASE64_ALPHABET.indexOf(cleaned[i + 3]);
      if (
        c0 === -1 ||
        c1 === -1 ||
        (cleaned[i + 2] !== '=' && c2 === -1) ||
        (cleaned[i + 3] !== '=' && c3 === -1)
      ) {
        throw new WaldeValidationError('Invalid base64 character');
      }
      output.push((c0 << 2) | (c1 >> 4));
      if (c2 !== -1) {
        output.push(((c1 & 0x0f) << 4) | (c2 >> 2));
      }
      if (c3 !== -1) {
        output.push(((c2 & 0x03) << 6) | c3);
      }
    }
    return new Uint8Array(output);
  }

  static modPositive(value: bigint, modulus: bigint): bigint {
    const remainder = value % modulus;
    return remainder < 0n ? remainder + modulus : remainder;
  }

  /**
   * Square-and-multiply modular exponentiation over native `BigInt`.
   * Reduces the base to its non-negative residue modulo `modulus` before
   * exponentiation.
   */
  static modPow(base: bigint, exponent: bigint, modulus: bigint): bigint {
    if (modulus <= 0n) {
      throw new WaldeValidationError('Modulus must be positive');
    }
    if (exponent < 0n) {
      throw new WaldeValidationError('Exponent must be non-negative');
    }
    if (modulus === 1n) {
      return 0n;
    }
    let result = 1n;
    let currentBase = CognitoSrpGroup.modPositive(base, modulus);
    let currentExp = exponent;
    while (currentExp > 0n) {
      if ((currentExp & 1n) === 1n) {
        result = (result * currentBase) % modulus;
      }
      currentExp >>= 1n;
      currentBase = (currentBase * currentBase) % modulus;
    }
    return result;
  }

  static extractPoolName(userPoolId: string): string {
    const underscoreIndex = userPoolId.indexOf('_');
    if (underscoreIndex === -1 || underscoreIndex === userPoolId.length - 1) {
      throw new WaldeConfigurationError(
        `Invalid userPoolId "${userPoolId}": expected "<prefix>_<poolName>".`,
        { userPoolId },
      );
    }
    return userPoolId.slice(underscoreIndex + 1);
  }

  static async computeK(crypto: ISrpCrypto): Promise<bigint> {
    const input = CognitoSrpGroup.hexToBytes(
      `${CognitoSrpGroup.padHex(CognitoSrpGroup.N)}${CognitoSrpGroup.padHex(CognitoSrpGroup.G)}`,
    );
    const digest = await crypto.sha256(input);
    return CognitoSrpGroup.bytesToBigInt(digest);
  }

  static async computeU(params: {
    readonly crypto: ISrpCrypto;
    readonly largeA: bigint;
    readonly largeB: bigint;
  }): Promise<bigint> {
    const input = CognitoSrpGroup.hexToBytes(
      `${CognitoSrpGroup.padHex(params.largeA)}${CognitoSrpGroup.padHex(params.largeB)}`,
    );
    const digest = await params.crypto.sha256(input);
    return CognitoSrpGroup.bytesToBigInt(digest);
  }

  static async computeX(params: {
    readonly crypto: ISrpCrypto;
    readonly poolName: string;
    readonly username: string;
    readonly password: string;
    readonly salt: bigint;
  }): Promise<bigint> {
    const identityPasswordBytes = CognitoSrpGroup.utf8ToBytes(
      `${params.poolName}${params.username}:${params.password}`,
    );
    const innerHashHex = CognitoSrpGroup.bytesToHex(await params.crypto.sha256(identityPasswordBytes));
    const outerBytes = CognitoSrpGroup.hexToBytes(`${CognitoSrpGroup.padHex(params.salt)}${innerHashHex}`);
    const outerHash = await params.crypto.sha256(outerBytes);
    return CognitoSrpGroup.bytesToBigInt(outerHash);
  }

  static async computeHkdfKey(params: {
    readonly crypto: ISrpCrypto;
    readonly sharedSecret: bigint;
    readonly scramblingParam: bigint;
  }): Promise<Uint8Array> {
    const ikm = CognitoSrpGroup.hexToBytes(CognitoSrpGroup.padHex(params.sharedSecret));
    const salt = CognitoSrpGroup.hexToBytes(CognitoSrpGroup.padHex(params.scramblingParam));
    const prk = await params.crypto.hmacSha256(salt, ikm);
    const info = CognitoSrpGroup.concatBytes([
      CognitoSrpGroup.utf8ToBytes(HKDF_INFO_LABEL),
      new Uint8Array([1]),
    ]);
    const okm = await params.crypto.hmacSha256(prk, info);
    return okm.slice(0, 16);
  }

  static async computePasswordClaimSignature(params: {
    readonly crypto: ISrpCrypto;
    readonly key: Uint8Array;
    readonly poolName: string;
    readonly username: string;
    readonly secretBlockBase64: string;
    readonly timestamp: string;
  }): Promise<string> {
    const payload = CognitoSrpGroup.concatBytes([
      CognitoSrpGroup.utf8ToBytes(params.poolName),
      CognitoSrpGroup.utf8ToBytes(params.username),
      CognitoSrpGroup.base64ToBytes(params.secretBlockBase64),
      CognitoSrpGroup.utf8ToBytes(params.timestamp),
    ]);
    const mac = await params.crypto.hmacSha256(params.key, payload);
    return CognitoSrpGroup.bytesToBase64(mac);
  }

  /**
   * Formats a UTC instant in Cognito's exact `TIMESTAMP` format:
   * `ddd MMM D HH:mm:ss UTC YYYY` (single-digit day is NOT zero-padded).
   */
  static formatTimestamp(date: Date): string {
    const weekDay = WEEK_NAMES[date.getUTCDay()];
    const month = MONTH_NAMES[date.getUTCMonth()];
    const day = date.getUTCDate();
    const hours = String(date.getUTCHours()).padStart(2, '0');
    const minutes = String(date.getUTCMinutes()).padStart(2, '0');
    const seconds = String(date.getUTCSeconds()).padStart(2, '0');
    const year = date.getUTCFullYear();
    return `${weekDay} ${month} ${day} ${hours}:${minutes}:${seconds} UTC ${year}`;
  }

  /**
   * Strictly parses Cognito's `ddd MMM D HH:mm:ss UTC YYYY` timestamp format.
   * Returns `null` for malformed strings or mismatched calendar dates/weekdays.
   */
  static parseTimestamp(value: string): Date | null {
    const match = value.match(COGNITO_TIMESTAMP_PATTERN);
    if (match === null) {
      return null;
    }
    const weekDay = match[1];
    const monthIndex = MONTH_NAMES.indexOf(match[2] as (typeof MONTH_NAMES)[number]);
    const day = Number.parseInt(match[3], 10);
    const hours = Number.parseInt(match[4], 10);
    const minutes = Number.parseInt(match[5], 10);
    const seconds = Number.parseInt(match[6], 10);
    const year = Number.parseInt(match[7], 10);

    if (hours > 23 || minutes > 59 || seconds > 59) {
      return null;
    }
    const parsed = new Date(Date.UTC(year, monthIndex, day, hours, minutes, seconds));
    if (
      parsed.getUTCFullYear() !== year ||
      parsed.getUTCMonth() !== monthIndex ||
      parsed.getUTCDate() !== day ||
      WEEK_NAMES[parsed.getUTCDay()] !== weekDay
    ) {
      return null;
    }
    return parsed;
  }

  static constantTimeEqual(left: Uint8Array, right: Uint8Array): boolean {
    if (left.length !== right.length) {
      return false;
    }
    let diff = 0;
    for (let i = 0; i < left.length; i += 1) {
      diff |= left[i] ^ right[i];
    }
    return diff === 0;
  }
}
