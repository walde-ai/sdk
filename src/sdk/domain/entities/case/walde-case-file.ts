import type { CaseAuthor } from './walde-case-event';

/** A file of a case. */
export interface WaldeCaseFile {
  readonly id: string;
  readonly name: string;
  readonly contentType: string;
  readonly sizeBytes: number;
  readonly attachedAt: string;
  readonly author: CaseAuthor;
}

/** A file, and an address that saves it for whoever holds it until it expires. */
export interface OpenedCaseFile {
  readonly file: WaldeCaseFile;
  readonly target: { readonly url: string; readonly expiresAt: string };
}

/** What a download to the disk wrote. */
export interface DownloadedCaseFile {
  readonly file: WaldeCaseFile;
  readonly destPath: string;
}

/** What starting an upload answers. */
export type StartedCaseUpload =
  | {
      readonly kind: 'upload';
      readonly fileId: string;
      /** The form to post to the storage. */
      readonly target: {
        readonly method: 'POST';
        readonly url: string;
        readonly fields: Readonly<Record<string, string>>;
        readonly expiresAt: string;
      };
    }
  /** The case has the file already, so there is nothing to upload. */
  | { readonly kind: 'attached'; readonly file: WaldeCaseFile };

/** The file to attach: a path of the disk, which only the node client reads, or a blob with the name it gets. */
export type CaseFileSource =
  /** Its content type comes from the extension unless it is given. */
  | { readonly path: string; readonly contentType?: string }
  /** An aborted `signal` stops the upload, and the case does not get the file. */
  | { readonly blob: Blob; readonly name: string; readonly signal?: AbortSignal };

/** The last part of a path, of either form. */
export function fileNameOfPath(path: string): string {
  return path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
}
