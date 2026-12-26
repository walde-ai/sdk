import { z } from 'zod';

import { Retry, WaldeCaseCategories, WaldeEvent, WaldeSchedule, WaldeStep, WaldeTask, WaldeTransition, WaldeTrigger, WaldeWorkflow } from '@/node';
import type {
  WaldeCaseOpening, WaldeConversationRequest, WaldeConversationTrigger, WaldeForEachStep, WaldeWaitStep, WaldeWhatsAppMessage, WorkflowCondition, WorkflowConditionNode,
  WorkflowStateReference,
} from '@/node';

/**
 * What a workflow class compiles with, and what it must not. This file is
 * type-checked (`npm run test:types`) and never executed.
 */

class Classify extends WaldeTask<{ message: string }, { category: 'order' | 'complaint' }> {
  readonly inputSchema = z.object({ message: z.string() });
  readonly outputSchema = z.object({ category: z.enum(['order', 'complaint']) });

  async handler(): Promise<{ category: 'order' | 'complaint' }> {
    return { category: 'order' };
  }
}

const StateSchema = z.object({
  message: z.string(),
  category: z.enum(['order', 'complaint']).optional(),
  items: z.array(z.string()).optional(),
  count: z.number().nullable(),
  urgent: z.boolean(),
  code: z.union([z.string(), z.number()]),
  customer: z.object({ tier: z.enum(['gold', 'silver']), isEmpty: z.boolean() }).optional(),
  source: z.discriminatedUnion('kind', [z.object({ kind: z.literal('mail'), subject: z.string() }), z.object({ kind: z.literal('phone') })]),
  tags: z.record(z.string(), z.number()),
  payload: z.unknown(),
  open: z.any(),
});
type State = z.infer<typeof StateSchema>;

// --- The annotated form: the state inside `when` is typed ---------------------

class AnnotatedWorkflow extends WaldeWorkflow<State> {
  static readonly stateSchema = StateSchema;
  static readonly upgradePolicy = WaldeWorkflow.PINNED;

  readonly steps = { classify: WaldeStep.of(Classify), again: WaldeStep.of(Classify) };

  transitions(steps: typeof this.steps): readonly WaldeTransition<State>[] {
    return [
      WaldeTransition.start(steps.classify),
      WaldeTransition.from(steps.classify).to(steps.again)
        .when((s) => s.category.equals('order').and(s.items.length.greaterThan(20))),
      // @ts-expect-error "ordr" is no value of category
      WaldeTransition.from(steps.classify).to(steps.again).when((s) => s.category.equals('ordr')),
      // @ts-expect-error the state declares no categry
      WaldeTransition.from(steps.classify).to(steps.again).when((s) => s.categry.isEmpty()),
      // @ts-expect-error a condition is no boolean
      WaldeTransition.from(steps.classify).to(steps.again).when((s) => s.category === 'order'),
      // @ts-expect-error the workflow has no step named missing
      WaldeTransition.from(steps.classify).to(steps.missing),
      WaldeTransition.from(steps.classify).toEscalate('A person must take over').when((s) => s.category.equals('complaint')),
      // @ts-expect-error an escalation says why
      WaldeTransition.from(steps.classify).toEscalate(),
      // @ts-expect-error a reason is a fixed text, without values of the state
      WaldeTransition.from(steps.classify).toEscalate((s: State) => s.message),
      // @ts-expect-error a row leads to one place
      WaldeTransition.from(steps.classify).toEscalate('A person must take over').toEnd(),
      WaldeTransition.from(steps.classify, steps.again).toEnd(),
    ];
  }
}

// --- Retries, timeouts and failure routes ---------------------------------------

class ReliableWorkflow extends WaldeWorkflow<State> {
  static readonly stateSchema = StateSchema;

  readonly steps = {
    classify: WaldeStep.of(Classify).timeout('20s').retry(Retry.exponential(5, '2s')),
    notify: WaldeStep.of(Classify).retry(Retry.none()).timeout('2d'),
  };

