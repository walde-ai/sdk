import { agentStepNameOf } from '@/sdk/domain/entities/agent-task-name';
import { compareJsonSchemas } from '@/sdk/domain/entities/json-schema/compare-json-schemas';
import { describeJsonSchemas } from '@/sdk/domain/entities/json-schema/describe-json-schema';
import type { JsonSchemaDocument } from '@/sdk/domain/entities/json-schema/export-json-schema';
import { type JsonSchemaObjectShape, hasOpenPart, objectShapeOfDocument } from '@/sdk/domain/entities/json-schema/json-schema-part';
import { writeWaldeDuration } from '@/sdk/domain/entities/walde-duration';
import { type WorkflowGraph, type WorkflowGraphReport, type WorkflowGraphRoute, checkWorkflowGraph, withAnyRoutes } from '@/sdk/domain/entities/workflow/check-workflow-graph';
import { checkWorkflowLoop } from '@/sdk/domain/entities/workflow/check-workflow-loop';
import { checkWorkflowStarts } from '@/sdk/domain/entities/workflow/check-workflow-starts';
import { checkWorkflowWait } from '@/sdk/domain/entities/workflow/check-workflow-wait';
import { checkRenames, compiledVersionsOf } from '@/sdk/domain/entities/workflow/compile-workflow-versions';
import {
  type CompiledWorkflow, type CompiledWorkflowLoop, type CompiledWorkflowOpening, type CompiledWorkflowRead, type CompiledWorkflowRetry, type CompiledWorkflowRoute, type CompiledWorkflowStep,
  type CompiledWorkflowTarget, type CompiledWorkflowTrigger, type CompiledWorkflowWait, type CompiledWorkflowWork, WORKFLOW_DEFINITION_API_VERSION,
} from '@/sdk/domain/entities/workflow/compiled-workflow';
import { findEmptyLoopCycles } from '@/sdk/domain/entities/workflow/find-empty-loop-cycles';
import { findWaitCycles } from '@/sdk/domain/entities/workflow/find-wait-cycles';
import { problemOfLoopedStep } from '@/sdk/domain/entities/workflow/problem-of-looped-step';
import type { WaldeCaseOpeningMember } from '@/sdk/domain/entities/workflow/walde-case-opening';
import { WALDE_TRANSITION_OUTCOMES, type WaldeTransitionOutcome } from '@/sdk/domain/entities/workflow/walde-transition';
import { workflowConditionProblem } from '@/sdk/domain/entities/workflow/workflow-condition-problem';
import {
  LINE_BREAK_PATTERN, MAX_CONVERSATION_STEP_TIMEOUT_SECONDS, MAX_ESCALATION_REASON_CHARS, MAX_RETRY_DELAY_SECONDS, MAX_STEP_RETRIES, MAX_STEP_TIMEOUT_SECONDS,
  MAX_WORKFLOW_DEFINITION_BYTES, MAX_WORKFLOW_DEFINITION_DEPTH, MAX_WORKFLOW_TRANSITIONS, MIN_CONVERSATION_STEP_TIMEOUT_SECONDS, WORKFLOW_STEP_KEY_PATTERN,
} from '@/sdk/domain/entities/workflow/workflow-limits';
import { workflowLimitRefusal, workflowRefusal } from '@/sdk/domain/entities/workflow/workflow-refusal';
import type {
  WorkflowEscalationReason, WorkflowLoopSource, WorkflowOpeningSource, WorkflowRetrySource, WorkflowRowSource, WorkflowSchemaSource, WorkflowSettingSource, WorkflowSource,
  WorkflowStepReference, WorkflowStepSource, WorkflowTargetSource, WorkflowTriggerSource, WorkflowWaitStepSource,
} from '@/sdk/domain/entities/workflow/workflow-source';

export interface CompileWorkflowInput {
  readonly source: WorkflowSource;
  /** After how many seconds the runtime of each task stops it, by the name of the task. */
  readonly taskTimeouts: ReadonlyMap<string, number>;
}

