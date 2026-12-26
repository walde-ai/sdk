import { cloudSourcePathOf } from '@/sdk/domain/entities/cloud-source-path';
import { WaldeConfigurationError } from '@/sdk/domain/errors';

/** The refusal of a workflow file: every message starts with the file, relative to the project. */
export function workflowRefusal(filePath: string, problem: string): string {
  return `The workflow file "${cloudSourcePathOf(filePath)}" ${problem}`;
}

/** The same as an error of the project. */
export function refuseWorkflowFile(filePath: string, problem: string): WaldeConfigurationError {
  return new WaldeConfigurationError(workflowRefusal(filePath, problem), { filePath });
}

/** The text of another library, which goes into the middle of a sentence. */
export function withoutPeriod(text: string): string {
  return text.trimEnd().replace(/\.$/, '');
}

/** The refusal of a file that declares more of something than a workflow may have. */
export function workflowLimitRefusal(filePath: string, count: number, limit: { readonly of: string; readonly max: number }): string {
  return workflowRefusal(filePath, `declares ${count} ${limit.of}, exceeding the limit of ${limit.max}.`);
}
