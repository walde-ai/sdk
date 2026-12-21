import { err, none, ok, some } from '@/std';
import type { Option, Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import { WaldeFilesError } from '@/sdk/domain/errors';
import type { FilesDefinition } from '@/sdk/domain/entities/files-definition';
import type { WaldeFileBody } from '@/sdk/domain/entities/file';
import { resolveFilesEngine, type FilesOperationDependencies } from './guard-files-access';

/**
 * `ReadFile` loads a file's bytes, at most `maxBytes` of them: a larger
 * file resolves to `WaldeFilesError` with reason `too-large` before any
 * byte is loaded, and a missing file to `none`. It needs `read`.
 */
export class ReadFile {
  constructor(private readonly dependencies: FilesOperationDependencies) {}

  async execute(input: { readonly definition: FilesDefinition; readonly path: string; readonly maxBytes: number }): Promise<Result<Option<WaldeFileBody>, WaldeError>> {
    const { definition, path, maxBytes } = input;
    const engine = await resolveFilesEngine(this.dependencies, definition, 'read');
    if (engine.isErr()) {
      return err(engine.unwrapErr());
    }
    const read = await engine.unwrap().read({ store: definition.name, prefix: definition.prefix, path, maxBytes });
    if (read.isErr()) {
      return err(read.unwrapErr());
    }
    const found = read.unwrap();
    if (found.isNone()) {
      return ok(none());
    }
    const outcome = found.value;
    if (outcome.outcome === 'too-large') {
      return err(new WaldeFilesError(
        'too-large',
        `The file "${path}" of the file store "${definition.name}" is ${outcome.size} bytes, over the maxBytes of ${maxBytes}; hand a file this large to a visitor with downloadTarget.`,
        { fileStore: definition.name, path, size: outcome.size, maxBytes },
      ));
    } else if (outcome.outcome === 'loaded') {
      return ok(some<WaldeFileBody>({ contentType: outcome.contentType, size: outcome.size, body: outcome.body }));
    } else {
      throw new Error(`Unknown read outcome ${String((outcome as { outcome: unknown }).outcome)}.`);
    }
  }
}
