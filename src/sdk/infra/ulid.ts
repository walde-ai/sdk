const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** A new ULID: 48 bits of time and 80 random bits, on Node and in a browser. */
export function mintUlid(now: () => number = Date.now): string {
  let time = Math.max(0, Math.floor(now()));
  let timePart = '';
  for (let index = 0; index < 10; index++) {
    timePart = CROCKFORD[time % 32] + timePart;
    time = Math.floor(time / 32);
  }
  const random = new Uint8Array(16);
  globalThis.crypto.getRandomValues(random);
  let randomPart = '';
  for (let index = 0; index < 16; index++) {
    randomPart += CROCKFORD[(random[index] ?? 0) % 32];
  }
  return timePart + randomPart;
}
