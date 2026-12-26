import { WORKFLOW_UPGRADE_API_VERSION } from '@/sdk/contracts/workflow-upgrade/v1/workflow-upgrade-v1';

import type { CompiledWorkflow } from './compiled-workflow';
import { hashStateSchema } from './hash-state-schema';
import type { WorkflowSource, WorkflowVersionSource } from './workflow-source';
import { workflowUpgradeTaskNameOf } from './workflow-upgrade-task';

/** What the definition says of the version classes. A workflow without any has one form of the state, without a name. */
export function compiledVersionsOf({ name, stateSchema, versions }: WorkflowSource): Pick<CompiledWorkflow, 'versionClass' | 'versionChain' | 'upgrade'> {
  if (versions === undefined) {
    return { versionClass: null, versionChain: [{ version: null, stateSchemaHash: hashStateSchema(stateSchema), renamedSteps: {} }], upgrade: null };
  }
  return {
    versionClass: versions[0].version,
    versionChain: versions.map(({ version, stateSchema: schema, renamedSteps }) => ({ version, stateSchemaHash: hashStateSchema(schema), renamedSteps })),
    upgrade: versions.length === 1 ? null : { task: { name: workflowUpgradeTaskNameOf(name) }, contract: WORKFLOW_UPGRADE_API_VERSION },
  };
}

/** The step that a renaming leads to, by its key in the class at `position`. */
interface RenamedStep {
  readonly position: number;
  readonly key: string;
}

/** Follows a key up to the newest class. The answer has the key of the last renaming, and the class in which it is that. */
function lastNameOf(versions: readonly WorkflowVersionSource[], { position, key }: RenamedStep): RenamedStep {
  let last = { position, key };
  for (let index = position; index > 0; index -= 1) {
    const { renamedSteps } = versions[index];
    if (Object.hasOwn(renamedSteps, last.key)) {
      last = { position: index - 1, key: renamedSteps[last.key] };
    }
  }
  return last;
}

/** What the renamings of the version classes say of the steps of today. */
export interface CheckedRenames {
  /** Why the push is refused, without the name of the file, or null. */
  readonly problem: string | null;
  /** The steps of older classes that lead to none of today. */
  readonly warnings: readonly string[];
}

/**
 * Checks where `renamedSteps` leads. The class below the newest one names
 * steps of today, so a wrong one is a mistake. An older class names steps of
 * the class above it, which lists none, so the check follows the renamings.
 */
export function checkRenames({ name, steps, versions = [] }: WorkflowSource): CheckedRenames {
  const today = new Set(steps.map(({ key }) => key));
  const [, previous, ...older] = versions;
  const wrong = Object.entries(previous?.renamedSteps ?? {}).find(([, to]) => !today.has(to));
  if (wrong !== undefined) {
    const [from, to] = wrong;
    return { problem: `renames "${from}" to "${to}" in the version "${previous.version}", but the current steps have no "${to}".`, warnings: [] };
  }
  const lost = older
    .flatMap(({ renamedSteps }, index) => Object.values(renamedSteps).map((key) => lastNameOf(versions, { position: index + 1, key })))
    .filter(({ key }) => !today.has(key))
    .map(({ position, key }) =>
      `The workflow "${name}": the step "${key}" of the version "${versions[position].version}" no longer exists and renamedSteps does not name it. A run that ends this step stays on its version.`);
  return { problem: null, warnings: [...new Set(lost)] };
}
