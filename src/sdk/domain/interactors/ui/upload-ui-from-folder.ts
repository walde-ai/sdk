import { Result, ok, err } from '@/std';
import { File, UiUploadCredentials } from '@/sdk/domain/entities';
import type { PublishableFolder } from '@/sdk/domain/ports/out/file-system-reader';
import { UiUploadCredentialsRepo } from '@/sdk/domain/ports/out/ui-upload-credentials-repo';
import { ConditionalRemoteFilesRepo, ConditionalUploadAnswer, RemoteFileCondition } from '@/sdk/domain/ports/out/conditional-remote-files-repo';
import { WaldeNewerContentKeptError, WaldeSystemError, WaldeUnexpectedError, WaldeUploadError, WaldeValidationError } from '@/sdk/domain/errors';
import { RemoteFileUploadError } from '@/sdk/domain/errors/remote-file-upload-error';
import { FolderUpload } from '@/sdk/domain/interactors/folder-upload';
import type { UploadProgress } from '@/sdk/domain/interactors/folder-upload';

/** The page a site shows at its root. */
const UI_INDEX_PATH = 'index.html';

const UNCHECKED_PAGE_MESSAGE = "It could not be checked whether the site still shows its placeholder page, because the site's upload role may not read the page. " +
  'The page was not replaced. Push again to publish the UI.';

/** Refuses a folder without a file to publish, and names what was left out of it. */
export function emptyFolderError(leftOut: readonly string[]): WaldeValidationError {
  const names = leftOut.length > 0 ? ` Left out: ${leftOut.join(', ')}.` : '';
  return new WaldeValidationError(`The built UI folder holds no file to publish, so nothing was uploaded and the site was not changed.${names}`);
}

const UNKNOWN_PAGE_MESSAGE = "It is unknown whether the site's page was replaced, because an answer to the upload may have been lost.";

export interface S3FilesRepoFactory {
  create(siteId: string): ConditionalRemoteFilesRepo;
}

/**
 * A project's first deploy: the UI is published only over the placeholder
 * page the platform put there, and never over a page pushed since.
 */
export interface FirstDeployUi {
  /** The ETags of the platform's placeholder page, without quotes. */
  readonly placeholderEtags: readonly string[];
}

function isPage(file: File): boolean {
  return /\.html?$/i.test(file.path);
}

/** What the site shows after an upload that lost files. */
function siteStateAfter({ arrived, unanswered }: FolderUpload, pages: readonly File[]): string {
  const newPages = pages.filter(({ path }) => arrived.includes(path)).length;
  const unknownPages = pages.filter(({ path }) => !arrived.includes(path) && unanswered.has(path)).length;
  const otherFiles = arrived.length - newPages;
  const sentences: string[] = [];
  if (unknownPages > 0 && pages.length === 1) {
    sentences.push(UNKNOWN_PAGE_MESSAGE);
  } else if (unknownPages > 0) {
    const previousPages = pages.length - newPages - unknownPages;
    sentences.push(`The site may be half updated. Of its ${pages.length} pages, new: ${newPages}, previous: ${previousPages}, unknown because an answer to the upload may have been lost: ${unknownPages}.`);
  } else if (newPages > 0) {
    sentences.push(`The site is half updated: ${newPages} of its ${pages.length} pages ${newPages === 1 ? 'is' : 'are'} new, the others are the previous ones.`);
  } else if (pages.length > 0) {
    sentences.push(`The site still shows its previous ${pages.length === 1 ? 'page' : 'pages'}.`);
  }
  if (otherFiles > 0) {
    sentences.push(`${otherFiles} other ${otherFiles === 1 ? 'file is' : 'files are'} new and replaced any of the same name.`);
  }
  return [...sentences, 'Push again to complete the update.'].join(' ');
}

/**
 * Interactor for uploading UI files from a folder
 */
export class UploadUiFromFolder {
  constructor(
    private readonly uiUploadCredentialsRepo: UiUploadCredentialsRepo,
    private readonly s3FilesRepoFactory: S3FilesRepoFactory
  ) {}

