import { WaldeValidationError } from '@/sdk/domain/errors';

/** One case of a site, by the number people use or by its id. */
export type CaseParams = { readonly reference: number } | { readonly id: string };

/** A case as the routes of the platform name it. */
export interface CaseAddress {
  readonly siteId: string;
  /** Its id, or its number in digits. */
  readonly case: string;
}

export function caseAddressOf(siteId: string, params: CaseParams): CaseAddress {
  return { siteId, case: caseSegmentOf(params) };
}

/** The id of a case, or its number in digits. It checks no more than an address needs: whether the case exists, the platform answers. */
export function caseSegmentOf(params: CaseParams): string {
  const { id, reference }: { readonly id?: unknown; readonly reference?: unknown } = params;
  if ((id === undefined) === (reference === undefined)) {
    throw new WaldeValidationError('A case is named by its reference or by its id: give exactly one of the two.');
  }
  if (id !== undefined) {
    // A URL drops the segments `.` and `..`, however they are written, and then names something else than a case.
    if (typeof id !== 'string' || id === '' || id === '.' || id === '..') {
      throw new WaldeValidationError('The id of a case must be a text that is not empty.', { id });
    }
    return id;
  }
  if (typeof reference !== 'number' || !Number.isSafeInteger(reference) || reference < 1) {
    throw new WaldeValidationError(`The reference of a case must be a whole number from 1, not ${String(reference)}.`, { reference });
  }
  return String(reference);
}
