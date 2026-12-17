import { WaldeValidationError } from '@/sdk/domain/errors';

/** The largest `limit` the deploy history lists accept. */
export const DEPLOY_HISTORY_MAX_LIMIT = 50;

const CHANGE_ID_PATTERN = /^[0-9a-f]{4,40}$/i;

/** A list `limit`: an integer from 1 to 50, else `WaldeValidationError`. */
export function validateListLimit(limit: unknown): number {
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > DEPLOY_HISTORY_MAX_LIMIT) {
    throw new WaldeValidationError(`limit must be an integer from 1 to ${DEPLOY_HISTORY_MAX_LIMIT}.`, { limit });
  }
  return limit;
}

/** A change id or a prefix of one: 4 to 40 hexadecimal characters, else `WaldeValidationError`. */
export function validateChangeId(changeId: unknown, field: string): string {
  if (typeof changeId !== 'string' || !CHANGE_ID_PATTERN.test(changeId)) {
    throw new WaldeValidationError(`${field} must be 4 to 40 hexadecimal characters.`, { [field]: changeId });
  }
  return changeId;
}

/** A non-empty string parameter, else `WaldeValidationError`. */
export function requireText(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new WaldeValidationError(`${field} is required.`, { [field]: value });
  }
  return value;
}
