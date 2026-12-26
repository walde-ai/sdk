import { stepTaskNameOf } from '@/sdk/domain/entities/agent-task-name';
import type { ProjectCaseCategories } from '@/sdk/domain/entities/case/case-categories-definition-reader';
import type { JsonSchemaDocument } from '@/sdk/domain/entities/json-schema/export-json-schema';
import { type JsonSchemaPart, documentPart, objectShapeOfDocument } from '@/sdk/domain/entities/json-schema/json-schema-part';
import { RESOURCE_NAME_PATTERN, kebabToPascal } from '@/sdk/domain/entities/resource-names';
import type { WaldeInputSchema } from '@/sdk/domain/entities/task-input';
import { parseWaldeDuration } from '@/sdk/domain/entities/walde-duration';
import { WaldeConfigurationError } from '@/sdk/domain/errors';

import { isRetry } from './retry';
import { CASE_OPENING_MEMBERS } from './walde-case-opening';
import { type WaldeStepLoop, type WaldeStepOptions, type WaldeWait, type WaldeWaitStepOptions, type WaldeWorkflowStep, isWaldeStep, isWaldeWaitStep } from './walde-step';
import { type WaldeTransition, type WaldeTransitionTarget, isWaldeTransition } from './walde-transition';
import { type WaldeWorkflowClass, WaldeWorkflow, type WorkflowUpgradePolicy, isWaldeWorkflowClass } from './walde-workflow';
import type { WorkflowConditionCallback } from './workflow-condition';
import { MAX_WORKFLOW_STEPS, MAX_WORKFLOW_TRANSITIONS } from './workflow-limits';
import { refuseWorkflowFile as refuse, withoutPeriod, workflowLimitRefusal } from './workflow-refusal';
import type {
  WorkflowCallback, WorkflowCallbackStepSource, WorkflowEscalationReason, WorkflowFieldSource, WorkflowHuman, WorkflowHumanStepSource, WorkflowLoopSource, WorkflowOpeningSource, WorkflowRetrySource, WorkflowRowSource,
  WorkflowSchemaSource, WorkflowSettingSource, WorkflowSource, WorkflowStepMark, WorkflowStepReference, WorkflowStepSettings, WorkflowStepSource, WorkflowTargetSource, WorkflowTaskStepSource, WorkflowTriggerSource,
  WorkflowWaitSource,
} from './workflow-source';
import { readWorkflowSchema } from './workflow-schema-reader';
import { WorkflowTriggersReader, readOpeningField } from './workflow-starts-reader';
import { readStateSchema } from './workflow-state-schema-reader';
import { type RecordedCondition, recordCondition, recordField } from './workflow-state-recorder';
import { readWorkflowVersions } from './workflow-versions-reader';

const SOURCE_FILE_EXTENSION = '.ts';

/** A task of the project with the name its file gives it. */
export interface NamedTaskClass {
  readonly taskClass: unknown;
  readonly name: string;
}

/** A class of the steps directory with the name its file gives it. `kind` is what the definition calls a step of it. */
export type NamedStepClass = { readonly stepClass: unknown; readonly name: string } & (
  /** `hasConversation`: whether its agent talks with a person; absent when it does not. */
  | { readonly kind: 'agent'; readonly hasConversation?: true }
  /** `outputSchema` is the input side of the answer's schema. */
  | ({ readonly kind: 'callback' } & WorkflowCallback)
  | { readonly kind: 'human'; readonly human: WorkflowHuman }
);

/** What a workflow is read from beside its module. */
export interface WorkflowSources {
  readonly filePath: string;
  /** The tasks of the project's own files. The class of a step is one of them, compared by identity. */
  readonly projectTasks: readonly NamedTaskClass[];
  /** The step classes of the project's own files, compared the same way. */
  readonly projectSteps: readonly NamedStepClass[];
  /** What the project's categories file declares, or null for a project without one. */
  readonly caseCategories: ProjectCaseCategories | null;
  /** Runs the versions file of the workflow and answers what it exports. Absent for a CLI that knows no versions. */
  readonly loadVersions?: () => object;
}

/** What a step says of the class it names. */
type StepWork =
  | Pick<WorkflowTaskStepSource, 'kind' | 'task' | 'hasConversation'>
  | Pick<WorkflowCallbackStepSource, 'kind' | 'task' | 'callback'>
  | Pick<WorkflowHumanStepSource, 'kind' | 'task' | 'human'>;