export type WorkflowCompilation =
  | { readonly ok: true; readonly workflow: CompiledWorkflow; readonly warnings: readonly string[] }
  /** `refusal` starts with the file and lists every problem of the graph and of what starts it. */
  | { readonly ok: false; readonly refusal: string };

/** What the checks of one step find, and what the definition and the graph need of it. */
interface StepReading {
  readonly step: WorkflowStepSource;
  readonly problems: readonly string[];
  readonly warnings: readonly string[];
  readonly reads: readonly CompiledWorkflowRead[];
  /** The fields the step cannot start without and the state may lack. */
  readonly needs: readonly string[];
  readonly writes: readonly string[];
  /** The outputs that are always there; `everything` for a step with a problem of its own. */
  readonly certainWrites: readonly string[] | 'everything';
  /** Null for a step that runs once, and for a loop with a problem. */
  readonly forEach: CompiledWorkflowLoop | null;
  /** Null for a step that runs a task, and for a wait with a problem. */
  readonly wait: CompiledWorkflowWait | null;
}

type StepFindings = Omit<StepReading, 'step'>;

/** A step that names a class of the project. */
type ClassStep = Extract<WorkflowStepSource, { readonly task: string }>;

/** What the checks of one step read beside it. */
interface StepContext extends Pick<CompileWorkflowInput, 'taskTimeouts'>, Pick<WorkflowSource, 'stateSchema'> {
  readonly state: JsonSchemaObjectShape;
  /** How a warning names the workflow. */
  readonly label: string;
}

/** What the graph says of a table that names a step from elsewhere: it is not the graph that the author drew. */
const NO_GRAPH: WorkflowGraphReport = Object.freeze({ problems: [], unreachable: [], followingAny: new Set<string>() });

const NOTHING: StepFindings = Object.freeze({ problems: [], warnings: [], reads: [], needs: [], writes: [], certainWrites: [], forEach: null, wait: null });

function shapeOfObject(schema: JsonSchemaDocument): JsonSchemaObjectShape {
  const shape = objectShapeOfDocument(schema);
  if (shape === null) {
    throw new Error('A schema read as an object is none.');
  }
  return shape;
}

/** Why a step cannot be read at all, or null. */
function stepProblem(step: Exclude<WorkflowStepSource, WorkflowWaitStepSource>): string | null {
  if (step.kind === 'not-a-step') {
    return `The step "${step.key}" is not built with one of the methods of WaldeStep, such as WaldeStep.of(...).`;
  }
  if (step.kind === 'unknown-class') {
    return `The step "${step.key}" uses the class "${step.className}", which no file of dev/cloud/src/tasks, dev/cloud/src/apis or dev/cloud/src/steps exports.`;
  }
  if (step.output.kind === 'missing') {
    return `The step "${step.key}" uses the task "${step.task}", which declares no outputSchema; a step declares what it returns.`;
  }
  const member = step.input.kind === 'not-object' || step.input.kind === 'missing' ? 'inputSchema' : 'outputSchema';
  if (member === 'inputSchema' || step.output.kind !== 'object') {
    return `The task "${step.task}" of the step "${step.key}" declares an ${member} that is not a z.object({...}).`;
  }
  return null;
}

function isWithin({ value }: WorkflowSettingSource, max: number): boolean {
  return value !== null && value >= 1 && value <= max;
}

function retryProblems(key: string, retry: WorkflowRetrySource): readonly string[] {
  if (retry.kind === 'not-a-policy') {
    return [`The step "${key}" has a retry that is not Retry.exponential(...) or Retry.none().`];
  }
  if (retry.kind === 'none') {
    return [];
  }
  const { retries, firstDelay } = retry;
  return [
    ...(isWithin(retries, MAX_STEP_RETRIES) ? [] : [`The step "${key}" retries ${retries.given} times; Retry.exponential takes 1 to ${MAX_STEP_RETRIES} retries.`]),
    ...(isWithin(firstDelay, MAX_RETRY_DELAY_SECONDS) ? [] : [`The step "${key}" has the first retry delay ${firstDelay.given}; use 1 second to 15 minutes, such as '5s'.`]),
  ];
}

