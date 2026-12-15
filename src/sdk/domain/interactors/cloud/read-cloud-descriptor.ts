import path from 'path';

import {
  PUBLIC_CLOUD_API_AUTH_RULE,
  type CloudApiAuthRule,
} from '@/sdk/domain/entities/cloud-api-auth-rule';
import { resolveDefaultUserPool } from '@/sdk/domain/entities/user-pool-definition-reader';
import type {
  CloudDescriptor,
  CloudDescriptorRunInput,
  CloudDescriptorRunOutput,
  CloudTaskDescriptor,
  CloudUserPoolDescriptor,
  ICloudDescriptorRunner,
} from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { validateCloudPermissions } from './validate-cloud-permissions';

const ENVIRONMENT_KINDS: readonly string[] = Object.freeze(['variable', 'secret']);
const HTTP_API_TRIGGER_KIND = 'http-api';

function byName(left: { name: string }, right: { name: string }): number {
  if (left.name === right.name) {
    return 0;
  }
  return left.name < right.name ? -1 : 1;
}

function comparePermissions(
  left: { readonly kind: string; readonly name: string },
  right: { readonly kind: string; readonly name: string },
): number {
  if (left.kind !== right.kind) {
    return left.kind < right.kind ? -1 : 1;
  }
  if (left.name !== right.name) {
    return left.name < right.name ? -1 : 1;
  }
  return 0;
}

function freezeAuth(rule: CloudApiAuthRule): CloudApiAuthRule {
  return Object.freeze({
    mode: rule.mode,
    branches: Object.freeze(
      rule.branches.map((branch) =>
        Object.freeze({
          pool: branch.pool,
          rule: branch.rule,
          values: Object.freeze([...branch.values]),
        }),
      ),
    ),
  });
}

/**
 * `ReadCloudDescriptor` builds the descriptor of one push: it evaluates the
 * project's modules through the runner, refuses what breaks a rule of the
 * authoring surface with a message naming the file, resolves the project's
 * default user pool, and checks what only the whole descriptor can show:
 * that every module loaded, that no two files name one task, that every task
 * is deployable today, that every grant names a store or pool the project
 * defines with capabilities it allows, and that two tasks declaring one
 * environment name agree on its kind. Every list comes back sorted by name.
 */
export class ReadCloudDescriptor {
  constructor(private readonly runner: ICloudDescriptorRunner) {}

  async execute(input: CloudDescriptorRunInput): Promise<CloudDescriptor> {
    this.assertUniqueInputTaskFiles(input);
    const output = await this.runner.run(input);

    if (output.failures.length > 0) {
      const [first] = output.failures;
      throw new WaldeConfigurationError(
        `The cloud code cannot be pushed. ${first.message}`,
        { failures: output.failures },
      );
    }

    this.assertUniqueTaskNames(output);
    this.assertDeployable(output);

    const rawPools = output.userPools;
    const defaultPoolName = resolveDefaultUserPool(
      rawPools.map((pool) => ({
        name: pool.name,
        declaredDefault: pool.declaredDefault,
        filePath: output.userPoolFiles[pool.name] ?? `${pool.name}.ts`,
      })),
    );

    validateCloudPermissions(
      output.stores,
      output.tasks.map((task) => ({
        name: task.name,
        file: this.fileOf(output, task),
        permissions: task.permissions,
      })),
      rawPools,
    );
    this.assertEnvironmentKinds(output);

    const stores = Object.freeze([...output.stores].sort(byName).map((store) => Object.freeze({ ...store })));
    const userPools: readonly CloudUserPoolDescriptor[] = Object.freeze(
      [...rawPools]
        .sort(byName)
        .map((pool) =>
          Object.freeze({
            name: pool.name,
            default: defaultPoolName !== null && pool.name === defaultPoolName,
            selfSignUp: pool.selfSignUp,
            groups: Object.freeze([...pool.groups].sort(byName).map((group) => Object.freeze({ ...group }))),
            attributes: Object.freeze(
              [...pool.attributes].sort(byName).map((attribute) => Object.freeze({ ...attribute })),
            ),
            passwordPolicy: Object.freeze({ ...pool.passwordPolicy }),
            mfa: pool.mfa,
            terminationProtection: pool.terminationProtection,
          }),
        ),
    );
    const tasks = Object.freeze(
      [...output.tasks]
        .sort(byName)
        .map((task) => Object.freeze({
          ...task,
          triggers: Object.freeze(task.triggers.map((trigger) => Object.freeze({ ...trigger }))),
          permissions: Object.freeze(
            [...task.permissions]
              .sort(comparePermissions)
              .map((entry) => Object.freeze({
                kind: entry.kind,
                name: entry.name,
                capabilities: Object.freeze([...entry.capabilities]),
              })),
          ),
          auth: freezeAuth(task.auth ?? PUBLIC_CLOUD_API_AUTH_RULE),
          environment: Object.freeze((task.environment ?? []).map((declaration) => Object.freeze({ ...declaration }))),
        })),
    );
    const warnings = Object.freeze(
      stores
        .filter((store): boolean => !store.exportComplete)
        .map(
          (store): string =>
            `Store '${store.name}': part of schema ${store.schema.currentVersion} cannot be checked by the platform. Edits from the hub, the CLI and the admin SDK skip those rules; your handlers still enforce them.`,
        ),
    );
    return Object.freeze({ stores, userPools, tasks, warnings });
  }

