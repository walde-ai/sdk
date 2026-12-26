import { WaldeError } from '@/sdk/domain/errors';
import { caseApiErrorIn } from './case-refusal';

/**
 * The error that a refusal of the case API stands for. A reason that this
 * version does not know, and any other failure, stay as they are.
 */
export function toCaseAdminError(error: unknown): unknown {
  if (!(error instanceof WaldeError)) {
    return error;
  }
  const { message, details } = error;
  const response = details?.response as { readonly metadata?: { readonly issues?: unknown } } | undefined;
  return caseApiErrorIn({ message, issues: response?.metadata?.issues, details: { ...details, serverMessage: message } }) ?? error;
}
