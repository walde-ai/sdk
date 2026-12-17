import { WaldeConfigurationError } from '@/sdk/domain/errors';

/** The kinds of resource a cloud name belongs to. */
export type CloudNameKind = 'store' | 'user pool' | 'task';

/**
 * Record that a file declares a resource name, refusing a name another file
 * already declared: a store file and a preset, two presets, or a task file
 * and a preset API can name the same resource, and each name belongs to one
 * file. `files` maps each name to the file that declared it.
 */
export function claimCloudName(
  files: Record<string, string>,
  kind: CloudNameKind,
  name: string,
  file: string,
): void {
  const seen = files[name];
  if (seen !== undefined) {
    const message = kind === 'task'
      ? `The task files "${seen}" and "${file}" both declare the task "${name}"; a task name is the name of its file and belongs to one file.`
      : `The files "${seen}" and "${file}" both declare the ${kind} "${name}"; a ${kind} name belongs to one file.`;
    throw new WaldeConfigurationError(message, { files: [seen, file], name });
  }
  files[name] = file;
}
