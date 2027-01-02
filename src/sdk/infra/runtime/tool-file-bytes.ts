/** The bytes of a file that a handler hands over, which JavaScript code can call with anything. */
export function toolFileBytesOf(body: unknown): Uint8Array {
  if (typeof body === 'string') {
    return new TextEncoder().encode(body);
  }
  if (body instanceof Uint8Array) {
    return body;
  }
  throw new TypeError('The body of a file is a Uint8Array or a text.');
}