/** Whether a timeout leaves a person the time to answer, and does not wait for longer than one answers. */
function isTimeoutForPerson(timeout: WorkflowSettingSource): boolean {
  return timeout.value !== null && timeout.value >= MIN_CONVERSATION_STEP_TIMEOUT_SECONDS && isWithin(timeout, MAX_CONVERSATION_STEP_TIMEOUT_SECONDS);
}

function timeoutProblems(step: ClassStep): readonly string[] {
  const { key, timeout } = step;
  if (step.kind === 'human') {
    return timeout !== undefined && isTimeoutForPerson(timeout) ? [] : [`The step "${key}" asks a person without a timeout. Add .timeout(...), from 1m to 30d.`];
  }
  if (timeout === undefined) {
    return [];
  }
  if (!isWithin(timeout, MAX_STEP_TIMEOUT_SECONDS)) {
    return [`The step "${key}" has the timeout ${timeout.given}; a timeout is a whole number followed by s, m, h or d, from 1 second to 365 days, such as '30s' or '2d'.`];
  }
  return !talksWithPerson(step) || isTimeoutForPerson(timeout) ? [] : [
    `The step "${key}" has the timeout ${timeout.given}, but its agent talks with a person; use 1 minute to 30 days, such as '2d'.`,
  ];
}

/** What is wrong with the timeout and the retries of a step. */
function settingProblems(step: ClassStep): readonly string[] {
  const { key, retry } = step;
  return [
    ...timeoutProblems(step),
    ...(retry === undefined ? [] : retryProblems(key, retry)),
  ];
}

/** What an escalation has in place of a reason a person can read on one line, or null when it has one. */
function reasonProblem(reason: WorkflowEscalationReason): string | null {
  if (reason.kind === 'not-text') {
    return `a reason of type ${reason.type}`;
  }
  if (reason.kind === 'missing' || reason.text.trim() === '') {
    return 'no reason';
  }
  if (LINE_BREAK_PATTERN.test(reason.text)) {
    return 'a reason with line breaks';
  }
  return reason.text.length > MAX_ESCALATION_REASON_CHARS ? `a reason of ${reason.text.length} characters` : null;
}

/** `from` names what the row leaves, as the subject of a sentence. */
function targetProblems(from: string, target: WorkflowTargetSource): readonly string[] {
  const problem = target.kind === 'escalate' ? reasonProblem(target.reason) : null;
  return problem === null ? [] : [
    `${from} ends with toEscalate(...) and ${problem}; give one line of 1 to ${MAX_ESCALATION_REASON_CHARS} characters that says why a person must take over.`,
  ];
}

/** What is wrong with the table itself, rather than with the graph it draws. */
function transitionProblems(source: WorkflowSource): readonly string[] {
  const { starts, rows } = source;
  const startProblems = starts.length === 1 ? [] : [`transitions(...) must return exactly one WaldeTransition.start(...); found ${starts.length}.`];
  const rowProblems = rows.flatMap((row) => {
    const { from, target, condition } = row;
    const key = from.find((candidate) => candidate !== null);
    if (!isRowOfAny(row) && (key === undefined || key === null)) {
      // A row that leaves no known step has no step to name its problems by.
      return [];
    }
    const [subject, owner] = isRowOfAny(row) ? ['fromAny()', 'fromAny()'] : [`The step "${key}"`, `the step "${key}"`];
    const conditionProblems = condition.kind === 'recorded' ? [] : condition.findings
      .map((finding) => workflowConditionProblem({ condition: `A condition of ${owner}`, declaredBy: 'the state' }, finding));
    return [...conditionProblems, ...targetProblems(subject, target)];
  });
  return [...startProblems, ...(hasForeignStep(source) ? ['A transition refers to a step that is not in steps.'] : []), ...timeoutsOfWaits(source), ...rowProblems];
}

