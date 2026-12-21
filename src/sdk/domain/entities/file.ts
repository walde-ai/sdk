/**
 * Represents a file with its relative path and content
 */
export class File {
  /**
   * Creates a new File instance
   * @param path - The relative path of the file
   * @param content - The file content as Buffer
   */
  constructor(
    public readonly path: string,
    public readonly content: Buffer
  ) {}
}

/**
 * One file of a file store, as `put` and `get` answer it: its path inside
 * the store, its size in bytes, the content type it was written with
 * (verbatim), and the instant it was last written, ISO 8601 in UTC.
 */
export interface WaldeFile {
  readonly path: string;
  readonly size: number;
  readonly contentType: string;
  readonly modifiedAt: string;
}

/**
 * One file of a listing. A listing does not read the content type, so an
 * item carries the path, the size and the modification instant alone.
 */
export interface WaldeFileSummary {
  readonly path: string;
  readonly size: number;
  readonly modifiedAt: string;
}

/** What `read` loads: the content type, the size, and the bytes. */
export interface WaldeFileBody {
  readonly contentType: string;
  readonly size: number;
  readonly body: Uint8Array;
}

/** One page of `list`: the files in the order the storage lists keys, and the cursor of the next page, `''` on the last. */
export interface WaldeFilesPage {
  readonly items: readonly WaldeFileSummary[];
  readonly nextCursor: string;
}

/**
 * A short-lived address that hands one private file to a visitor: plain
 * data a Cloud API returns as it is. The `url` is opaque and names one
 * file; it works until `expiresAt`, five minutes after it was minted.
 */
export interface WaldeDownloadTarget {
  readonly path: string;
  readonly url: string;
  readonly expiresAt: string;
}

/**
 * A short-lived form a page posts one file with, straight to the storage:
 * plain data a Cloud API returns as it is, and only `walde.files().upload`
 * sends. `url` and `fields` are opaque: they name one file, one content
 * type and one size range, and the storage refuses any other upload. The
 * target works, for that one file, until `expiresAt`, ten minutes after it
 * was minted.
 */
export interface WaldeUploadTarget {
  readonly path: string;
  readonly method: 'POST';
  readonly url: string;
  readonly fields: Readonly<Record<string, string>>;
  readonly expiresAt: string;
}
