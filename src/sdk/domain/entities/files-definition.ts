import { WaldeValidationError } from '@/sdk/domain/errors/walde-validation-error';
import { WaldeFilesError } from '@/sdk/domain/errors/walde-files-error';
import type { WaldeFilesAccess, WaldeFilesClass } from './files';
import { filesPrefix } from './resource-names';

/** The most segments a file path holds. */
export const FILE_PATH_MAX_SEGMENTS = 10;
/** The most UTF-8 bytes a file path holds. */
export const FILE_PATH_MAX_BYTES = 512;
/** One segment of a path: a letter or a digit, then letters, digits, `.`, `_` or `-`, up to 128 characters. */
const FILE_PATH_SEGMENT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
/** The most characters a write's content type holds. */
const CONTENT_TYPE_MAX_LENGTH = 255;
/** A content type a write may carry: printable ASCII with a `/`, no control character. */
const WRITE_CONTENT_TYPE_PATTERN = /^[\x21-\x7e][\x20-\x7e]*$/;

/** The rule a path follows, in the words every refusal quotes. */
export const FILE_PATH_RULE = 'a path is 1 to 10 segments joined by "/"; a segment starts with a letter or a digit and continues with letters, digits, ".", "_" or "-", up to 128 characters; the whole path is at most 512 UTF-8 bytes';

function pathError(storeName: string, path: unknown, detail: string): WaldeValidationError {
  return new WaldeValidationError(
    `The path ${typeof path === 'string' ? `"${path}"` : String(path)} of the file store "${storeName}" breaks the path rule: ${FILE_PATH_RULE}; ${detail}.`,
    { fileStore: storeName },
  );
}

/**
 * Throw `WaldeValidationError` when `path` breaks the path rule, naming the
 * store. The frontend checks an address with it from the store's name
 * alone; `FilesDefinition.validatePath` checks every operation's path.
 */
export function validateFilePath(storeName: string, path: unknown): string {
  if (typeof path !== 'string') {
    throw pathError(storeName, path, `the path is ${path === null ? 'null' : typeof path}, not a string`);
  }
  const bytes = new TextEncoder().encode(path).length;
  if (bytes > FILE_PATH_MAX_BYTES) {
    throw pathError(storeName, path, `the path is ${bytes} UTF-8 bytes long`);
  }
  const segments = path.split('/');
  if (segments.length > FILE_PATH_MAX_SEGMENTS) {
    throw pathError(storeName, path, `the path has ${segments.length} segments`);
  }
  const broken = segments.find((segment): boolean => !FILE_PATH_SEGMENT_PATTERN.test(segment));
  if (broken !== undefined) {
    throw pathError(storeName, path, broken === '' ? 'the path has an empty segment' : `the segment "${broken}" breaks the segment rule`);
  }
  return path;
}

export interface FilesDefinitionParams {
  readonly filesClass: WaldeFilesClass;
  readonly name: string;
  readonly access: WaldeFilesAccess;
  readonly accept: readonly string[];
  readonly maxSizeBytes: number;
  readonly terminationProtection: boolean;
}

/**
 * `FilesDefinition`, the data a file store's declaration resolves to, built
 * by the `FilesDefinitionReader`: its class, its name, its four settings,
 * and the key prefix of its files in the site's files bucket. It also holds
 * the three rules the operations check before any engine is reached: the
 * path rule, the `accept` rule, and the size limit.
 */
export class FilesDefinition {
  public readonly filesClass: WaldeFilesClass;
  public readonly name: string;
  public readonly access: WaldeFilesAccess;
  public readonly accept: readonly string[];
  public readonly maxSizeBytes: number;
  public readonly terminationProtection: boolean;

  constructor(params: FilesDefinitionParams) {
    this.filesClass = params.filesClass;
    this.name = params.name;
    this.access = params.access;
    this.accept = Object.freeze([...params.accept]);
    this.maxSizeBytes = params.maxSizeBytes;
    this.terminationProtection = params.terminationProtection;
  }

  /** The key prefix of the store's files: `private/<name>/` or `public/<name>/`, by its access. */
  get prefix(): string {
    return filesPrefix(this.access, this.name);
  }

  /** Throw `WaldeValidationError` when `path` breaks the path rule. */
  validatePath(path: unknown): string {
    return validateFilePath(this.name, path);
  }

  /**
   * Throw `WaldeValidationError` when `prefix` cannot start a listing: the
   * empty string lists the whole store; any other prefix is a path, or a
   * path followed by `/`.
   */
  validateListPrefix(prefix: unknown): string {
    if (prefix === '') {
      return prefix;
    }
    if (typeof prefix === 'string' && prefix.endsWith('/')) {
      this.validatePath(prefix.slice(0, -1));
      return prefix;
    }
    return this.validatePath(prefix);
  }

  /** Throw `WaldeValidationError` when a write's content type is not a printable string holding a `/`. */
  validateWriteContentType(contentType: unknown): string {
    if (typeof contentType !== 'string'
      || contentType.length > CONTENT_TYPE_MAX_LENGTH
      || !WRITE_CONTENT_TYPE_PATTERN.test(contentType)
      || !contentType.includes('/')) {
      throw new WaldeValidationError(
        `A write to the file store "${this.name}" needs a contentType such as "application/pdf": a printable string of at most ${CONTENT_TYPE_MAX_LENGTH} characters holding a "/". Received ${typeof contentType === 'string' ? `"${contentType}"` : typeof contentType}.`,
        { fileStore: this.name },
      );
    }
    return contentType;
  }

  /**
   * The refusal of a content type that matches no entry of `accept`, or
   * `null` when one matches: lowercased and cut at `;`, it equals an entry,
   * the entry is `type/*` with the same type, or the entry is `*\/*`.
   */
  validateContentType(contentType: string, path: string): WaldeFilesError | null {
    const essence = contentType.split(';')[0].trim().toLowerCase();
    const type = essence.split('/')[0];
    const matches = this.accept.some((entry): boolean => {
      if (entry === '*/*' || entry === essence) {
        return true;
      }
      return entry.endsWith('/*') && entry.slice(0, -2) === type;
    });
    if (matches) {
      return null;
    }
    return new WaldeFilesError(
      'content-type-refused',
      `The file store "${this.name}" accepts ${this.accept.join(', ')}; the content type "${contentType}" matches none.`,
      { fileStore: this.name, path, contentType, accept: [...this.accept] },
    );
  }

  /** The refusal of a size over `limit` bytes (the store's `maxSizeBytes` unless a call names a lower one), or `null`. */
  validateSize(size: number, path: string, limit: { readonly maxBytes: number; readonly source: 'maxSizeBytes' | 'maxBytes' }): WaldeFilesError | null {
    if (size <= limit.maxBytes) {
      return null;
    }
    return new WaldeFilesError(
      'too-large',
      `The file "${path}" of the file store "${this.name}" is ${size} bytes, over the ${limit.source} of ${limit.maxBytes}.`,
      { fileStore: this.name, path, size, [limit.source]: limit.maxBytes },
    );
  }
}