/** The kind of a step and the task that runs it, or undefined for a class no file exports. */
function sourceOfClass(stepClass: unknown, { projectTasks, projectSteps }: WorkflowSources): StepWork | undefined {
  const task = projectTasks.find((candidate) => candidate.taskClass === stepClass);
  if (task !== undefined) {
    return { kind: 'task', task: task.name };
  }
  const step = projectSteps.find((candidate) => candidate.stepClass === stepClass);
  switch (step?.kind) {
    case undefined:
      return undefined;
    case 'agent':
      return { kind: 'agent', task: stepTaskNameOf(step.name), ...(step.hasConversation === true ? { hasConversation: true } : {}) };
    case 'callback':
      return { kind: 'callback', task: step.name, callback: { outputSchema: step.outputSchema } };
    case 'human':
      return { kind: 'human', task: step.name, human: step.human };
  }
}

/** The members that have an effect only as static ones. */
const STATIC_MEMBERS = ['versions', 'categories', 'defaultCategory'] as const;

/** The members that a class declares on its instances. A static one has no effect. */
const START_MEMBERS = ['triggers', 'opening'] as const;

const ALWAYS: RecordedCondition = Object.freeze({ kind: 'recorded', node: Object.freeze({ kind: 'always' }) });

function couldNotCompile(filePath: string, reason: string): WaldeConfigurationError {
  return refuse(filePath, `could not be compiled: ${withoutPeriod(reason)}.`);
}

/** Runs code of the project, whose error is reported against the file. */
function runProjectCode<T>(filePath: string, run: () => T): T {
  try {
    return run();
  } catch (error) {
    throw couldNotCompile(filePath, error instanceof Error ? error.message : String(error));
  }
}

function nameOfFile(filePath: string): string {
  const fileName = filePath.split(/[\\/]/).pop() ?? '';
  const name = fileName.endsWith(SOURCE_FILE_EXTENSION) ? fileName.slice(0, -SOURCE_FILE_EXTENSION.length) : fileName;
  if (!RESOURCE_NAME_PATTERN.test(name)) {
    throw refuse(filePath, 'has an invalid name; a workflow name is 1 to 60 lowercase letters, digits or dashes that never start or end with a dash.');
  }
  return name;
}

function classOfModule(moduleNamespace: object, name: string, filePath: string): WaldeWorkflowClass {
  const classes = [...new Set(Object.values(moduleNamespace).filter(isWaldeWorkflowClass))];
  if (classes.length !== 1) {
    throw refuse(filePath, `must export exactly one class that extends WaldeWorkflow; found ${classes.length}.`);
  }
  const [workflowClass] = classes;
  const expected = `${kebabToPascal(name)}Workflow`;
  if (workflowClass.name !== expected) {
    throw refuse(filePath, `exports the class "${workflowClass.name}"; a workflow named "${name}" is the class "${expected}".`);
  }
  return workflowClass;
}

function readOwnStateSchema({ stateSchema }: WaldeWorkflowClass, filePath: string): JsonSchemaDocument {
  if (stateSchema === undefined) {
    throw refuse(filePath, 'declares no static stateSchema; declare one z.object({...}).');
  }
  return readStateSchema(stateSchema, { filePath, version: null });
}

function readUpgradePolicy({ upgradePolicy }: WaldeWorkflowClass, filePath: string): WorkflowUpgradePolicy {
  if (upgradePolicy === WaldeWorkflow.PINNED || upgradePolicy === WaldeWorkflow.UPGRADE_BY_NAME) {
    return upgradePolicy;
  }
  const text = typeof upgradePolicy === 'string' ? JSON.stringify(upgradePolicy) : typeof upgradePolicy;
  throw refuse(filePath, `declares the upgradePolicy ${text}; use WaldeWorkflow.PINNED or WaldeWorkflow.UPGRADE_BY_NAME.`);
}

/** TypeScript accepts a member without `static`, which would publish a workflow without what it says. */
function assertStaticMembers(workflow: object, filePath: string): void {
  const member = STATIC_MEMBERS.find((name) => name in workflow);
  if (member !== undefined) {
    throw refuse(filePath, `declares "${member}" without static; write static readonly ${member}.`);
  }
}

