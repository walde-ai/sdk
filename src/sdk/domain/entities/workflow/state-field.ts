import { type JsonSchemaPart, branchesOf, shapeOf } from '@/sdk/domain/entities/json-schema/json-schema-part';

import type { WorkflowConditionPath } from './workflow-condition';

/** A field of the state that a callback of a step names. */
export interface StateField {
  readonly path: WorkflowConditionPath;
  readonly part: JsonSchemaPart;
}

/**
 * The first part of a path that can be missing or null below the state, or
 * null when the path always leads somewhere. Whether the state has its first
 * field is not said here, because an earlier step can write it.
 */
export function optionalPart(container: JsonSchemaPart, path: WorkflowConditionPath, index = 0): string | null {
  if (index === path.length) {
    return null;
  }
  const name = path[index];
  for (const branch of branchesOf(container)) {
    const shape = shapeOf(branch);
    if (shape.kind !== 'object') {
      return path[index - 1] ?? name;
    }
    const field = shape.fields.get(name);
    if (field === undefined || (index > 0 && !shape.required.has(name))) {
      return name;
    }
    const below = optionalPart(field, path, index + 1);
    if (below !== null) {
      return below;
    }
  }
  return null;
}
