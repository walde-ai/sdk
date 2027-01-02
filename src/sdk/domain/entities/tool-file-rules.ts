import { type CheckedStepFile, type StepFileDraft, checkStepFile } from './case/step-post-rules';

/** What the tools of a run may add; the API has the same limits (`agent-run-tool-files.ts`). */
export const MAX_TOOL_FILES_PER_RUN = 20;
export const MAX_TOOL_FILE_BYTES = 20 * 1024 * 1024;

export type CheckedToolFile =
  | { readonly ok: true; readonly file: CheckedStepFile }
  | { readonly ok: false; readonly reason: string };

/** The name and the content type as the platform keeps them, or why it refuses the file, in the words of the platform. */
export function checkToolFile({ addedBefore, ...draft }: StepFileDraft & { readonly addedBefore: number }): CheckedToolFile {
  if (draft.sizeBytes < 1 || draft.sizeBytes > MAX_TOOL_FILE_BYTES) {
    return { ok: false, reason: 'A file that a tool adds has 1 byte to 20 MiB.' };
  }
  const checked = checkStepFile(draft);
  if (!checked.ok) {
    return { ok: false, reason: checked.refusal.message };
  }
  return addedBefore >= MAX_TOOL_FILES_PER_RUN ? { ok: false, reason: 'The tools of a run add at most 20 files, and this run has them all.' } : checked;
}
