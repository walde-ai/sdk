import { WaldeConfigurationError } from '@/sdk/domain/errors';

import { type WaldeWorkflowVersionClass, type WaldeWorkflowVersionState, isWaldeWorkflowVersionClass } from './walde-workflow-version';
import { MAX_WORKFLOW_VERSION_NAME_CHARS, WORKFLOW_STEP_KEY_PATTERN } from './workflow-limits';

/** Each class of a list with the one above it; the first one stands above itself. */
type ClassesAbove<T extends readonly unknown[]> = [T[0], ...T];

/**
 * The check of `WaldeWorkflow.versions(...)` by the compiler: the first class
 * has no `upgrade`, and every other one has a static one that takes a state of
 * its own form and returns one of the class directly above it.
 */
export type WaldeWorkflowVersionChain<T extends readonly WaldeWorkflowVersionClass[]> = {
  [K in keyof T]: K extends '0'
    ? T[K] & { upgrade?: never }
    : K extends `${number}`
      ? T[K] & { upgrade: (state: WaldeWorkflowVersionState<T[K]>) => WaldeWorkflowVersionState<ClassesAbove<T>[K & keyof ClassesAbove<T>]> }
      : T[K];
};

/**
 * The static `versions` of a workflow. Call the one of `WaldeWorkflow` with
 * the version classes, the newest first, and assign what it answers to the
 * member of the same name.
 */
export interface WaldeWorkflowVersionsFactory {
  <T extends readonly WaldeWorkflowVersionClass[]>(...classes: T & WaldeWorkflowVersionChain<T>): T & WaldeWorkflowVersionsFactory;
}

/** A version class with an older form of the state, once the chain is checked. */
export interface UpgradableVersionClass extends WaldeWorkflowVersionClass {
  readonly upgrade: (state: unknown) => unknown;
}

function refuse(problem: string): WaldeConfigurationError {
  return new WaldeConfigurationError(`WaldeWorkflow.versions: ${problem}`);
}

/** The refusal of a version class whose schema is no object, which only the export of the schema shows. */
export function versionWithoutObjectSchema(version: string): WaldeConfigurationError {
  return refuse(`the version "${version}" must declare a static stateSchema that is a z.object({...}).`);
}

function isSchema(value: unknown): boolean {
  return typeof value === 'object' && value !== null && typeof (value as { safeParse?: unknown }).safeParse === 'function';
}

function isStepRenaming(value: unknown): boolean {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && Object.entries(value).flat().every((key) => typeof key === 'string' && WORKFLOW_STEP_KEY_PATTERN.test(key));
}

/** Whether the class has the member itself. One that extends another version class inherits the members of that one. */
const declares = (version: object, member: string): boolean => Object.prototype.hasOwnProperty.call(version, member);

/**
 * The rules of a chain, for code that no compiler has checked: the push
 * removes the types. The push and the run time both apply them.
 */
export function assertWaldeWorkflowVersionChain(classes: readonly unknown[]): asserts classes is readonly WaldeWorkflowVersionClass[] {
  if (classes.length === 0) {
    throw refuse('declare at least one version class.');
  }
  const names = new Set<string>();
  classes.forEach((versionClass, index) => {
    const position = `the version at position ${index + 1}`;
    if (!isWaldeWorkflowVersionClass(versionClass)) {
      throw refuse(`${position} does not extend WaldeWorkflowVersion.`);
    }
    const { version, stateSchema, renamedSteps } = versionClass;
    if (typeof version !== 'string' || version.length === 0 || version.length > MAX_WORKFLOW_VERSION_NAME_CHARS) {
      throw refuse(`${position} must declare a static version of 1 to ${MAX_WORKFLOW_VERSION_NAME_CHARS} characters.`);
    }
    if (names.has(version)) {
      throw refuse(`"${version}" is declared twice.`);
    }
    names.add(version);
    if (!isSchema(stateSchema)) {
      throw versionWithoutObjectSchema(version);
    }
    if (index === 0) {
      if (declares(versionClass, 'upgrade') || declares(versionClass, 'renamedSteps')) {
        throw refuse('the current version (the first class) must not declare upgrade or renamedSteps, because nothing is newer.');
      }
      return;
    }
    if (!declares(versionClass, 'upgrade') || typeof (versionClass as Partial<UpgradableVersionClass>).upgrade !== 'function') {
      throw refuse(`${position} ("${version}") must declare a static upgrade that turns its state into the state of the version directly above it.`);
    }
    if (!isStepRenaming(renamedSteps)) {
      throw refuse(`renamedSteps of "${version}" must map step keys to step keys.`);
    }
  });
}

/** The lists that `WaldeWorkflow.versions(...)` has built. */
const BUILT_CHAINS = new WeakSet<object>();

/** What `WaldeWorkflow.versions(...)` runs: it checks the classes and answers them as a frozen list. */
function chainOf(...classes: readonly unknown[]): readonly unknown[] {
  assertWaldeWorkflowVersionChain(classes);
  const chain = Object.freeze([...classes]);
  BUILT_CHAINS.add(chain);
  return chain;
}

// TypeScript accepts the list in place of the function only when its type is both.
export const workflowVersionsFactory = chainOf as unknown as WaldeWorkflowVersionsFactory;

/** Whether a value is a list that `WaldeWorkflow.versions(...)` has built, whose rules therefore hold. */
export function isWaldeWorkflowVersionChain(value: unknown): value is readonly WaldeWorkflowVersionClass[] {
  return typeof value === 'object' && value !== null && BUILT_CHAINS.has(value);
}
