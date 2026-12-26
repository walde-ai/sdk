import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { WaldeCaseCategories } from '@/sdk/domain/entities/case/case-categories';
import { WaldeSchedule } from '@/sdk/domain/entities/schedule';
import { WaldeTrigger } from '@/sdk/domain/entities/task-trigger';
import { WORKFLOW_DEFINITION_API_VERSION } from '@/sdk/domain/entities/workflow/compiled-workflow';
import { Retry } from '@/sdk/domain/entities/workflow/retry';
import { WaldeStep, type WaldeWorkflowStep } from '@/sdk/domain/entities/workflow/walde-step';
import { WaldeTransition } from '@/sdk/domain/entities/workflow/walde-transition';
import { WaldeWorkflow, type WorkflowUpgradePolicy } from '@/sdk/domain/entities/workflow/walde-workflow';
import type { WorkflowSource, WorkflowWaitSource } from '@/sdk/domain/entities/workflow/workflow-source';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { readWorkflowModule } from '../read-workflow-module';

const FILE = '/work/shop/dev/cloud/src/workflows/handle-order.ts';
const StateSchema = z.object({ message: z.string() });
type State = z.infer<typeof StateSchema>;

class Classify {
  readonly inputSchema = z.object({ message: z.string() });
  readonly outputSchema = z.object({});
}
class OrderCategories extends WaldeCaseCategories {
  readonly paths = ['orders'];
}
const TASKS = [{ taskClass: Classify, name: 'classify' }];
const CATEGORIES = { categoriesClass: OrderCategories, paths: ['orders'] };
const classify = WaldeStep.of(Classify);

/** The module of a workflow with a default category, of one step and the rows given beside its first two. */
const moduleOf = (step: WaldeWorkflowStep, ...rows: readonly WaldeTransition<State>[]) => (): object => {
  class HandleOrderWorkflow extends WaldeWorkflow<State> {
    static readonly stateSchema = StateSchema;
    static readonly categories = OrderCategories;
    static readonly defaultCategory = 'orders';
    readonly steps = { classify: step };
    transitions(): readonly WaldeTransition<State>[] {
      return [WaldeTransition.start(step), WaldeTransition.from(step).toEnd(), ...rows];
    }
  }
  return { HandleOrderWorkflow };
};

/** The module of a workflow with `triggers` or `opening`. */
const startedModuleOf = (members: Pick<WaldeWorkflow<State>, 'triggers' | 'opening'>) => (): object => {
  const { HandleOrderWorkflow } = moduleOf(classify)() as { HandleOrderWorkflow: new () => WaldeWorkflow<State> };
  // The class keeps its name, which has to match the file.
  return { HandleOrderWorkflow: { HandleOrderWorkflow: class extends HandleOrderWorkflow { readonly triggers = members.triggers; readonly opening = members.opening; } }.HandleOrderWorkflow };
};

/** The call in the entry of the first CLI with workflows: `sdk.readWorkflowModule(load, file, loadedTasks, caseCategories)`. */
const readForFirstCli = (load: () => object): WorkflowSource => readWorkflowModule(load, FILE, TASKS, CATEGORIES);
/** The definitions of the CLIs that know agent steps and no retries. They pass the fifth argument, too. */
const BEFORE_RETRIES = '2026-12-26';
/** The call in the entry of a CLI that writes definitions of the version given. */
const readForCli = (load: () => object, definitionVersion: string): WorkflowSource =>
  readWorkflowModule(load, FILE, TASKS, CATEGORIES, { projectSteps: [], definitionVersion });