/** A wait ends at its time or fails at once, so nothing would ever take such a row. */
function timeoutsOfWaits(source: WorkflowSource): readonly string[] {
  return source.steps.filter(({ key, kind }) => kind === 'wait' && rowsOf(key, source).some((row) => outcomeOf(row) === 'timeout'))
    .map(({ key }) => `The step "${key}" is a wait and has no timeout; remove its onTimeout() transition.`);
}

function hasForeignStep({ starts, rows }: WorkflowSource): boolean {
  return starts.includes(null)
    || rows.some((row) => (row.from.length === 0 && !isRowOfAny(row)) || row.from.includes(null) || (row.target.kind === 'step' && row.target.key === null));
}

function isRowOfAny({ isForAny }: WorkflowRowSource): boolean {
  return isForAny === true;
}

/** An SDK that does not send the outcome knows the rows of a success alone. */
function outcomeOf({ on }: WorkflowRowSource): WaldeTransitionOutcome {
  return on === undefined ? 'success' : on;
}

/** The rows that leave one step by its name, in the order of the table. */
function rowsOf(key: string, source: WorkflowSource): readonly WorkflowRowSource[] {
  return source.rows.filter(({ from }) => from.includes(key));
}

/** The input of a task, or null for one that reads nothing. */
interface TaskInput {
  readonly shape: JsonSchemaObjectShape;
  /** Whether every part of its schema could be exported. */
  readonly isComplete: boolean;
}

function inputOf(input: WorkflowSchemaSource): TaskInput | null {
  return input.kind === 'object' ? { shape: shapeOfObject(input.schema), isComplete: input.isComplete } : null;
}

/** What a step reads from the state. */
function readInput(key: string, input: TaskInput | null, context: StepContext): StepFindings {
  if (input === null) {
    return NOTHING;
  }
  const { state, label } = context;
  const { shape } = input;
  const problems: string[] = [];
  const warnings: string[] = [];
  const reads: CompiledWorkflowRead[] = [];
  for (const [field, part] of shape.fields) {
    const required = shape.required.has(field);
    const declared = state.fields.get(field);
    if (declared === undefined) {
      if (required) {
        problems.push(`The step "${key}" reads "${field}", which the state does not declare.`);
      } else {
        warnings.push(`${label}: the step "${key}" can read "${field}", which the state does not declare, so it never receives it.`);
      }
      continue;
    }
    reads.push({ field, required, source: 'state' });
    const compatibility = compareJsonSchemas(declared, part);
    if (compatibility === 'incompatible') {
      const [asRead, asDeclared] = describeJsonSchemas(part, declared);
      problems.push(`The step "${key}" reads "${field}" as ${asRead}; the state declares it as ${asDeclared}.`);
    } else if (compatibility === 'unknown' || (!input.isComplete && hasOpenPart(part))) {
      warnings.push(`${label}: the type of "${field}" read by the step "${key}" could not be checked.`);
    }
  }
  const needs = reads.filter(({ field, required }) => required && !state.required.has(field)).map(({ field }) => field);
  return { ...NOTHING, problems, warnings, reads, needs };
}

function readOutput(key: string, output: WorkflowSchemaSource, context: StepContext): Pick<StepReading, 'warnings' | 'writes' | 'certainWrites'> {
  if (output.kind !== 'object') {
    return NOTHING;
  }
  const { state, label } = context;
  const shape = shapeOfObject(output.schema);
  const fields = [...shape.fields.keys()];
  const writes = fields.filter((field) => state.fields.has(field));
  return {
    writes,
    certainWrites: writes.filter((field) => shape.required.has(field)),
    warnings: fields.filter((field) => !state.fields.has(field))
      .map((field) => `${label}: the step "${key}" returns "${field}", which the state does not declare, so no later step can read it.`),
  };
}

