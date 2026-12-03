import { Future, ok, err, some, none } from '@/std';
import type { Result, Option } from '@/std';
import { Content } from '@/sdk/domain/entities';
import { type Locale } from '@/sdk/domain/entities/locale-catalogue';
import { PushContent } from '@/sdk/domain/interactors/content/push-content';

export interface ContentIteratorParams {
  parent: any;
  siteId: string;
  folderPath: string;
  /** The locale every pushed file's version takes (the caller applies any default). */
  locale: Locale;
  onProgress: (current: number, total: number, filePath: string, success: boolean, error?: Error) => void;
}

export interface ContentResult {
  filePath: string;
  content: Content;
}

/**
 * Iterator for batch content uploads
 */
export class ContentIterator extends Future<ContentResult[], ContentIteratorParams> {
  private files: string[] = [];
  private currentIndex = 0;
  private initialized = false;

  constructor(private params: ContentIteratorParams) {
    super({ parent: params });
  }

  /**
   * Initialize file list if not already done
   */
  private async initialize(): Promise<void> {
    if (this.initialized) return;
    
    this.files = await this.scanFolder(this.params.folderPath);
    this.initialized = true;
  }

  /**
   * Scan folder for markdown files.
   *
   * Emits a `console.warn` when the folder is non-empty but yields zero `.md`
   * files, because that is almost always a configuration mistake (for example,
   * content authored as `.json` instead of `.md` with YAML frontmatter). The
   * legitimate "fresh project" case — a folder containing only the seeded
   * `.gitkeep` placeholder — does not warn, because dotfiles are excluded
   * from the skipped-file count.
   */
  private async scanFolder(folderPath: string): Promise<string[]> {
    const { readdir, stat } = await import('fs/promises');
    const { join, extname, basename } = await import('path');
    const files: string[] = [];
    const skipped: string[] = [];

    try {
      const entries = await readdir(folderPath);

      for (const entry of entries) {
        const fullPath = join(folderPath, entry);
        const stats = await stat(fullPath);

        if (!stats.isFile()) {
          continue;
        }
        if (extname(entry) === '.md') {
          files.push(fullPath);
          continue;
        }
        if (basename(entry).startsWith('.')) {
          continue;
        }
        skipped.push(entry);
      }
    } catch (error) {
      // Folder doesn't exist or can't be read
    }

    if (skipped.length > 0) {
      const preview = skipped.slice(0, 5).join(', ');
      const more = skipped.length > 5 ? `, and ${skipped.length - 5} more` : '';
      console.warn(
        `[walde] WARNING: ${skipped.length} file(s) in "${folderPath}" were skipped because they do not have a .md extension. ` +
        `Only markdown files (.md) with YAML frontmatter are pushed to the CMS. ` +
        `Skipped: ${preview}${more}.`
      );
    }

    return files;
  }

  /**
   * Process next file
   */
  next(): Future<Option<ContentResult>, ContentIteratorParams> {
    return new (class extends Future<Option<ContentResult>, ContentIteratorParams> {
      constructor(private iterator: ContentIterator) {
        super(iterator.params);
      }

      async resolve(): Promise<Result<Option<ContentResult>, Error>> {
        try {
          await this.iterator.initialize();
          
          if (this.iterator.currentIndex >= this.iterator.files.length) {
            return ok(none());
          }
          
          const filePath = this.iterator.files[this.iterator.currentIndex++];
          const config = this.iterator.params.parent.getConfig();
          const { FileContentReader } = await import('@/sdk/infra/adapters/filesystem/file-content-reader');
          const { FileContentWriter } = await import('@/sdk/infra/adapters/filesystem/file-content-writer');
          const contentFileReader = new FileContentReader();
          const contentFileWriter = new FileContentWriter();
          const pushContent = new PushContent(
            config.contentRepo,
            contentFileReader,
            contentFileWriter
          );
          
          const content = await pushContent.execute(this.iterator.params.siteId, filePath, this.iterator.params.locale);
          return ok(some({ filePath, content }));
        } catch (error) {
          return err(error as Error);
        }
      }
    })(this);
  }

  /**
   * Process specified number of files
   */
  iter(count: number): ContentIterator {
    const newIterator = new ContentIterator(this.params);
    newIterator.files = this.files;
    newIterator.currentIndex = this.currentIndex;
    newIterator.initialized = this.initialized;
    
    newIterator.currentIndex = Math.min(this.currentIndex + count, this.files.length);
    this.currentIndex = newIterator.currentIndex;
    
    return newIterator;
  }

  /**
   * Process all remaining files.
   *
   * Every file is attempted regardless of earlier failures so the caller
   * receives a complete picture of what succeeded and what did not.
   * If one or more files fail to push, `resolve()` returns `err` with an
   * aggregated message — it never silently swallows per-file API errors and
   * reports the step as successful.
   */
  async resolve(): Promise<Result<ContentResult[], Error>> {
    try {
      await this.initialize();

      const results: ContentResult[] = [];
      const failures: Array<{ filePath: string; error: Error }> = [];
      const config = this.params.parent.getConfig();
      const { FileContentReader } = await import('@/sdk/infra/adapters/filesystem/file-content-reader');
      const { FileContentWriter } = await import('@/sdk/infra/adapters/filesystem/file-content-writer');
      const contentFileReader = new FileContentReader();
      const contentFileWriter = new FileContentWriter();
      const pushContent = new PushContent(
        config.contentRepo,
        contentFileReader,
        contentFileWriter
      );

      let current = 0;
      while (this.currentIndex < this.files.length) {
        const filePath = this.files[this.currentIndex++];
        current++;

        try {
          const content = await pushContent.execute(this.params.siteId, filePath, this.params.locale);
          results.push({ filePath, content });
          this.params.onProgress(current, this.files.length, filePath, true);
        } catch (error) {
          const pushError = error as Error;
          failures.push({ filePath, error: pushError });
          this.params.onProgress(current, this.files.length, filePath, false, pushError);
        }
      }

      if (failures.length > 0) {
        const summary = failures
          .map((f) => `${f.filePath}: ${f.error.message}`)
          .join('; ');
        return err(new Error(`Failed to push ${failures.length} content file(s): ${summary}`));
      }

      return ok(results);
    } catch (error) {
      return err(error as Error);
    }
  }
}
