import type { JsonSchemaDocument } from '@/sdk/domain/entities/json-schema/export-json-schema';
import { RESOURCE_NAME_PATTERN } from '@/sdk/domain/entities/resource-names';
import type { CaseUser } from './walde-case';

const USER_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

const TEXT = Object.freeze({ type: 'string' });

/** The type `CaseUser` as JSON Schema, without the patterns of its texts. */
export const CASE_USER_JSON_SCHEMA: JsonSchemaDocument = Object.freeze({
  anyOf: [
    { type: 'object', properties: { scope: { const: 'walde' }, userId: TEXT }, required: ['scope', 'userId'] },
    { type: 'object', properties: { scope: { const: 'pool' }, pool: TEXT, userId: TEXT }, required: ['scope', 'pool', 'userId'] },
  ],
});

function matches(value: unknown, pattern: RegExp): boolean {
  return typeof value === 'string' && pattern.test(value);
}

/**
 * Whether a value of a state names a person. What else the value holds, such
 * as a name to show, does not matter: a start leaves it out. It does not say
 * whether the person exists.
 */
export function isCaseUser(value: unknown): value is CaseUser {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const { scope, pool, userId } = value as Partial<Record<'scope' | 'pool' | 'userId', unknown>>;
  return matches(userId, USER_ID_PATTERN) && (scope === 'walde' || (scope === 'pool' && matches(pool, RESOURCE_NAME_PATTERN)));
}