/** Whether the step runs an agent that talks with a person. */
function talksWithPerson(step: ClassStep): boolean {
  return step.kind === 'agent' && step.hasConversation === true;
}

/** How a refusal names what a step runs, by the name its file has. */
function nameOfWork({ kind, task }: Pick<ClassStep, 'kind' | 'task'>): string {
  switch (kind) {
    case 'task':
      return `task "${task}"`;
    case 'agent':
      return `agent step "${agentStepNameOf(task)}"`;
    case 'callback':
    case 'human':
      return `${kind} step "${task}"`;
  }
}

/** What a step reads and writes that runs once for each item of a list. It writes nothing for certain: the list may be empty. */
function readLoop(step: ClassStep, loop: WorkflowLoopSource, context: StepContext): StepFindings {
  const { key, task, input, output } = step;
  const refusal = problemOfLoopedStep({ key, kind: step.kind, hasConversation: talksWithPerson(step), work: nameOfWork(step) });
  if (refusal !== null) {
    return { ...NOTHING, problems: [refusal] };
  }
  if (output.kind !== 'object') {
    throw new Error(`The task "${task}" passed the checks without an output.`);
  }
  const taskInput = inputOf(input);
  const report = checkWorkflowLoop({ ...context, key, loop, input: taskInput, output: shapeOfObject(output.schema) });
  const { fromState, forEach } = report;
  const rest = readInput(key, taskInput === null || fromState === null ? null : { ...taskInput, shape: fromState }, context);
  const lists = forEach === null ? [] : forEach.path.slice(0, 1).filter((field) => !context.state.required.has(field));
  return {
    ...NOTHING,
    problems: [...report.problems, ...rest.problems],
    warnings: [...report.warnings, ...rest.warnings],
    reads: [...report.itemReads, ...rest.reads],
    needs: [...new Set([...lists, ...rest.needs])],
    forEach,
  };
}

function readWork(step: ClassStep, context: StepContext): StepFindings {
  if (step.loop !== undefined) {
    return readLoop(step, step.loop, context);
  }
  const input = readInput(step.key, inputOf(step.input), context);
  const output = readOutput(step.key, step.output, context);
  return { ...input, ...output, warnings: [...input.warnings, ...output.warnings] };
}

/** A wait reads the field of `waitUntil`, if any, and writes nothing. The definition names that field in the wait alone. */
function readWait({ key, wait }: WorkflowWaitStepSource, { label, state, stateSchema }: StepContext): StepFindings {
  const report = checkWorkflowWait({ key, label, wait, stateSchema });
  const fields = report.wait?.kind === 'until' ? report.wait.path.slice(0, 1) : [];
  return { ...NOTHING, ...report, needs: fields.filter((field) => !state.required.has(field)) };
}

function readStep(step: WorkflowStepSource, context: StepContext): StepReading {
  if (step.kind === 'wait') {
    return { ...readWait(step, context), step };
  }
  const problem = stepProblem(step);
  if (step.kind === 'not-a-step' || step.kind === 'unknown-class') {
    return { ...NOTHING, step, problems: problem === null ? [] : [problem], certainWrites: 'everything' };
  }
  const settings = settingProblems(step);
  if (problem !== null) {
    return { ...NOTHING, step, problems: [problem, ...settings], certainWrites: 'everything' };
  }
  const work = readWork(step, context);
  return { ...work, step, problems: [...work.problems, ...settings], warnings: [...work.warnings, ...timeoutWarnings(step, context)] };
}