describe('readWorkflowModule', () => {
  const withSettings = moduleOf(classify.timeout('10s').retry(Retry.exponential(3, '5s')));

  it('reads a workflow that an earlier CLI can compile as it does for a new one', () => {
    const source = readForFirstCli(moduleOf(classify));

    expect(source).toMatchObject({ name: 'handle-order', defaultCategory: 'orders', steps: [{ key: 'classify', kind: 'task', task: 'classify' }] });
    for (const version of [BEFORE_RETRIES, WORKFLOW_DEFINITION_API_VERSION]) {
      expect(readForCli(moduleOf(classify), version)).toEqual(source);
    }
  });

  it('reads a step of the first SDK with workflows, which says nothing of settings and loops, as one that runs once', () => {
    const { options: _options, loop: _loop, ...members } = classify;
    const stepOfFirstSdk = Object.freeze(members) as unknown as WaldeStep<State>;

    expect(stepOfFirstSdk).not.toHaveProperty('loop');
    for (const version of [BEFORE_RETRIES, WORKFLOW_DEFINITION_API_VERSION]) {
      expect(readForCli(moduleOf(stepOfFirstSdk), version)).toEqual(readForCli(moduleOf(classify), version));
    }
  });

  const settings = 'The step "classify" uses .timeout(...) or .retry(...), which this version of the Walde CLI does not know. Update the CLI and push again.';
  const rows = 'The workflow uses onFailure() or onTimeout(), which this version of the Walde CLI does not know. Update the CLI and push again.';
  it.each<[string, () => object, string]>([
    ['a timeout', moduleOf(classify.timeout('10s')), settings],
    ['retries', moduleOf(classify.retry(Retry.exponential(3, '5s'))), settings],
    ['a row for a failure', moduleOf(classify, WaldeTransition.from(classify).onFailure().toEnd()), rows],
    ['a row for a timeout', moduleOf(classify, WaldeTransition.from(classify).onTimeout().toEnd()), rows],
    ['a row of fromAny()', moduleOf(classify, WaldeTransition.fromAny().onFailure().toEnd()), rows],
  ])('refuses %s for a CLI that would lose it, and not for one that knows it', (_label, load, message) => {
    for (const read of [readForFirstCli, (module: () => object) => readForCli(module, BEFORE_RETRIES)]) {
      expect(() => read(load)).toThrow(new WaldeConfigurationError(message));
    }
    expect(readForCli(load, WORKFLOW_DEFINITION_API_VERSION).name).toBe('handle-order');
  });

  it('refuses a callback step for every CLI that would run it as a task, by the key of the step', () => {
    const projectSteps = [{ kind: 'callback', stepClass: Classify, name: 'ask-provider', outputSchema: { type: 'object' } }] as const;
    const read = (definitionVersion: string): WorkflowSource => readWorkflowModule(moduleOf(classify), FILE, [], CATEGORIES, { projectSteps, definitionVersion });
    for (const version of ['2026-12-26', '2026-12-29', '2026-12-30', '2027-01-02']) {
      expect(() => read(version))
        .toThrow(new WaldeConfigurationError('The step "classify" is a callback step, which this version of the Walde CLI does not know. Update the CLI and push again.'));
    }
    expect(read('2027-01-03').steps).toMatchObject([{ kind: 'callback', task: 'ask-provider', callback: { outputSchema: { type: 'object' } } }]);
  });

  it('refuses a human step for every CLI that cannot write its question into the definition, by the key of the step', () => {
    const human = { outputSchema: { type: 'object' }, channels: ['whatsapp'], choices: [], reply: {} } as const;
    const projectSteps = [{ kind: 'human', stepClass: Classify, name: 'ask-owner', human }] as const;
    const read = (definitionVersion: string): WorkflowSource => readWorkflowModule(moduleOf(classify), FILE, [], CATEGORIES, { projectSteps, definitionVersion });
    for (const version of ['2026-12-26', '2027-01-03', '2027-01-05', '2027-01-07']) {
      expect(() => read(version))
        .toThrow(new WaldeConfigurationError('The step "classify" asks a person, which this version of the Walde CLI does not know. Update the CLI and push again.'));
    }
    expect(read('2027-01-08').steps).toMatchObject([{ kind: 'human', task: 'ask-owner', human }]);
  });

  it('refuses a step whose agent talks with a person for a CLI that knows retries and no conversation', () => {
    const load = moduleOf(classify);
    const readFor = (definitionVersion: string) => readWorkflowModule(load, FILE, [], CATEGORIES, {
      projectSteps: [{ kind: 'agent', stepClass: Classify, name: 'classify', hasConversation: true }], definitionVersion,
    });
    expect(() => readFor('2026-12-31')).toThrow(
      new WaldeConfigurationError('The agent of the step "classify" talks with a person, which this version of the Walde CLI does not know. Update the CLI and push again.'),
    );
    expect(readFor(WORKFLOW_DEFINITION_API_VERSION).steps).toMatchObject([{ task: 'walde-step-classify', hasConversation: true }]);
  });

  const hourly = WaldeTrigger.schedule('hourly', WaldeSchedule.every(1).hours().withInput({ message: 'Check the orders' }));
  it.each<[string, Pick<WaldeWorkflow<State>, 'triggers' | 'opening'>, string]>([
    ['triggers', { triggers: [hourly] }, 'The workflow declares triggers'],
    ['an opening', { opening: { title: (s) => s.message } }, 'The workflow declares an opening'],
  ])('refuses %s for a CLI that would lose it, and not for one that knows it', (_label, members, use) => {
    const load = startedModuleOf(members);
    const message = `${use}, which this version of the Walde CLI does not know. Update the CLI and push again.`;

    for (const read of [readForFirstCli, (module: () => object) => readForCli(module, '2026-12-29')]) {
      expect(() => read(load)).toThrow(new WaldeConfigurationError(message));
    }
    expect(readForCli(load, WORKFLOW_DEFINITION_API_VERSION).name).toBe('handle-order');
  });

  it('reads a workflow that leaves both empty for every CLI', () => {
    expect(readForFirstCli(startedModuleOf({ triggers: [], opening: {} }))).toMatchObject({ name: 'handle-order', triggers: [], opening: {} });
  });

  it('reads everything for a CLI that writes a later definition', () => {
    expect(readForCli(withSettings, '2099-01-01')).toEqual(readForCli(withSettings, WORKFLOW_DEFINITION_API_VERSION));
  });

  it('refuses a loop for every CLI that would run it once, by the key of the step', () => {
    const loop = moduleOf(WaldeStep.forEach((s) => s.items, Classify));
    for (const version of ['2026-12-26', '2026-12-29', '2026-12-30', '2027-01-03']) {
      expect(() => readForCli(loop, version))
        .toThrow(new WaldeConfigurationError('The step "classify" uses WaldeStep.forEach(...), which this version of the Walde CLI does not know. Update the CLI and push again.'));
    }
    expect(readForCli(loop, '2027-01-04').steps).toMatchObject([{ key: 'classify', loop: { list: { kind: 'undeclared', path: ['items'] }, collect: null } }]);
  });

  it.each<[string, WaldeWorkflowStep, WorkflowWaitSource]>([
    ['a wait for a duration', WaldeStep.wait('2d'), { kind: 'duration', duration: { value: 172_800, given: '"2d"' } }],
    ['a wait for something else', WaldeStep.wait('1.5d' as never), { kind: 'duration', duration: { value: null, given: '"1.5d"' } }],
    ['a wait until a field of the state', WaldeStep.waitUntil((s) => s.message), { kind: 'until', time: { kind: 'field', path: ['message'] } }],
    ['a wait until a field that is not declared', WaldeStep.waitUntil((s) => s.pickupAt), { kind: 'until', time: { kind: 'undeclared', path: ['pickupAt'] } }],
    ['a wait until no field', WaldeStep.waitUntil(() => '2026-12-27T09:00:00Z'), { kind: 'until', time: { kind: 'refused' } }],
    ['a wait until a field or something else', WaldeStep.waitUntil((s) => s.message ?? '2026-12-27T09:00:00Z'), { kind: 'until', time: { kind: 'refused' } }],
    ['a wait until no callback', WaldeStep.waitUntil('pickupAt' as never), { kind: 'until', time: { kind: 'refused' } }],
  ])('reads %s, and refuses it for every CLI that does not know the kind', (_label, step, wait) => {
    const load = moduleOf(step);
    for (const version of ['2026-12-26', '2026-12-29', '2027-01-03', '2027-01-04']) {
      expect(() => readForCli(load, version))
        .toThrow(new WaldeConfigurationError('The step "classify" is a wait, which this version of the Walde CLI does not know. Update the CLI and push again.'));
    }
    expect(readForCli(load, '2027-01-05').steps).toEqual([{ key: 'classify', kind: 'wait', wait }]);
  });

  it('refuses UPGRADE_BY_NAME for every CLI that would publish the workflow as pinned', () => {
    const { HandleOrderWorkflow } = moduleOf(classify)() as { HandleOrderWorkflow: typeof WaldeWorkflow<State> };
    const load = (upgradePolicy: WorkflowUpgradePolicy) => (): object => ({ HandleOrderWorkflow: Object.assign(HandleOrderWorkflow, { upgradePolicy }) });
    for (const version of ['2026-12-26', '2026-12-30', '2027-01-04', '2027-01-05']) {
      expect(() => readForCli(load(WaldeWorkflow.UPGRADE_BY_NAME), version))
        .toThrow(new WaldeConfigurationError('The workflow sets WaldeWorkflow.UPGRADE_BY_NAME, which this version of the Walde CLI does not know. Update the CLI and push again.'));
      expect(readForCli(load(WaldeWorkflow.PINNED), version).upgradePolicy).toBe('PINNED');
    }
    expect(readForCli(load(WaldeWorkflow.UPGRADE_BY_NAME), '2027-01-07').upgradePolicy).toBe('UPGRADE_BY_NAME');
  });

  it('finds the class of an agent step among those that the CLI has loaded', () => {
    const load = moduleOf(classify);
    const projectSteps = [{ kind: 'agent', stepClass: Classify, name: 'classify' }] as const;

    expect(readWorkflowModule(load, FILE, [], CATEGORIES, { projectSteps, definitionVersion: WORKFLOW_DEFINITION_API_VERSION }).steps)
      .toMatchObject([{ kind: 'agent', task: 'walde-step-classify' }]);
  });
});