  transitions(steps: typeof this.steps): readonly WaldeTransition<State>[] {
    return [
      WaldeTransition.start(steps.classify),
      WaldeTransition.from(steps.classify).toEnd(),
      WaldeTransition.from(steps.classify).onTimeout().to(steps.notify).when((s) => s.category.equals('order')),
      WaldeTransition.from(steps.classify).onTimeout().toEscalate('The step was too slow'),
      WaldeTransition.fromAny().onFailure().to(steps.notify),
      // @ts-expect-error a row of a failure reads the same state
      WaldeTransition.fromAny().onFailure().toEnd().when((s) => s.categry.isEmpty()),
      // @ts-expect-error a row for every step is one for a failure
      WaldeTransition.fromAny().toEnd(),
      // @ts-expect-error a timeout of any step follows onFailure()
      WaldeTransition.fromAny().onTimeout(),
      // @ts-expect-error a row is for one outcome
      WaldeTransition.from(steps.classify).onFailure().onTimeout(),
    ];
  }
}

// A step keeps its input and output types with every method.
const typedStep: WaldeStep<{ message: string }, { category: 'order' | 'complaint' }> = WaldeStep.of(Classify).timeout('1m').retry(Retry.none());

const wrongLimits = [
  // @ts-expect-error a duration has one unit
  WaldeStep.of(Classify).timeout('20 seconds'),
  // @ts-expect-error a duration is a text
  WaldeStep.of(Classify).timeout(20),
  // @ts-expect-error a policy is a Retry
  WaldeStep.of(Classify).retry(3),
  // @ts-expect-error the first delay is missing
  Retry.exponential(3),
  // @ts-expect-error Retry has factories and no constructor
  new Retry(),
];

// --- Loops over a list ----------------------------------------------------------

const OrderStateSchema = z.object({
  items: z.array(z.object({ item: z.string(), quantity: z.number() })),
  warehouse: z.string(),
  unavailable: z.array(z.object({ item: z.string(), available: z.boolean() })).default([]),
  orderId: z.string().optional(),
});
type OrderState = z.infer<typeof OrderStateSchema>;

type CheckStockInput = { item: string; quantity: number; warehouse: string };
type CheckStockOutput = { item: string; available: boolean };

class CheckStock extends WaldeTask<CheckStockInput, CheckStockOutput> {
  readonly inputSchema = z.object({ item: z.string(), quantity: z.number(), warehouse: z.string() });
  readonly outputSchema = z.object({ item: z.string(), available: z.boolean() });

  async handler({ item, quantity }: CheckStockInput): Promise<CheckStockOutput> {
    return { item, available: quantity < 2 };
  }
}

class WithoutOutputSchema extends WaldeTask<CheckStockInput> {
  readonly inputSchema = z.object({ item: z.string(), quantity: z.number(), warehouse: z.string() });

  async handler(): Promise<void> {}
}

class HandleOrderWorkflow extends WaldeWorkflow<OrderState> {
  static readonly stateSchema = OrderStateSchema;

  readonly steps = {
    checkStock: WaldeStep.forEach(s => s.items, CheckStock)
      .collectInto(s => s.unavailable, r => r.available.equals(false))
      .retry(Retry.exponential(3, '5s')),
    escalateMissing: WaldeStep.of(Classify),
  };

  transitions(steps: typeof this.steps): readonly WaldeTransition<OrderState>[] {
    return [
      WaldeTransition.start(steps.checkStock),
      WaldeTransition.from(steps.checkStock).to(steps.escalateMissing).when(s => s.unavailable.isNotEmpty()),
      WaldeTransition.from(steps.checkStock).toEnd(),
      WaldeTransition.from(steps.escalateMissing).toEscalate('Some items are not in stock'),
    ];
  }
}

// A loop stays one until it collects, and keeps its types after that.
const loopOfCheckStock: WaldeForEachStep<CheckStockInput, CheckStockOutput> = WaldeStep.forEach((s) => s.items, CheckStock).timeout('1m').retry(Retry.none());
const collectedStep: WaldeStep<CheckStockInput, CheckStockOutput> = loopOfCheckStock.collectInto((s) => s.unavailable).timeout('1m');
const annotatedLoop = WaldeStep.forEach((s: WorkflowStateReference<OrderState>) => s.items, CheckStock)
  .collectInto((s: WorkflowStateReference<OrderState>) => s.unavailable);