  private fileOf(output: CloudDescriptorRunOutput, task: { name: string }): string {
    const file = output.taskFiles[task.name];
    return file ?? `the file of the task "${task.name}"`;
  }

  /**
   * Two files of one push cannot name one task: each task is deployed as
   * one Lambda, named after it, and served at one route. Checked before the
   * runner evaluates user code, so both files are named in the refusal and
   * no child process is spent on a push that cannot succeed.
   */
  private assertUniqueInputTaskFiles(input: CloudDescriptorRunInput): void {
    const filesByName = new Map<string, string>();
    for (const taskFile of input.taskFilePaths) {
      const name = path.parse(taskFile.filePath).name;
      const seen = filesByName.get(name);
      if (seen === undefined) {
        filesByName.set(name, taskFile.filePath);
        continue;
      }
      throw new WaldeConfigurationError(
        `The task files "${seen}" and "${taskFile.filePath}" both declare the task "${name}"; a task name is the name of its file and belongs to one file.`,
        { files: [seen, taskFile.filePath], name },
      );
    }
  }

  /**
   * The same uniqueness check over the runner's output, in case a test or
   * another runner returns two descriptors of one name directly.
   */
  private assertUniqueTaskNames(output: CloudDescriptorRunOutput): void {
    const filesByName = new Map<string, string>();
    for (const task of output.tasks) {
      const file = this.fileOf(output, task);
      const seen = filesByName.get(task.name);
      if (seen === undefined) {
        filesByName.set(task.name, file);
        continue;
      }
      throw new WaldeConfigurationError(
        `The task files "${seen}" and "${file}" both declare the task "${task.name}"; a task name is the name of its file and belongs to one file.`,
        { files: [seen, file], name: task.name },
      );
    }
  }

  /**
   * Only an API task, reached over HTTP, is deployable today. A plain task
   * — one that declares no trigger, or a trigger the platform does not
   * serve — is refused by name, with where reusable classes belong instead.
   */
  private assertDeployable(output: CloudDescriptorRunOutput): void {
    for (const task of output.tasks) {
      const file = this.fileOf(output, task);
      if (task.kind !== 'api') {
        throw new WaldeConfigurationError(
          `The task file "${file}" declares a task of kind "${String(task.kind)}", which cannot be deployed today: only an API task is, reached over HTTP. Extend WaldeApi to serve it at /_walde/api/${task.name}, or move a reusable class out of the tasks directory, under dev/cloud/src/domain or dev/cloud/src/infra.`,
          { file, name: task.name },
        );
      }
      const httpTriggers = task.triggers.filter((trigger) => trigger.kind === HTTP_API_TRIGGER_KIND);
      if (task.triggers.length !== 1 || httpTriggers.length !== 1) {
        throw new WaldeConfigurationError(
          `The API task file "${file}" must declare exactly one HTTP trigger, \`readonly triggers = [WaldeTrigger.httpApi()]\`; received ${task.triggers.map((trigger) => `"${trigger.kind}"`).join(', ') || 'none'}.`,
          { file, name: task.name },
        );
      }
    }
  }

  /**
   * Two tasks that declare the same environment name must declare the
   * same kind. The push refuses and names both files.
   */
  private assertEnvironmentKinds(output: CloudDescriptorRunOutput): void {
    const kindsByName = new Map<string, { kind: string; file: string }>();

    for (const task of output.tasks as CloudTaskDescriptor[]) {
      const file = this.fileOf(output, task);
      for (const declaration of task.environment ?? []) {
        if (!ENVIRONMENT_KINDS.includes(declaration.kind)) {
          throw new WaldeConfigurationError(
            `The task file "${file}" declares the environment name "${declaration.name}" with kind "${String(declaration.kind)}"; a kind is variable or secret.`,
            { file, name: declaration.name },
          );
        }
        const seen = kindsByName.get(declaration.name);
        if (seen === undefined) {
          kindsByName.set(declaration.name, { kind: declaration.kind, file });
          continue;
        }
        if (seen.kind !== declaration.kind) {
          throw new WaldeConfigurationError(
            `The task files "${seen.file}" and "${file}" declare the environment name "${declaration.name}" with different kinds (${seen.kind} and ${declaration.kind}); two tasks that share a name must declare the same kind.`,
            { files: [seen.file, file], name: declaration.name },
          );
        }
      }
    }
  }
}
