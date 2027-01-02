import { z } from 'zod';

import { WaldeAgent, WaldeAgentProfile, WaldeAgentStep, WaldeInbox, WaldeRuntime, WaldeStep, WaldeTool, WaldeTransition, WaldeUser, WaldeWorkflow, type WaldeAgentVoice } from '@/node';

/**
 * What an agent step compiles with, and what it must not. This file is
 * type-checked (`npm run test:types`) and never executed.
 */

class Support extends WaldeAgent {
  readonly instructions = 'You help.';
}

class SupportFast extends WaldeAgentProfile {
  readonly agent = Support;
  readonly model = 'anthropic/claude-haiku-5-5';
  readonly runtime = WaldeRuntime.job({ size: 'c1.medium' });
}

class SupportSpoken extends SupportFast {
  readonly voice = { speaker: 'feminine', instructions: 'Read order numbers digit by digit.' } as const;
}

class SupportSlow extends SupportFast {
  readonly voice = { instructions: 'Speak slowly.' };
}

class SupportAnnotated extends SupportFast {
  readonly voice: WaldeAgentVoice = { speaker: 'masculine' };
}

class SupportRobot extends SupportFast {
  // @ts-expect-error -- a speaker is feminine or masculine
  readonly voice = { speaker: 'robot' } as const;
}

class FindCustomer extends WaldeTool<{ phone: string }, string> {
  readonly description = 'Finds a customer.';
  readonly inputSchema = z.object({ phone: z.string() });
  readonly outputSchema = z.string();
  async handler(): Promise<string> {
    return '';
  }
}

const ClassifyInputSchema = z.object({ message: z.string() });
const ClassifyOutputSchema = z.object({ kind: z.enum(['order', 'unclear']).default('unclear') });
type ClassifyInput = z.infer<typeof ClassifyInputSchema>;
type ClassifyOutput = z.infer<typeof ClassifyOutputSchema>;
type OrdersState = ClassifyInput & Partial<ClassifyOutput>;

class Classify extends WaldeAgentStep<ClassifyInput, ClassifyOutput> {
  readonly inputSchema = ClassifyInputSchema;
  readonly outputSchema = ClassifyOutputSchema;
  readonly agent = SupportFast;
  readonly goal = 'Classify the request.';
  readonly tools = [FindCustomer, WaldeInbox.note({ to: WaldeUser.fromInput('message') })];
}

const step: WaldeStep<ClassifyInput, ClassifyOutput> = WaldeStep.of(Classify);

/** An agent handles one item of a loop, and its result is typed as that of a task. */
const loop: WaldeStep<ClassifyInput, ClassifyOutput> = WaldeStep.forEach((s) => s.messages, Classify)
  .collectInto((s) => s.orders, (result) => result.kind.equals('order'));

// @ts-expect-error the step returns a kind of text, not a number
const otherOutput: { task: new () => { outputSchema: { safeParse(input: unknown): { success: boolean; data?: { kind: number } } } } } = WaldeStep.of(Classify);

class OrdersWorkflow extends WaldeWorkflow<OrdersState> {
  static readonly stateSchema = z.object({ message: z.string(), kind: z.enum(['order', 'unclear']).optional() });
  readonly steps = { classify: WaldeStep.of(Classify) };
  transitions(steps: typeof this.steps): readonly WaldeTransition<OrdersState>[] {
    return [WaldeTransition.start(steps.classify), WaldeTransition.from(steps.classify).toEnd()];
  }
}

class NamesAnAgent extends WaldeAgentStep<ClassifyInput, ClassifyOutput> {
  readonly inputSchema = ClassifyInputSchema;
  readonly outputSchema = ClassifyOutputSchema;
  // @ts-expect-error an agent has no model; name one of its profiles
  readonly agent = Support;
  readonly goal = 'Classify the request.';
}

// @ts-expect-error a step has a goal
class WithoutGoal extends WaldeAgentStep<ClassifyInput, ClassifyOutput> {
  readonly inputSchema = ClassifyInputSchema;
  readonly outputSchema = ClassifyOutputSchema;
  readonly agent = SupportFast;
}

export { step, loop, otherOutput, OrdersWorkflow, NamesAnAgent, WithoutGoal, SupportSpoken, SupportSlow, SupportAnnotated, SupportRobot };