/** What the timeout of a step, or its absence, does that its author may not expect. An agent takes the one of its step in place of its own. */
function timeoutWarnings(step: ClassStep, { label, taskTimeouts }: StepContext): readonly string[] {
  switch (step.kind) {
    case 'agent':
    case 'human':
      return [];
    case 'task':
      return longerThanTask(step, taskTimeouts.get(step.task)).map((problem) => `${label}: ${problem}`);
    case 'callback':
      // The timeout of its task limits the request alone, and says nothing about the wait.
      return step.timeout === undefined ? [
        `${label}: the step "${step.key}" waits for a callback without a timeout, so a run waits forever if no answer comes. Add .timeout(...).`,
      ] : [];
  }
}

/** A task stops at the timeout of its own runtime, so a longer one of the step has no effect. */
function longerThanTask({ key, task, timeout }: ClassStep, limit: number | undefined): readonly string[] {
  const seconds = timeout === undefined ? null : timeout.value;
  return seconds === null || limit === undefined || seconds <= limit ? [] : [
    `the step "${key}" has a timeout of ${writeWaldeDuration(seconds)}, but its task "${task}" stops after ${writeWaldeDuration(limit)}. Raise the timeout of the task's runtime.`,
  ];
}

/** Whether the step may run again when a person changes their request. */
function isMarked(step: WorkflowStepSource): boolean {
  return 'repeatsOnChange' in step && step.repeatsOnChange === true;
}

function graphRoute(row: WorkflowRowSource): WorkflowGraphRoute {
  const { condition, target } = row;
  return {
    on: outcomeOf(row),
    isConditional: condition.kind === 'refused' || condition.node.kind !== 'always',
    target: target.kind === 'step' ? target.key : null,
  };
}

function graphOf(source: WorkflowSource, readings: readonly StepReading[]): WorkflowGraph {
  return {
    start: source.starts.length === 1 ? source.starts[0] : null,
    steps: readings.map(({ step, needs, certainWrites }) => ({
      key: step.key,
      needs,
      writes: certainWrites,
      isWait: step.kind === 'wait',
      repeatsOnChange: isMarked(step),
      routes: rowsOf(step.key, source).map(graphRoute),
    })),
    anyRoutes: source.rows.filter(isRowOfAny).map(graphRoute),
  };
}

function checkGraph(graph: WorkflowGraph, steps: readonly WorkflowStepSource[]): WorkflowGraphReport {
  const report = checkWorkflowGraph(graph);
  const loops = new Set(steps.filter((step) => 'loop' in step).map(({ key }) => key));
  const waits = new Map(steps.flatMap((step) => (step.kind === 'wait' ? [[step.key, step.wait.kind] as const] : [])));
  // A wait can fail at once, so its rows of `fromAny()` belong to the circles too.
  const complete = { steps: withAnyRoutes(graph, report.followingAny) };
  return { ...report, problems: [...report.problems, ...findEmptyLoopCycles(graph, loops), ...findWaitCycles(complete, { waits, loops })] };
}

/** Whether a value has more objects and arrays inside each other than `levels`. It looks no deeper than that, so no value exhausts its stack. */
function isDeeperThan(value: unknown, levels: number): boolean {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  return levels === 0 || Object.values(value).some((member) => isDeeperThan(member, levels - 1));
}

function knownStep(key: WorkflowStepReference | undefined): string {
  if (key === null || key === undefined) {
    throw new Error('A transition to a step that is not in steps passed the checks.');
  }
  return key;
}

function knownReason(reason: WorkflowEscalationReason): string {
  if (reason.kind !== 'text') {
    throw new Error('An escalation without a reason passed the checks.');
  }
  return reason.text;
}

function compiledTarget(target: WorkflowTargetSource): CompiledWorkflowTarget {
  switch (target.kind) {
    case 'step':
      return { kind: 'step', key: knownStep(target.key) };
    case 'end':
      return { kind: 'end' };
    case 'escalate':
      return { kind: 'escalate', reason: knownReason(target.reason) };
  }
}

function compiledRoute(row: WorkflowRowSource): CompiledWorkflowRoute {
  const { condition, target } = row;
  if (condition.kind === 'refused') {
    throw new Error('A refused condition passed the checks.');
  }
  return { on: outcomeOf(row), when: condition.node, target: compiledTarget(target) };
}

