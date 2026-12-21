/** One file part of a multipart form: its declared content type and its bytes. */
export interface LocalMultipartFile {
  readonly contentType: string;
  readonly bytes: Buffer;
}

/** A multipart form as the dev server's upload route reads it: the text fields in order, and the one `file` part. */
export interface LocalMultipartForm {
  readonly fields: ReadonlyMap<string, string>;
  readonly file: LocalMultipartFile | null;
}

const BOUNDARY_PARAMETER = /(?:^|;)\s*boundary=(?:"([^"]+)"|([^;\s]+))/i;
const HEADER_SEPARATOR = Buffer.from('\r\n\r\n');

/** The boundary of a `multipart/form-data` content type, or `null` when the header names another type or none. */
export function multipartBoundaryOf(contentType: string | undefined): string | null {
  if (contentType === undefined || !/^multipart\/form-data\s*(;|$)/i.test(contentType.trim())) {
    return null;
  }
  const match = BOUNDARY_PARAMETER.exec(contentType);
  if (match === null) {
    return null;
  }
  return match[1] ?? match[2];
}

function partHeaders(raw: string): Map<string, string> {
  const headers = new Map<string, string>();
  for (const line of raw.split('\r\n')) {
    const colon = line.indexOf(':');
    if (colon > 0) {
      headers.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim());
    }
  }
  return headers;
}

function dispositionName(disposition: string | undefined): string | null {
  if (disposition === undefined) {
    return null;
  }
  const match = /;\s*name="([^"]*)"/i.exec(disposition) ?? /;\s*name=([^;\s]+)/i.exec(disposition);
  return match === null ? null : match[1];
}

/**
 * Read the `multipart/form-data` body of an upload to `walde dev`, the
 * form a page posts with `walde.files().upload`: every part before the
 * file is a text field, and the part named `file` is the file. Returns
 * `null` for a body that is not a well-formed form with that boundary.
 * Fields after the file part are ignored, as the storage ignores them.
 */
export function readMultipartForm(body: Buffer, boundary: string): LocalMultipartForm | null {
  const delimiter = Buffer.from(`--${boundary}`);
  const fields = new Map<string, string>();
  let file: LocalMultipartFile | null = null;
  let cursor = body.indexOf(delimiter);
  if (cursor !== 0) {
    return null;
  }
  while (true) {
    const afterDelimiter = cursor + delimiter.length;
    if (body.subarray(afterDelimiter, afterDelimiter + 2).toString() === '--') {
      return { fields, file };
    }
    if (body.subarray(afterDelimiter, afterDelimiter + 2).toString() !== '\r\n') {
      return null;
    }
    const headersStart = afterDelimiter + 2;
    const headersEnd = body.indexOf(HEADER_SEPARATOR, headersStart);
    if (headersEnd < 0) {
      return null;
    }
    const next = body.indexOf(Buffer.from(`\r\n--${boundary}`), headersEnd + HEADER_SEPARATOR.length);
    if (next < 0) {
      return null;
    }
    const headers = partHeaders(body.subarray(headersStart, headersEnd).toString('utf8'));
    const name = dispositionName(headers.get('content-disposition'));
    const content = body.subarray(headersEnd + HEADER_SEPARATOR.length, next);
    if (name === null) {
      return null;
    }
    if (name === 'file') {
      if (file === null) {
        file = { contentType: headers.get('content-type') ?? 'application/octet-stream', bytes: Buffer.from(content) };
      }
    } else if (file === null) {
      fields.set(name, content.toString('utf8'));
    }
    cursor = next + 2;
  }
}