  /**
   * Upload UI files to remote storage: first the files that pages load, then
   * the pages, then the page at the site's root. A group is sent only when
   * the one before it arrived whole, so a page never goes live without the
   * files it needs. Nothing is removed, so the pages that stay keep theirs.
   *
   * @param folder - What the built folder holds
   * @param siteId - Site identifier for requesting upload credentials
   * @param onProgress - Optional callback, called once per file
   * @returns A `WaldeUploadError` that names the files when any did not arrive
   */
  async execute({ files, leftOut }: PublishableFolder, siteId: string, onProgress?: UploadProgress): Promise<Result<void, Error>> {
    try {
      if (files.length === 0) {
        return err(emptyFolderError(leftOut));
      }

      // Request upload credentials for the site
      const credentials = await this.uiUploadCredentialsRepo.requestCredentials(siteId);
      
      if (!credentials.isValid()) {
        return err(new WaldeUnexpectedError('Invalid upload credentials received', new Error('Credentials validation failed')));
      }

      const upload = new FolderUpload({
        total: files.length,
        // Create S3 repo with correct bucket name for this site
        remoteFilesRepo: this.s3FilesRepoFactory.create(siteId),
        credentials,
        renewCredentials: () => this.uiUploadCredentialsRepo.requestCredentials(siteId),
        ...(onProgress !== undefined ? { onProgress } : {}),
      });
      const pages = files.filter(isPage);
      const groups = [
        files.filter((file) => !isPage(file)),
        pages.filter((file) => file.path !== UI_INDEX_PATH),
        pages.filter((file) => file.path === UI_INDEX_PATH),
      ];
      for (const group of groups) {
        if (upload.failures.length === 0) {
          await upload.send(group);
        } else {
          upload.holdBack(group);
        }
      }

      const [first, ...others] = upload.failures;
      if (first === undefined) {
        return ok(undefined);
      }
      return err(new WaldeUploadError({
        noun: 'UI files',
        total: files.length,
        failures: [first, ...others],
        heldBack: upload.heldBack,
        siteState: siteStateAfter(upload, pages),
      }));
    } catch (error) {
      return err(error instanceof Error ? error : new WaldeUnexpectedError('Unknown error occurred', error as Error));
    }
  }

  /**
   * Upload the UI of a project's first deploy, which gives way to anything
   * pushed before or during it.
   *
   * Every file but the page is written only where none exists, so a push
   * keeps its own files. `index.html` goes last and only over the
   * placeholder, or where no page exists: the site shows the new page once
   * all its files are there, and a page pushed meanwhile stays. The storage
   * checks each condition as part of the write, so no moment is left in which
   * a push could be overwritten. When the page is kept, the other files stay
   * unreferenced, as the files of any earlier push do. The first file that
   * cannot be uploaded ends the upload.
   *
   * @returns A `WaldeNewerContentKeptError` when the site's page was kept, and
   * a `WaldeSystemError` when the upload role may not read the page, so that
   * nothing tells whether it is the placeholder, and a `WaldeUploadError`
   * that names the files when one could not be uploaded
   */
  async executeFirstDeploy({ files, leftOut }: PublishableFolder, siteId: string, firstDeploy: FirstDeployUi): Promise<Result<void, Error>> {
    try {
      if (files.length === 0) {
        return err(emptyFolderError(leftOut));
      }
      const index = files.find((file) => file.path === UI_INDEX_PATH);
      const credentials = await this.uiUploadCredentialsRepo.requestCredentials(siteId);
      if (!credentials.isValid()) {
        return err(new WaldeUnexpectedError('Invalid upload credentials received', new Error('Credentials validation failed')));
      }
      const remoteFilesRepo = this.s3FilesRepoFactory.create(siteId);
      const unsent = new Set(files.map(({ path }) => path));
      const uploadIf = async (file: File, condition: RemoteFileCondition): Promise<ConditionalUploadAnswer> => {
        unsent.delete(file.path);
        try {
          return await remoteFilesRepo.uploadFileIf({ file, credentials, condition });
        } catch (error) {
          throw new WaldeUploadError({
            noun: 'UI files',
            total: files.length,
            failures: [{ path: file.path, error: error instanceof Error ? error : new Error(String(error)) }],
            heldBack: [...unsent],
            siteState: `${file === index && error instanceof RemoteFileUploadError && error.isUnanswered ? UNKNOWN_PAGE_MESSAGE : "The site's page was not replaced."} Push again to publish the UI.`,
          });
        }
      };

      for (const file of files) {
        if (file !== index) {
          await uploadIf(file, { kind: 'absent' });
        }
      }
      if (index === undefined) {
        return ok(undefined);
      }
      const conditions: RemoteFileCondition[] = [
        ...firstDeploy.placeholderEtags.map((etag): RemoteFileCondition => ({ kind: 'etag', etag })),
        { kind: 'absent' },
      ];
      let isUnchecked = false;
      for (const condition of conditions) {
        const answer = await uploadIf(index, condition);
        if (answer === 'written') {
          return ok(undefined);
        }
        isUnchecked ||= answer === 'unchecked';
      }
      if (isUnchecked) {
        return err(new WaldeSystemError(UNCHECKED_PAGE_MESSAGE, undefined, { siteId }));
      }
      return err(new WaldeNewerContentKeptError('ui'));
    } catch (error) {
      return err(error instanceof Error ? error : new WaldeUnexpectedError('Unknown error occurred', error as Error));
    }
  }
}