function knownSetting({ value, given }: WorkflowSettingSource): number {
  if (value === null) {
    throw new Error(`The setting ${given} passed the checks.`);
  }
  return value;
}

function compiledRetry(retry: WorkflowRetrySource | undefined): CompiledWorkflowRetry {
  if (retry === undefined || retry.kind === 'none') {
    return { kind: 'none' };
  }
  if (retry.kind === 'not-a-policy') {
    throw new Error('A retry that is no policy passed the checks.');
  }
  return { kind: 'exponential', retries: knownSetting(retry.retries), firstDelaySeconds: knownSetting(retry.firstDelay) };
}

function compiledWork(step: ClassStep): CompiledWorkflowWork {
  switch (step.kind) {
    case 'callback':
      return { kind: step.kind, callback: step.callback };
    case 'human':
      return { kind: step.kind, human: step.human };
    case 'agent':
    case 'task':
      return { kind: step.kind };
  }
}

/** `rows` are all that leave the step, those of `fromAny()` included. */
function compiledStep({ step, reads, writes, forEach, wait }: StepReading, rows: readonly WorkflowRowSource[]): CompiledWorkflowStep {
  const routes = WALDE_TRANSITION_OUTCOMES.flatMap((on) => rows.filter((row) => outcomeOf(row) === on)).map(compiledRoute);
  if (step.kind === 'wait') {
    if (wait === null) {
      throw new Error(`The step "${step.key}" passed the checks without what it waits for.`);
    }
    return { key: step.key, kind: 'wait', wait, reads, writes, forEach, timeoutSeconds: null, retry: { kind: 'none' }, repeatsOnChange: isMarked(step), routes };
  }
  if (step.kind === 'not-a-step' || step.kind === 'unknown-class') {
    throw new Error(`The step "${step.key}" passed the checks without a task.`);
  }
  return {
    key: step.key,
    ...compiledWork(step),
    task: { name: step.task },
    reads,
    writes,
    forEach,
    timeoutSeconds: step.timeout === undefined ? null : knownSetting(step.timeout),
    retry: compiledRetry(step.retry),
    repeatsOnChange: isMarked(step),
    routes,
  };
}

function compiledTrigger(trigger: WorkflowTriggerSource): CompiledWorkflowTrigger {
  switch (trigger.kind) {
    case 'schedule':
      return { id: trigger.id, kind: 'schedule', schedule: trigger.schedule, input: trigger.input };
    case 'event':
      return { id: trigger.id, kind: 'event', name: trigger.name };
    case 'whatsapp':
      return { id: trigger.id, kind: 'whatsapp' };
    case 'conversation': {
      const { id, title, description, input, timeZone, confirm } = trigger;
      return { id, kind: 'conversation', title, description, input, timeZone, confirm };
    }
    case 'refused':
      throw new Error('A refused trigger passed the checks.');
  }
}

function compiledOpening(opening: WorkflowOpeningSource): CompiledWorkflowOpening {
  const pathOf = (member: WaldeCaseOpeningMember): readonly string[] | null => {
    const field = opening[member];
    if (field === undefined) {
      return null;
    }
    if (field.kind !== 'field') {
      throw new Error(`The refused member ${member} of an opening passed the checks.`);
    }
    return field.path;
  };
  return { intent: pathOf('intent'), title: pathOf('title'), requester: pathOf('requester') };
}

/**
 * `CompileWorkflow` turns what the push read from a workflow class into the
 * definition the platform publishes. It lists every problem of the graph and
 * of what starts the workflow at once, and answers warnings for what it
 * cannot check and what is allowed but surely unwanted. Equal input gives an
 * equal definition, member order included. The definition knows no
 * `fromAny()`: its rows are written into every step they apply to.
 */