/** TypeScript accepts them as `static` too, which would publish a workflow that nothing starts. */
function assertNoStaticStartMembers(workflowClass: WaldeWorkflowClass, filePath: string): void {
  const member = START_MEMBERS.find((name) => name in workflowClass);
  if (member !== undefined) {
    throw refuse(filePath, `declares "${member}" as static; write readonly ${member}.`);
  }
}

/** The members of `opening`, whose callbacks run against a stand-in for the state. */
function readOpening({ opening }: WaldeWorkflow<unknown>, state: JsonSchemaPart, filePath: string): WorkflowOpeningSource {
  if (opening === undefined) {
    return {};
  }
  if (typeof opening !== 'object' || opening === null || Array.isArray(opening)) {
    throw refuse(filePath, 'declares an opening that is no object, such as { title: s => s.<field> }.');
  }
  const unknown = Object.keys(opening).find((name) => !(CASE_OPENING_MEMBERS as readonly string[]).includes(name));
  if (unknown !== undefined) {
    throw refuse(filePath, `declares the opening "${unknown}"; an opening has the members ${CASE_OPENING_MEMBERS.join(', ')}.`);
  }
  const declared = CASE_OPENING_MEMBERS.filter((member) => opening[member] !== undefined);
  return Object.fromEntries(declared.map((member) => [member, runProjectCode(filePath, () => readOpeningField(member, opening[member], state))]));
}

/** The category of the cases the workflow opens, one the project declares, or null for none. */
function readDefaultCategory({ categories, defaultCategory }: WaldeWorkflowClass, { filePath, caseCategories }: WorkflowSources): string | null {
  const isNamed = categories !== undefined && categories !== null;
  if (isNamed && categories !== caseCategories?.categoriesClass) {
    throw refuse(filePath, 'declares categories that are not the class exported by dev/cloud/src/cases/categories.ts.');
  }
  if (defaultCategory === undefined || defaultCategory === null) {
    return null;
  }
  const className = caseCategories?.categoriesClass.name ?? '<Class>';
  if (!isNamed) {
    throw refuse(filePath, `declares a defaultCategory without categories; add static readonly categories = ${className}.`);
  }
  const declared = caseCategories?.paths.find((path) => path === defaultCategory);
  if (declared === undefined) {
    throw refuse(filePath, `declares the defaultCategory "${String(defaultCategory)}", which is not among the paths of ${className}.`);
  }
  return declared;
}

/** A setting with the number `read` finds in it. */
function readSetting(value: unknown, read: (value: unknown) => number | null): WorkflowSettingSource {
  return { value: read(value), given: typeof value === 'string' ? JSON.stringify(value) : String(value) };
}

function readRetry(retry: unknown): WorkflowRetrySource {
  if (!isRetry(retry)) {
    return { kind: 'not-a-policy' };
  }
  const { policy } = retry;
  switch (policy.kind) {
    case 'none':
      return { kind: 'none' };
    case 'exponential':
      return {
        kind: 'exponential',
        retries: readSetting(policy.retries, (value) => (Number.isInteger(value) ? value as number : null)),
        firstDelay: readSetting(policy.firstDelay, parseWaldeDuration),
      };
    default:
      return { kind: 'not-a-policy' };
  }
}

/** Whether `.repeatOnChange()` was called. A step of an earlier copy of the SDK has no options. */
function readMark({ options }: { readonly options?: WaldeWaitStepOptions }): WorkflowStepMark {
  return options?.repeatOnChange === true ? { repeatsOnChange: true } : {};
}

/** What `.timeout(...)` and `.retry(...)` were given, whatever it is. A step of an earlier copy of the SDK has no options. */
function readSettings({ options }: { readonly options?: WaldeStepOptions }): WorkflowStepSettings {
  return {
    ...(options !== undefined && 'timeout' in options ? { timeout: readSetting(options.timeout, parseWaldeDuration) } : {}),
    ...(options !== undefined && 'retry' in options ? { retry: readRetry(options.retry) } : {}),
    ...readMark({ options }),
  };
}

/** The field that a callback of a step names, run against a stand-in for the state. */
function readField(callback: unknown, state: JsonSchemaPart): WorkflowFieldSource {
  if (typeof callback !== 'function') {
    return { kind: 'refused' };
  }
  const field = recordField(state, callback as (state: never) => unknown);
  return field.kind === 'field' || field.kind === 'undeclared' ? { kind: field.kind, path: field.path } : { kind: 'refused' };
}

