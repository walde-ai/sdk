import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { WaldeCaseCategories } from '@/sdk/domain/entities/case/case-categories';
import { WORKFLOW_DEFINITION_API_VERSION } from '@/sdk/domain/entities/workflow/compiled-workflow';
import { WaldeStep } from '@/sdk/domain/entities/workflow/walde-step';
import { WaldeTransition } from '@/sdk/domain/entities/workflow/walde-transition';
import { WaldeWorkflow } from '@/sdk/domain/entities/workflow/walde-workflow';

import { readWorkflowModule } from '../read-workflow-module';

const FILE = '/work/shop/dev/cloud/src/workflows/handle-order.ts';

class Classify {
  readonly inputSchema = z.object({ message: z.string() });
  readonly outputSchema = z.object({});
}
class OrderCategories extends WaldeCaseCategories {
  readonly paths = ['orders'];
}
const TASKS = [{ taskClass: Classify, name: 'classify' }];
const CATEGORIES = { categoriesClass: OrderCategories, paths: ['orders'] };

/** The module of a workflow of one step, with these static members beside its state. */
const moduleWith = (statics: object) => (): object => {
  class HandleOrderWorkflow extends WaldeWorkflow<{ message: string }> {
    static readonly stateSchema = z.object({ message: z.string() });
    readonly steps = { classify: WaldeStep.of(Classify) };
    transitions(steps: typeof this.steps): readonly WaldeTransition<{ message: string }>[] {
      return [WaldeTransition.start(steps.classify), WaldeTransition.from(steps.classify).toEnd()];
    }
  }
  return { HandleOrderWorkflow: Object.assign(HandleOrderWorkflow, statics) };
};
const withCategories = moduleWith({ categories: OrderCategories, defaultCategory: 'orders' });
const plain = moduleWith({});

/** The entry comes from the CLI and the function from the project's SDK, so an entry of another release calls it too. */
describe('the arguments of readWorkflowModule', () => {
  it('are, in the entry of the first CLI with workflows, the tasks and then the categories', () => {
    expect(readWorkflowModule(withCategories, FILE, TASKS, CATEGORIES)).toMatchObject({
      name: 'handle-order', defaultCategory: 'orders', steps: [{ key: 'classify', kind: 'task', task: 'classify' }],
    });
    // Its value for a project without a file of categories.
    expect(readWorkflowModule(plain, FILE, TASKS, null)).toMatchObject({
      name: 'handle-order', defaultCategory: null, steps: [{ key: 'classify', kind: 'task', task: 'classify' }],
    });
  });

  it('hold what came later in one object, such as the classes of the agent steps', () => {
    const cli = {
      projectSteps: [{ kind: 'agent', stepClass: Classify, name: 'classify' }] as const,
      definitionVersion: WORKFLOW_DEFINITION_API_VERSION,
    };
    expect(readWorkflowModule(withCategories, FILE, [], CATEGORIES, cli)).toMatchObject({
      defaultCategory: 'orders', steps: [{ key: 'classify', kind: 'agent', task: 'walde-step-classify' }],
    });
  });
});