const wrongLoops = [
  // @ts-expect-error the output declares no availble
  loopOfCheckStock.collectInto((s) => s.unavailable, (r) => r.availble.equals(false)),
  // @ts-expect-error available is a boolean
  loopOfCheckStock.collectInto((s) => s.unavailable, (r) => r.available.equals('no')),
  // @ts-expect-error a filter answers a condition
  loopOfCheckStock.collectInto((s) => s.unavailable, (r) => r.available),
  // @ts-expect-error a second list would lose the first one
  loopOfCheckStock.collectInto((s) => s.unavailable).collectInto((s) => s.items),
  // @ts-expect-error a step that runs once merges its output by name
  WaldeStep.of(CheckStock).collectInto((s) => s.unavailable),
  // @ts-expect-error a step declares what it returns
  WaldeStep.forEach((s) => s.items, WithoutOutputSchema),
  // @ts-expect-error the state declares no itms
  WaldeStep.forEach((s: WorkflowStateReference<OrderState>) => s.itms, CheckStock),
];

// --- What starts a workflow, and how its case introduces itself -------------------

const Received = WaldeEvent.define({ name: 'request.received', payload: z.object({ message: z.string() }) });
const daily = WaldeSchedule.daily().at('08:00').inTimeZone('Europe/Rome');

const PersonSchema = z.discriminatedUnion('scope', [
  z.object({ scope: z.literal('walde'), userId: z.string() }),
  z.object({ scope: z.literal('pool'), pool: z.string(), userId: z.string() }),
]);
interface OpeningState extends State {
  readonly owner?: z.infer<typeof PersonSchema> | null;
  readonly subject?: string | null;
}

class StartedWorkflow extends AnnotatedWorkflow {
  readonly triggers = [WaldeTrigger.event('received', Received), WaldeTrigger.schedule('daily', daily.withInput({ message: 'Check' })), WaldeTrigger.schedule('nightly', daily)];

  readonly opening: WaldeCaseOpening<State> = { intent: (s) => s.message, title: (s) => s.category };
}

class CommandWorkflow extends AnnotatedWorkflow {
  readonly triggers = [WaldeTrigger.whatsapp('order'), WaldeTrigger.event('received', Received)];
}

// What a command delivers fits a state that declares it.
const messageSchema = z.object({
  message: z.string(), command: z.string(), channel: z.string(), sender: PersonSchema, senderName: z.string(), sentAt: z.string(),
  files: z.array(z.object({ id: z.string(), name: z.string(), contentType: z.string() })).readonly(),
});
const messageAsState = (message: WaldeWhatsAppMessage): z.infer<typeof messageSchema> => message;

const orderInput = z.object({ product: z.string(), quantity: z.number() });
const byChat = { title: 'Pizza order', description: 'Orders pizzas.', input: orderInput, timeZone: 'Europe/Rome', confirm: true };
class ConversationWorkflow extends AnnotatedWorkflow {
  readonly triggers = [WaldeTrigger.conversation('order-by-chat', byChat), WaldeTrigger.whatsapp('order')];
}
type OrderRequest = (typeof ConversationWorkflow.prototype.triggers)[number] extends infer TTrigger
  ? TTrigger extends WaldeConversationTrigger<infer TInput> ? TInput & WaldeConversationRequest : never
  : never;
const quantityOf = (request: OrderRequest): number => request.quantity + request.files.length;

const { confirm: _confirm, ...unconfirmed } = byChat;
// @ts-expect-error whether to confirm has no default
WaldeTrigger.conversation('order-by-chat', unconfirmed);

// What a request delivers fits a state that declares it.
const requestSchema = messageSchema.omit({ command: true }).extend({ channel: z.enum(['whatsapp', 'telegram', 'hub']) });
const requestAsState = (request: WaldeConversationRequest): z.infer<typeof requestSchema> => request;

class HttpWorkflow extends AnnotatedWorkflow {
  // @ts-expect-error a workflow has no HTTP trigger
  readonly triggers = [WaldeTrigger.httpApi()];
}

