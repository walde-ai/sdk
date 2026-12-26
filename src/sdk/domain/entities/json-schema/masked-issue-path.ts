import { MAX_RENDERED_ISSUES } from '@/sdk/domain/entities/input-issues';
import type { WaldeInputIssue } from '@/sdk/domain/entities/task-input';

import type { JsonSchemaDocument } from './export-json-schema';
import { type JsonSchemaPart, branchesOf, documentPart, shapeOf } from './json-schema-part';

/** What stands for a name the schema does not have. */
const MASK = '*';

/**
 * Where the first issues are, for a log: a name of the schema as it is, a
 * position in a list, and `*` for any other name. The keys of a record come
 * from the value, so one can be a customer's address.
 */
export function maskedIssuePaths(issues: readonly WaldeInputIssue[], document: JsonSchemaDocument): readonly string[] {
  return issues.slice(0, MAX_RENDERED_ISSUES).map((issue) => maskedPathOf(issue, document));
}

function maskedPathOf({ path }: WaldeInputIssue, document: JsonSchemaDocument): string {
  if (path.length === 0) {
    return 'input';
  }
  let parts = branchesOf(documentPart(document));
  return path.map((segment) => {
    const isKnown = typeof segment === 'number' || parts.some((part) => hasPlaceFor(part, String(segment)));
    parts = parts.flatMap((part) => insideOf(part, segment)).flatMap(branchesOf);
    return isKnown ? String(segment) : MASK;
  }).join('.');
}

/** Whether a segment is a field of the schema, or a position of its list, which some issues write as text. */
function hasPlaceFor(part: JsonSchemaPart, segment: string): boolean {
  const shape = shapeOf(part);
  switch (shape.kind) {
    case 'object':
      return shape.fields.has(segment);
    case 'array':
    case 'tuple':
      return /^\d+$/.test(segment);
    default:
      return false;
  }
}

/** What the schema says of the value at one segment of a path; nothing when it says nothing. */
function insideOf(part: JsonSchemaPart, segment: PropertyKey): readonly JsonSchemaPart[] {
  const shape = shapeOf(part);
  switch (shape.kind) {
    case 'object': {
      const field = shape.fields.get(String(segment));
      if (field !== undefined) {
        return [field];
      }
      return typeof shape.others === 'object' ? [shape.others] : [];
    }
    case 'array':
      return [shape.items];
    case 'tuple': {
      const position = shape.positions[Number(segment)] ?? shape.rest;
      return position === null ? [] : [position];
    }
    default:
      return [];
  }
}