/** The callbacks of a loop, run against stand-ins: of the state for the lists, and of what the task returns for the filter. */
function readLoop({ list, collect }: WaldeStepLoop, state: JsonSchemaPart, output: WorkflowSchemaSource): WorkflowLoopSource {
  if (collect === null) {
    return { list: readField(list, state), collect: null };
  }
  // A task whose output is no object is refused for that, whatever its filter reads.
  const when = collect.when === null || output.kind !== 'object' ? ALWAYS : recordCondition(documentPart(output.schema), collect.when as WorkflowConditionCallback<unknown>);
  return { list: readField(list, state), collect: { list: readField(collect.list, state), when } };
}

function readWait(wait: WaldeWait, state: JsonSchemaPart): WorkflowWaitSource {
  switch (wait.kind) {
    case 'duration':
      return { kind: 'duration', duration: readSetting(wait.duration, parseWaldeDuration) };
    case 'until':
      return { kind: 'until', time: readField(wait.time, state) };
  }
}

function readStep(key: string, value: unknown, state: JsonSchemaPart, sources: WorkflowSources): WorkflowStepSource {
  if (!isWaldeStep(value)) {
    return { key, kind: 'not-a-step' };
  }
  if (isWaldeWaitStep(value)) {
    return { key, kind: 'wait', wait: readWait(value.wait, state), ...readMark(value) };
  }
  const source = sourceOfClass(value.task, sources);
  if (source === undefined) {
    return { key, kind: 'unknown-class', className: value.task?.name ?? String(value.task) };
  }
  const { inputSchema, outputSchema } = new value.task();
  const [input, output] = [readWorkflowSchema(inputSchema, 'input'), readWorkflowSchema(outputSchema, 'output')];
  // A step of an earlier copy of the SDK says nothing of a loop.
  const loop = (value.loop ?? null) === null ? {} : { loop: readLoop(value.loop as WaldeStepLoop, state, output) };
  return { key, ...source, input, output, ...readSettings(value), ...loop };
}

/** The key of every step, by the value `steps` holds under it. */
function keysOfSteps(steps: Readonly<Record<string, unknown>>, filePath: string): ReadonlyMap<unknown, string> {
  const keys = new Map<unknown, string>();
  for (const [key, step] of Object.entries(steps)) {
    const other = keys.get(step);
    if (other !== undefined && isWaldeStep(step)) {
      throw couldNotCompile(filePath, `the steps "${other}" and "${key}" are the same WaldeStep; build one for each`);
    }
    keys.set(step, key);
  }
  return keys;
}

/** The type of the parameter is no proof: a project can be pushed without a type check. */
function readReason(reason: unknown): WorkflowEscalationReason {
  if (typeof reason === 'string') {
    return { kind: 'text', text: reason };
  }
  if (reason === undefined || reason === null) {
    return { kind: 'missing' };
  }
  return { kind: 'not-text', type: Array.isArray(reason) ? 'array' : typeof reason };
}

function readTarget(target: WaldeTransitionTarget, keyOf: (step: WaldeWorkflowStep) => WorkflowStepReference): WorkflowTargetSource {
  switch (target.kind) {
    case 'step':
      return { kind: 'step', key: keyOf(target.step) };
    case 'end':
      return { kind: 'end' };
    case 'escalate':
      return { kind: 'escalate', reason: readReason(target.reason) };
  }
}

function readTransitions(workflow: WaldeWorkflow<unknown>, filePath: string): readonly WaldeTransition[] {
  const transitions: unknown = runProjectCode(filePath, () => workflow.transitions(workflow.steps));
  if (!Array.isArray(transitions) || !transitions.every(isWaldeTransition)) {
    throw couldNotCompile(filePath, 'transitions(...) must return a list of rows built with WaldeTransition');
  }
  return transitions;
}

/**
 * `WorkflowDefinitionReader` turns the module of a workflow file into plain
 * data. It is the only code that runs the workflow's class: it creates one
 * instance, calls `transitions(steps)` once, and runs each `when`, each
 * callback of a loop or a wait, and each member of `opening` against a stand-in. It throws
 * `WaldeConfigurationError` on the first problem of the file, with a message
 * that starts with the file. What is wrong with the graph, a trigger, or the
 * opening stays in the data, for `CompileWorkflow` to list.
 */