const openings: readonly WaldeCaseOpening<OpeningState>[] = [
  {},
  { intent: (s) => s.subject, requester: (s) => s.subject },
  { requester: (s) => s.owner },
  { title: (s) => s.customer.tier },
  // An untyped field is for the push to check.
  { title: (s) => s.open },
  // @ts-expect-error a title is a text
  { title: (s) => s.count },
  // @ts-expect-error a title is a text and not a list of them
  { title: (s) => s.items },
  // @ts-expect-error a title is no comparison
  { title: (s) => s.message.isEmpty() },
  // @ts-expect-error the state declares no subjct
  { title: (s) => s.subjct },
  // @ts-expect-error a requester is a text or a person
  { requester: (s) => s.customer },
  // @ts-expect-error an opening has no category
  { category: (s: WorkflowStateReference<State>) => s.category },
];

// --- Waits ----------------------------------------------------------------------

const PickupStateSchema = z.object({
  message: z.string(),
  pickupAt: z.iso.datetime({ offset: true }),
});
type PickupState = z.infer<typeof PickupStateSchema>;

class HandlePickupWorkflow extends WaldeWorkflow<PickupState> {
  static readonly stateSchema = PickupStateSchema;

  readonly steps = {
    pickup: WaldeStep.waitUntil(s => s.pickupAt),
    remind: WaldeStep.of(Classify).repeatOnChange().timeout('20s'),
    coolOff: WaldeStep.wait('2d').repeatOnChange(),
    askFeedback: WaldeStep.of(Classify),
    escalate: WaldeStep.of(Classify),
  };

  transitions(steps: typeof this.steps): readonly WaldeTransition<PickupState>[] {
    return [
      WaldeTransition.start(steps.pickup),
      WaldeTransition.from(steps.pickup).to(steps.remind),
      WaldeTransition.from(steps.remind).to(steps.coolOff),
      WaldeTransition.from(steps.coolOff).to(steps.askFeedback),
      WaldeTransition.from(steps.askFeedback).toEnd(),
      WaldeTransition.from(steps.escalate).toEscalate('The pickup needs a person'),
      WaldeTransition.fromAny().onFailure().to(steps.escalate),
    ];
  }
}

const annotatedWait: WaldeWaitStep = WaldeStep.waitUntil((s: WorkflowStateReference<PickupState>) => s.pickupAt);

const wrongWaits = [
  // @ts-expect-error a duration has one unit
  WaldeStep.wait('2 days'),
  // @ts-expect-error a duration is a text
  WaldeStep.wait(2),
  // @ts-expect-error a wait is itself a limit
  WaldeStep.wait('2d').timeout('3d'),
  // @ts-expect-error a wait runs nothing that a second attempt could repeat
  WaldeStep.wait('2d').retry(Retry.none()),
  // @ts-expect-error a wait has no result
  WaldeStep.wait('2d').collectInto((s) => s.unavailable),
  // @ts-expect-error a loop runs a task
  WaldeStep.forEach((s) => s.items, WaldeStep.wait('2d')),
  // @ts-expect-error the state declares no pickupTime
  WaldeStep.waitUntil((s: WorkflowStateReference<PickupState>) => s.pickupTime),
];

// --- Without the annotation, as in the design's sample, the state is untyped ---

class UntypedWorkflow extends WaldeWorkflow<State> {
  static readonly stateSchema = StateSchema;

  readonly steps = { classify: WaldeStep.of(Classify) };

  transitions(steps: typeof this.steps) {
    return [
      WaldeTransition.start(steps.classify),
      WaldeTransition.from(steps.classify).toEnd().when((s) => s.category.equals('ordr')),
      WaldeTransition.from(steps.classify).toEnd(),
    ];
  }
}

// --- What a workflow must have -------------------------------------------------

// @ts-expect-error a workflow has transitions
class WithoutTransitions extends WaldeWorkflow<State> {
  readonly steps = {};
}

class UpgradingWorkflow extends WaldeWorkflow<State> {
  static readonly upgradePolicy = WaldeWorkflow.UPGRADE_BY_NAME;

  readonly steps = {};

  transitions(): readonly WaldeTransition<State>[] {
    return [];
  }
}

// @ts-expect-error a policy is one of the two that WaldeWorkflow names
class UnknownPolicy extends WaldeWorkflow<State> {
  static readonly upgradePolicy = 'LATEST';

  readonly steps = {};

  transitions(): readonly WaldeTransition<State>[] {
    return [];
  }
}

class RequestCategories extends WaldeCaseCategories {
  readonly paths = ['orders', 'complaints'] as const;
}

