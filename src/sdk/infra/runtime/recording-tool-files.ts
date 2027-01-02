import { randomUUID } from 'node:crypto';

import { checkToolFile } from '@/sdk/domain/entities/tool-file-rules';
import type { NewWaldeToolFile, WaldeToolFile, WaldeToolFiles } from '@/sdk/domain/entities/tool-files';
import { WaldeToolError } from '@/sdk/domain/errors';

import { toolFileBytesOf } from './tool-file-bytes';

/**
 * The files of a run that has no platform: a test fills them with `put`,
 * hands them to `invokeTool`, and reads in `added` what the tool made. The
 * rules are those of the platform.
 */
export class RecordingToolFiles implements WaldeToolFiles {
  readonly #files = new Map<string, WaldeToolFile>();
  readonly #added: (WaldeToolFile & { readonly id: string })[] = [];

  /** What the tools added, in order. */
  get added(): readonly (WaldeToolFile & { readonly id: string })[] {
    return [...this.#added];
  }

  /** Gives the run a file, as a person or a case does, and answers its id. */
  put(file: NewWaldeToolFile): string {
    const id = randomUUID();
    this.#files.set(id, fileOf(file));
    return id;
  }

  async open(id: string): Promise<WaldeToolFile> {
    const file = this.#files.get(id);
    if (file === undefined) {
      throw new WaldeToolError('You have no file with this id. list_files names those that you can open.');
    }
    return { ...file, bytes: file.bytes.slice() };
  }

  async add(file: NewWaldeToolFile): Promise<{ readonly id: string }> {
    const { bytes, contentType, name } = fileOf(file);
    const checked = checkToolFile({ name, contentType, sizeBytes: bytes.byteLength, addedBefore: this.#added.length });
    if (!checked.ok) {
      throw new WaldeToolError(checked.reason);
    }
    const id = this.put({ name: checked.file.name, contentType: checked.file.contentType, body: bytes });
    this.#added.push({ id, ...this.#files.get(id)! });
    return { id };
  }
}

function fileOf({ body, contentType, name }: NewWaldeToolFile): WaldeToolFile {
  return { name, contentType, bytes: toolFileBytesOf(body).slice() };
}