export class WorkflowDefinitionReader {
  /** `now` is the clock that a schedule for once is read against, the real one unless a test names its own. */
  constructor(private readonly now: () => Date = () => new Date()) {}

  /** `load` runs the module and answers what it exports, so an error of the module itself is reported against the file too. */
  fromModule(load: () => object, sources: WorkflowSources): WorkflowSource {
    const { filePath, loadVersions } = sources;
    const name = nameOfFile(filePath);
    const workflowClass = classOfModule(runProjectCode(filePath, load), name, filePath);
    const versions = readWorkflowVersions(workflowClass, { filePath, name, versionsModule: loadVersions === undefined ? null : runProjectCode(filePath, loadVersions) });
    const { schema, stateSchema } = versions === null
      ? { schema: workflowClass.stateSchema, stateSchema: readOwnStateSchema(workflowClass, filePath) }
      : { schema: versions.current.stateSchema, stateSchema: versions.sources[0].stateSchema };
    assertNoStaticStartMembers(workflowClass, filePath);
    const upgradePolicy = readUpgradePolicy(workflowClass, filePath);
    const defaultCategory = readDefaultCategory(workflowClass, sources);
    const workflow = runProjectCode(filePath, () => new workflowClass());
    assertStaticMembers(workflow, filePath);

    const steps = this.stepsOf(workflow, filePath);
    const keys = keysOfSteps(steps, filePath);
    const transitions = readTransitions(workflow, filePath);
    const keyOf = (step: WaldeWorkflowStep): WorkflowStepReference => keys.get(step) ?? null;
    const starts = transitions.filter((transition) => transition.kind === 'start');
    const rows = transitions.filter((transition) => transition.kind !== 'start').map((row) => ({ ...row, from: [...new Set(row.from.map(keyOf))] }));
    const count = rows.reduce((total, row) => total + row.from.length, 0);
    if (count > MAX_WORKFLOW_TRANSITIONS) {
      throw new WaldeConfigurationError(workflowLimitRefusal(filePath, count, { of: 'transitions', max: MAX_WORKFLOW_TRANSITIONS }), { filePath });
    }
    const state = documentPart(stateSchema);
    return {
      name,
      filePath,
      upgradePolicy,
      defaultCategory,
      stateSchema,
      steps: runProjectCode(filePath, () => Object.entries(steps).map(([key, value]) => readStep(key, value, state, sources))),
      starts: starts.map((start) => (start.target.kind === 'step' ? keyOf(start.target.step) : null)),
      rows: rows.map(({ kind, on, from, target, condition }): WorkflowRowSource => ({
        from,
        isForAny: kind === 'any-row',
        // A row of an earlier copy of the SDK does not say what it is for.
        on: on ?? 'success',
        target: readTarget(target, keyOf),
        condition: condition === null ? ALWAYS : runProjectCode(filePath, () => recordCondition(state, condition)),
      })),
      triggers: runProjectCode(filePath, () => this.triggersOf(workflow, schema, stateSchema)),
      opening: readOpening(workflow, state, filePath),
      ...(versions === null ? {} : { versions: versions.sources }),
    };
  }

  /** `schema` is the project's own, whose export is `document`. */
  private triggersOf({ triggers }: WaldeWorkflow<unknown>, schema: unknown, document: JsonSchemaDocument): readonly WorkflowTriggerSource[] {
    if (triggers === undefined) {
      return [];
    }
    const fields = new Set(objectShapeOfDocument(document)?.fields.keys());
    // readStateSchema has exported this schema, so it is one of the project's schema library.
    return new WorkflowTriggersReader({ schema: schema as WaldeInputSchema<unknown>, fields, now: this.now }).read(triggers);
  }

  private stepsOf(workflow: WaldeWorkflow<unknown>, filePath: string): Readonly<Record<string, unknown>> {
    const steps: unknown = workflow.steps;
    if (typeof steps !== 'object' || steps === null || Array.isArray(steps)) {
      throw couldNotCompile(filePath, 'steps must be an object of WaldeStep.of(...)');
    }
    const count = Object.keys(steps).length;
    if (count > MAX_WORKFLOW_STEPS) {
      throw new WaldeConfigurationError(workflowLimitRefusal(filePath, count, { of: 'steps', max: MAX_WORKFLOW_STEPS }), { filePath });
    }
    return steps as Readonly<Record<string, unknown>>;
  }
}