class FiledUnderOrders extends AnnotatedWorkflow {
  static readonly categories = RequestCategories;
  static readonly defaultCategory = 'orders';
}

// @ts-expect-error categories names the class, not an instance of it
class CategoriesOfAnInstance extends AnnotatedWorkflow {
  static readonly categories = new RequestCategories();
}

// @ts-expect-error a category is a text
class CategoryAsNumber extends AnnotatedWorkflow {
  static readonly defaultCategory = 7;
}

// @ts-expect-error a row leaves at least one step
const rowOfNoStep = WaldeTransition.from();

// @ts-expect-error the start has no condition
const conditionalStart = WaldeTransition.start(WaldeStep.of(Classify)).when(() => null as never);

// @ts-expect-error a step kind that has no factory
const unknownStepKind = WaldeStep.parallel;

// --- What each type of field offers --------------------------------------------

declare const s: WorkflowStateReference<State>;

const offered: readonly WorkflowCondition[] = [
  s.message.equals('a'), s.message.notEquals('a'), s.message.greaterThan('a'), s.message.greaterThanOrEqual('a'),
  s.message.lessThan('a'), s.message.lessThanOrEqual('a'), s.message.isEmpty(), s.message.isNotEmpty(),
  s.message.length.equals(1), s.message.length.notEquals(1), s.message.length.greaterThan(1),
  s.message.length.greaterThanOrEqual(1), s.message.length.lessThan(1), s.message.length.lessThanOrEqual(1),
  s.category.greaterThan('m'), s.count.equals(1), s.count.lessThan(1), s.count.isEmpty(),
  s.urgent.equals(true), s.urgent.notEquals(false), s.urgent.isEmpty(), s.urgent.isNotEmpty(),
  s.items.isEmpty(), s.items.isNotEmpty(), s.items.length.equals(0),
  s.customer.isNotEmpty(), s.customer.tier.equals('gold'), s.customer.isEmpty.equals(true),
  s.source.kind.equals('phone'), s.source.isEmpty(),
  s.code.equals('a').or(s.code.equals(1), s.code.greaterThan(1)),
  s.tags.weight.greaterThan(1), s.tags.isEmpty(),
  s.payload.equals('a'), s.payload.any.thing.isEmpty(), s.open.any.thing.isEmpty(),
];

const node: WorkflowConditionNode = s.message.equals('a').node;

// @ts-expect-error a list is compared by its length
const listEquals = s.items.equals('a');
// @ts-expect-error a boolean has no order
const booleanOrder = s.urgent.greaterThan(false);
// @ts-expect-error a number has no length
const numberLength = s.count.length;
// @ts-expect-error an object is compared by its fields
const objectEquals = s.customer.equals('a');
// @ts-expect-error a string or a number has no length
const codeLength = s.code.length;
// @ts-expect-error a length is a number
const lengthOfText = s.items.length.equals('1');
// @ts-expect-error null is no value to compare with; use isEmpty()
const nullValue = s.count.equals(null);
// @ts-expect-error the state itself offers only its fields
const stateIsEmpty = s.isEmpty();
// @ts-expect-error only one type of the union declares the subject
const fieldOfOneBranch = s.source.subject;
// @ts-expect-error a condition combines with conditions
const andBoolean = s.urgent.equals(true).and(true);

// @ts-expect-error a transition of another state does not fit
const otherState: WaldeTransition<State> = {} as WaldeTransition<{ message: number }>;

export {
  AnnotatedWorkflow, ReliableWorkflow, typedStep, wrongLimits, HandleOrderWorkflow, collectedStep, annotatedLoop, wrongLoops, HandlePickupWorkflow, annotatedWait, wrongWaits, UntypedWorkflow, WithoutTransitions, UpgradingWorkflow, UnknownPolicy, rowOfNoStep, conditionalStart, unknownStepKind,
  offered, node, listEquals, booleanOrder, numberLength, objectEquals, codeLength, lengthOfText, nullValue, stateIsEmpty,
  fieldOfOneBranch, andBoolean, otherState, FiledUnderOrders, CategoriesOfAnInstance, CategoryAsNumber, StartedWorkflow, CommandWorkflow, messageAsState, ConversationWorkflow, quantityOf, requestAsState, HttpWorkflow, openings,
};