export class CompileWorkflow {
  execute({ source, taskTimeouts }: CompileWorkflowInput): WorkflowCompilation {
    const label = `The workflow "${source.name}"`;
    const { stateSchema } = source;
    const context = { stateSchema, state: shapeOfObject(stateSchema), label, taskTimeouts };
    const readings = source.steps.map((step) => readStep(step, context));
    const { triggers = [], opening = {} } = source;
    const starts = checkWorkflowStarts({ triggers, opening, state: context.state, repeatsOnChange: source.steps.some(isMarked), label });
    const graph = hasForeignStep(source) ? NO_GRAPH : checkGraph(graphOf(source, readings), source.steps);
    const problems = [...new Set([
      ...source.steps.filter(({ key }) => !WORKFLOW_STEP_KEY_PATTERN.test(key))
        .map(({ key }) => `The step key "${key}" is invalid; use a letter followed by up to 63 letters or digits.`),
      ...readings.flatMap((reading) => reading.problems),
      ...graph.problems,
      ...transitionProblems(source),
      ...starts.problems,
    ])];
    if (problems.length > 0) {
      const count = `has ${problems.length} ${problems.length === 1 ? 'problem' : 'problems'}:`;
      return { ok: false, refusal: workflowRefusal(source.filePath, [count, ...problems.map((problem) => `  - ${problem}`)].join('\n')) };
    }
    const renames = checkRenames(source);
    if (renames.problem !== null) {
      return { ok: false, refusal: workflowRefusal(source.filePath, renames.problem) };
    }
    const rowsOfAny = source.rows.filter(isRowOfAny);
    const rowsLeaving = (key: string): readonly WorkflowRowSource[] => [...rowsOf(key, source), ...(graph.followingAny.has(key) ? rowsOfAny : [])];
    return this.withinLimits(source, {
      apiVersion: WORKFLOW_DEFINITION_API_VERSION,
      name: source.name,
      upgradePolicy: source.upgradePolicy,
      defaultCategory: source.defaultCategory ?? null,
      stateSchema: source.stateSchema,
      startStep: knownStep(source.starts[0]),
      steps: readings.map((reading) => compiledStep(reading, rowsLeaving(reading.step.key))),
      triggers: triggers.map(compiledTrigger).sort((left, right) => (left.id < right.id ? -1 : 1)),
      opening: compiledOpening(opening),
      ...compiledVersionsOf(source),
    }, [
      ...readings.flatMap((reading) => reading.warnings),
      ...graph.unreachable.map((key) => `${label}: no path from the start reaches the step "${key}".`),
      ...starts.warnings,
      ...renames.warnings,
    ]);
  }

  private withinLimits(source: WorkflowSource, workflow: CompiledWorkflow, warnings: readonly string[]): WorkflowCompilation {
    // The reader has counted the rows of the table, and each row of `fromAny()` is one more for every step it applies to.
    const transitions = workflow.steps.reduce((total, { routes }) => total + routes.length, 0);
    if (transitions > MAX_WORKFLOW_TRANSITIONS) {
      const of = 'transitions, with a copy of the fromAny() rows for every step they apply to';
      return { ok: false, refusal: workflowLimitRefusal(source.filePath, transitions, { of, max: MAX_WORKFLOW_TRANSITIONS }) };
    }
    if (isDeeperThan(workflow, MAX_WORKFLOW_DEFINITION_DEPTH)) {
      return { ok: false, refusal: workflowRefusal(source.filePath, `compiles to a definition nested deeper than ${MAX_WORKFLOW_DEFINITION_DEPTH} levels.`) };
    }
    const bytes = new TextEncoder().encode(JSON.stringify(workflow)).length;
    if (bytes > MAX_WORKFLOW_DEFINITION_BYTES) {
      return { ok: false, refusal: workflowRefusal(source.filePath, `compiles to a definition of ${bytes} bytes, exceeding the limit of ${MAX_WORKFLOW_DEFINITION_BYTES}.`) };
    }
    return { ok: true, workflow, warnings };
  }
}
