import { createHmac, randomBytes, timingSafeEqual } from 'crypto';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const TOTP_STEP_MS = 30_000;
const TOTP_DIGITS = 6;
const SECRET_BYTE_LENGTH = 20; // 160 bits -> 32 base32 chars
const SIX_DIGIT_PATTERN = /^\d{6}$/;

function encodeBase32(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < bytes.length; i += 1) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      output += BASE32_ALPHABET[(value >>> bits) & 0x1f];
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 0x1f];
  }
  return output;
}

function decodeBase32(encoded: string): Buffer {
  const normalized = encoded.toUpperCase().replace(/=+$/, '');
  let bits = 0;
  let value = 0;
  const output: number[] = [];
  for (let i = 0; i < normalized.length; i += 1) {
    const index = BASE32_ALPHABET.indexOf(normalized[i]);
    if (index === -1) {
      throw new Error('Invalid base32 TOTP secret');
    }
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      output.push((value >>> bits) & 0xff);
    }
  }
  return Buffer.from(output);
}

/**
 * RFC 6238 TOTP implementation (SHA-1, 6 digits, 30-second steps, +/- 1 step
 * tolerance) so real authenticator apps work seamlessly against `walde dev`.
 */
export class LocalTotp {
  generateSecret(): string {
    return encodeBase32(randomBytes(SECRET_BYTE_LENGTH));
  }

  generateCode(params: { readonly secret: string; readonly timestampMs: number }): string {
    const counter = Math.floor(params.timestampMs / TOTP_STEP_MS);
    return this.codeForCounter(decodeBase32(params.secret), counter);
  }

  verifyCode(params: {
    readonly secret: string;
    readonly code: string;
    readonly timestampMs: number;
  }): boolean {
    if (!SIX_DIGIT_PATTERN.test(params.code) || params.secret.length === 0) {
      return false;
    }
    let key: Buffer;
    try {
      key = decodeBase32(params.secret);
    } catch {
      return false;
    }

    const providedBuf = Buffer.from(params.code, 'utf8');
    const baseCounter = Math.floor(params.timestampMs / TOTP_STEP_MS);

    for (const delta of [-1, 0, 1]) {
      const candidate = this.codeForCounter(key, baseCounter + delta);
      const candidateBuf = Buffer.from(candidate, 'utf8');
      if (timingSafeEqual(providedBuf, candidateBuf)) {
        return true;
      }
    }
    return false;
  }

  private codeForCounter(key: Buffer, counter: number): string {
    const counterBuf = Buffer.alloc(8);
    counterBuf.writeUInt32BE(Math.floor(counter / 0x1_0000_0000), 0);
    counterBuf.writeUInt32BE(counter >>> 0, 4);

    const hmac = createHmac('sha1', key).update(counterBuf).digest();
    const offset = hmac[hmac.length - 1] & 0x0f;
    const binary =
      ((hmac[offset] & 0x7f) << 24) |
      ((hmac[offset + 1] & 0xff) << 16) |
      ((hmac[offset + 2] & 0xff) << 8) |
      (hmac[offset + 3] & 0xff);
    return String(binary % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, '0');
  }
}
