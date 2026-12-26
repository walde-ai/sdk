import { z } from 'zod';

import { WaldeApi, WaldeEvent, WaldeInput, WaldeSchedule, WaldeTask, WaldeTrigger } from '@/node';
import type { EventTriggerSource, ScheduleTriggerSource } from '@/sdk/domain/entities/task-invocation';
import { SCHEDULE_BRAND, TRIGGER_BRAND, TRIGGER_PAYLOAD } from '@/sdk/domain/entities/task-trigger';
import type { TaskTrigger } from '@/sdk/domain/entities/task-trigger';
import type { WaldeScheduleSpec } from '@/sdk/domain/entities/schedule-spec';
import type { WaldeInputSchema } from '@/sdk/domain/entities/task-input';

/**
 * The phantom payload rule of a trigger (spec
 * `issues/2026-12-15-scheduled-event-triggers`, parts 1 to 3): every
 * combination of a source's input, a task's input and a trigger's payload
 * that must compile, and every one that must not. This file is type-checked
 * (`npm run test:types`) and never executed.
 */

// --- The fixtures of parts 2 and 3 ----------------------------------------------------------------

interface PollInput {
  region: 'eu';
  maxBatch: string;
}
interface LeadCreated {
  leadId: string;
}

const DAILY: WaldeScheduleSpec = { type: 'daily', at: '08:00', timeZone: 'Europe/Rome' };

/** `WaldeTrigger.event(id, definition)` over a definition `WaldeEvent.define` built. */
function event<TInput>(id: string, definition: { readonly name: string; readonly payload: WaldeInputSchema<TInput> }): WaldeTrigger<'event', TInput> & { readonly id: string } {
  return WaldeTrigger.event(id, WaldeEvent.define(definition));
}

/** A schedule without a static input, written by hand: its payload is `undefined`. */
const value = (spec: WaldeScheduleSpec): WaldeSchedule => Object.freeze({ [SCHEDULE_BRAND]: true as const, spec }) as WaldeSchedule;

/** A schedule with the static input of the part 2 example, as the builder keeps the literal types of what was written. */
const POLL = WaldeSchedule.every(15).minutes().withInput({ region: 'eu', maxBatch: '100' });

// --- The two examples of the Surfaces of part 2, exactly as they are written there ------------------

// A scheduled Task with no input: the source is typed with the input the schedule delivers, `undefined` here.
class DailyLeadDigest extends WaldeTask<undefined, void, ScheduleTriggerSource> {
  readonly inputSchema = WaldeInput.none();
  readonly triggers = [
    WaldeTrigger.schedule('nightly', WaldeSchedule.daily().at('08:00').inTimeZone('Europe/Rome')),
  ];

  async handler(): Promise<void> {
    const source = this.context.event.source;
    const triggerId: string = source.triggerId;
    const scheduledTime: string = source.scheduledTime;
    // The input of a payload-less schedule is `undefined`, narrowed with the source.
    const input: undefined = source.input;
    void [triggerId, scheduledTime, input];
  }
}

// A schedule with a static input: the Task names its source type with the input, so `source.input` is typed and
// narrowed with the source; the handler's argument is the same value.
class RegionSync extends WaldeTask<PollInput, void, ScheduleTriggerSource<PollInput>> {
  readonly inputSchema = z.strictObject({ region: z.literal('eu'), maxBatch: z.string() });
  readonly triggers = [WaldeTrigger.schedule('poll', POLL)];

  async handler(input: PollInput): Promise<void> {
    const source = this.context.event.source;
    const region: 'eu' = source.input.region;
    const batch: string = input.maxBatch;
    void [region, batch];
  }
}

// --- The two examples of the Surfaces of part 3, as they are written there --------------------------------

// dev/cloud/src/contracts/lead-created.ts
const LeadCreatedPayloadSchema = z.strictObject({ leadId: z.string().min(1) });
type LeadCreatedPayload = z.infer<typeof LeadCreatedPayloadSchema>;
const LeadCreated = WaldeEvent.define({ name: 'lead.created', payload: LeadCreatedPayloadSchema });

// dev/cloud/src/infra/crm-api.ts, reduced to what the examples call.
const CrmApi = {
  async upsert(_leadId: string, _options: { runId: string; publishedAt?: string }): Promise<void> {},
  async resyncAll(_options: { runId: string; for: string }): Promise<void> {},
};

// A Task subscribed to one event: the source is typed with the payload, so `source.input` and `publishedAt` are typed.
class SyncCrmOnLead extends WaldeTask<LeadCreatedPayload, void, EventTriggerSource<LeadCreatedPayload>> {
  readonly inputSchema = LeadCreatedPayloadSchema;
  readonly triggers = [WaldeTrigger.event('on-lead', LeadCreated)];

  async handler(input: LeadCreatedPayload): Promise<void> {
    const source = this.context.event.source;
    await CrmApi.upsert(source.input.leadId, { runId: this.context.event.id, publishedAt: source.publishedAt });
  }
}

// A Task with several triggers: the Task names its source types with their inputs, and the source narrows with its input by `kind`.
const PollInputSchema = z.strictObject({ reason: z.literal('timer') });
type PollInputBySchema = z.infer<typeof PollInputSchema>;
type SyncCrmSources = ScheduleTriggerSource<PollInputBySchema> | EventTriggerSource<LeadCreatedPayload>;

class SyncCrmSeveralTriggers extends WaldeTask<PollInputBySchema | LeadCreatedPayload, void, SyncCrmSources> {
  readonly inputSchema = z.union([PollInputSchema, LeadCreatedPayloadSchema]);
  readonly triggers = [
    WaldeTrigger.schedule('poll', WaldeSchedule.every(15).minutes().withInput({ reason: 'timer' })),
    WaldeTrigger.event('on-lead', LeadCreated),
  ];

  async handler(input: PollInputBySchema | LeadCreatedPayload): Promise<void> {
    const source = this.context.event.source;
    if (source.kind === 'schedule') {
      await CrmApi.resyncAll({ runId: this.context.event.id, for: source.scheduledTime });
      return;
    }
    await CrmApi.upsert(source.input.leadId, { runId: this.context.event.id });
  }
}

// A publisher's `emit` takes the payload of the event's schema, whatever the publishing Task's own input is.
class SubmitLead extends WaldeApi<{ email: string }, void> {
  readonly inputSchema = z.strictObject({ email: z.string() });
  async handler(input: { email: string }): Promise<void> {
    const published = await this.context.cloud.events()
      .emit(LeadCreated, { leadId: input.email })
      .resolve();
    if (published.isErr()) {
      throw new Error(published.error.message);
    }
    // @ts-expect-error a payload that misses the event's field does not compile
    this.context.cloud.events().emit(LeadCreated, {});
    // @ts-expect-error a payload of another type does not compile
    this.context.cloud.events().emit(LeadCreated, { leadId: 7 });
  }
}

// --- Must compile ---------------------------------------------------------------------------

// A payload-less schedule on a payload-less task.
class DailyDigest extends WaldeTask<undefined, void, ScheduleTriggerSource> {
  readonly inputSchema = WaldeInput.none();
  readonly triggers = [WaldeTrigger.schedule('nightly', WaldeSchedule.every(1).days())];
  async handler(): Promise<void> {}
}

// A schedule with a static input: the task names its source with the input, so `source.input` is typed.
class TypedSchedule extends WaldeTask<PollInput, void, ScheduleTriggerSource<PollInput>> {
  readonly inputSchema = z.strictObject({ region: z.literal('eu'), maxBatch: z.string() });
  readonly triggers = [WaldeTrigger.schedule('poll', POLL)];
  async handler(input: PollInput): Promise<void> {
    const source: ScheduleTriggerSource<PollInput> = this.context.event.source;
    const region: 'eu' = source.input.region;
    const batch: string = input.maxBatch;
    void [source, region, batch];
  }
}

// An event trigger whose payload is the task's input.
class OnLead extends WaldeTask<LeadCreated, void, EventTriggerSource<LeadCreated>> {
  readonly inputSchema = z.strictObject({ leadId: z.string() });
  readonly triggers = [event('on-lead', { name: 'lead.created', payload: this.inputSchema })];
  async handler(input: LeadCreated): Promise<void> {
    const leadId: string = this.context.event.source.input.leadId;
    void [input, leadId];
  }
}

// A task accepting a wider input than the payload, with several triggers, narrowing source and input together by `kind`.
type SyncSources = ScheduleTriggerSource<PollInput> | EventTriggerSource<LeadCreated>;
class SyncCrm extends WaldeTask<PollInput | LeadCreated, void, SyncSources> {
  readonly inputSchema = z.union([z.strictObject({ region: z.literal('eu'), maxBatch: z.string() }), z.strictObject({ leadId: z.string() })]);
  readonly triggers = [WaldeTrigger.schedule('poll', POLL), event('on-lead', { name: 'lead.created', payload: z.strictObject({ leadId: z.string() }) })];
  async handler(input: PollInput | LeadCreated): Promise<void> {
    const source = this.context.event.source;
    if (source.kind === 'schedule') {
      const region: 'eu' = source.input.region;
      void region;
      return;
    }
    const leadId: string = source.input.leadId;
    void [input, leadId];
  }
}

// An untyped source over a task with input takes the task's input.
class UntypedSource extends WaldeTask<PollInput, void, ScheduleTriggerSource> {
  readonly inputSchema = z.strictObject({ region: z.literal('eu'), maxBatch: z.string() });
  readonly triggers = [WaldeTrigger.schedule('poll', POLL)];
  async handler(input: PollInput): Promise<void> { void input; }
}

// An API with any input: its source declares none, and the handler's argument is the input.
class ContactForm extends WaldeApi<LeadCreated, { received: boolean }> {
  readonly inputSchema = z.strictObject({ leadId: z.string() });
  async handler(input: LeadCreated): Promise<{ received: boolean }> { return { received: input.leadId.length > 0 }; }
}

// A default task with an empty list, as before.
class Payloadless extends WaldeTask {
  readonly inputSchema = WaldeInput.none();
  readonly triggers: readonly WaldeTrigger<'http-api'>[] = [];
  async handler(): Promise<void> {}
}

// The tie itself, read as a type: a schedule trigger must deliver the input of the schedule source it was declared for.
type ScheduleTie = TaskTrigger<ScheduleTriggerSource<PollInput>, PollInput>;
const tie: ScheduleTie = { [TRIGGER_BRAND]: true, kind: 'schedule', [TRIGGER_PAYLOAD]: { region: 'eu', maxBatch: '100' } };
// @ts-expect-error a payload of another literal type is not the source's input
const tieRefused: ScheduleTie = { [TRIGGER_BRAND]: true, kind: 'schedule', [TRIGGER_PAYLOAD]: { region: 'us', maxBatch: '100' } };
// An untyped source takes the task's input, `undefined` here.
const untypedTie: TaskTrigger<ScheduleTriggerSource, undefined> = { [TRIGGER_BRAND]: true, kind: 'schedule', [TRIGGER_PAYLOAD]: undefined };
// @ts-expect-error `never` is a type-level member: a hand-written trigger without the required payload does not compile
const noPhantom: TaskTrigger<ScheduleTriggerSource, undefined> = { [TRIGGER_BRAND]: true, kind: 'schedule' };

// The step types of the builder: an interval is complete at its unit, a calendar schedule only at its zone.
const completeInterval: WaldeSchedule = WaldeSchedule.every(15).minutes();
const completeCalendar: WaldeSchedule = WaldeSchedule.weekly().on('monday', 'friday').at('09:00').inTimeZone('Europe/Rome');
const completeOnce: WaldeSchedule = WaldeSchedule.once('2026-12-31T23:00:00').inTimeZone('Europe/Rome');
const completeCron: WaldeSchedule = WaldeSchedule.cron('0 9 ? * MON-FRI *').inTimeZone('Europe/Rome');
const withStaticInput: WaldeSchedule<{ readonly region: 'eu'; readonly maxBatch: '100' }> = completeCalendar.withInput({ region: 'eu', maxBatch: '100' });
// @ts-expect-error the step after `at` is not a schedule: it has no time zone yet
const incompleteCalendar: WaldeSchedule = WaldeSchedule.daily().at('08:00');
// @ts-expect-error `on` is not a step of a daily schedule
WaldeSchedule.daily().on('monday');
// @ts-expect-error an interval names no time zone
WaldeSchedule.every(15).minutes().inTimeZone('UTC');

// --- Must not compile ---------------------------------------------------------------------------

// An event trigger whose payload is a type, on a payload-less task.
class EventOnPayloadless extends WaldeTask<undefined, void> {
  readonly inputSchema = WaldeInput.none();
  // @ts-expect-error the event source is untyped, so the trigger must deliver the task's input (undefined)
  readonly triggers = [event('on-lead', { name: 'lead.created', payload: z.strictObject({ leadId: z.string() }) })];
  async handler(): Promise<void> {}
}

// An event whose payload is not the input of the task's event source, through the real factories.
class EventOfAnotherPayload extends WaldeTask<LeadCreated, void, EventTriggerSource<LeadCreated>> {
  readonly inputSchema = z.strictObject({ leadId: z.string() });
  // @ts-expect-error the definition's payload is a PollInput, and the source delivers a LeadCreated
  readonly triggers = [WaldeTrigger.event('on-region', WaldeEvent.define({ name: 'region.changed', payload: z.strictObject({ region: z.literal('eu'), maxBatch: z.string() }) }))];
  async handler(input: LeadCreated): Promise<void> { void input; }
}

// A payload-less schedule on a task with input.
class PayloadlessScheduleOnTypedTask extends WaldeTask<PollInput, void, ScheduleTriggerSource<PollInput>> {
  readonly inputSchema = z.strictObject({ region: z.literal('eu'), maxBatch: z.string() });
  // @ts-expect-error a payload-less schedule does not deliver PollInput
  readonly triggers = [WaldeTrigger.schedule('poll', value(DAILY))];
  // The same through the builder: a schedule without a static input delivers `undefined`, never the task's input.
  // @ts-expect-error a built payload-less schedule does not deliver PollInput either
  readonly throughTheBuilder: readonly TaskTrigger<ScheduleTriggerSource<PollInput>, PollInput>[] = [WaldeTrigger.schedule('poll', WaldeSchedule.every(15).minutes())];
  async handler(input: PollInput): Promise<void> { void input; }
}

// A static input of another literal type: the builder keeps what was written, and the tie compares it.
class StaticInputOfAnotherLiteral extends WaldeTask<PollInput, void, ScheduleTriggerSource<PollInput>> {
  readonly inputSchema = z.strictObject({ region: z.literal('eu'), maxBatch: z.string() });
  // @ts-expect-error `region` is `'us'` here, and the source delivers `'eu'`
  readonly triggers = [WaldeTrigger.schedule('poll', WaldeSchedule.every(15).minutes().withInput({ region: 'us', maxBatch: '100' }))];
  async handler(input: PollInput): Promise<void> { void input; }
}

// A source whose input is outside the task's input.
// @ts-expect-error LeadCreated is not a PollInput
class SourceOutsideTaskInput extends WaldeTask<PollInput, void, EventTriggerSource<LeadCreated>> {
  readonly inputSchema = z.strictObject({ region: z.literal('eu'), maxBatch: z.string() });
  readonly triggers = [];
  async handler(input: PollInput): Promise<void> { void input; }
}

// A trigger of a kind the sources do not name.
class WrongKind extends WaldeTask<LeadCreated, void, EventTriggerSource<LeadCreated>> {
  readonly inputSchema = z.strictObject({ leadId: z.string() });
  // @ts-expect-error the task declares an event source alone
  readonly triggers = [WaldeTrigger.schedule('poll', value(DAILY))];
  async handler(input: LeadCreated): Promise<void> { void input; }
}

// An event trigger on an API: an API's triggers are sealed to http-api.
class EventOnApi extends WaldeApi {
  readonly inputSchema = WaldeInput.none();
  // @ts-expect-error an API is reached over HTTP and only over HTTP
  readonly triggers = [event('on-lead', { name: 'lead.created', payload: z.strictObject({ leadId: z.string() }) })];
  async handler(): Promise<void> {}
}

// A schedule trigger on an API, the same seal.
class ScheduleOnApi extends WaldeApi {
  readonly inputSchema = WaldeInput.none();
  // @ts-expect-error an API is reached over HTTP and only over HTTP
  readonly triggers = [WaldeTrigger.schedule('nightly', WaldeSchedule.daily().at('08:00').inTimeZone('UTC'))];
  async handler(): Promise<void> {}
}

// A command starts a workflow, so no source of a task names its kind.
class CommandOnTask extends WaldeTask<undefined, void, ScheduleTriggerSource> {
  readonly inputSchema = WaldeInput.none();
  // @ts-expect-error a whatsapp trigger starts a workflow
  readonly triggers = [WaldeTrigger.whatsapp('order')];
  async handler(): Promise<void> {}
}

class ConversationOnTask extends WaldeTask<undefined, void, ScheduleTriggerSource> {
  readonly inputSchema = WaldeInput.none();
  // @ts-expect-error a conversation trigger starts a workflow
  readonly triggers = [WaldeTrigger.conversation('order-by-chat', { title: 'Order', description: 'Orders.', input: WaldeInput.none(), timeZone: 'UTC', confirm: true })];
  async handler(): Promise<void> {}
}

// A hand-written trigger that carries no brand is refused, as before.
class HandWritten extends WaldeTask<undefined, void, ScheduleTriggerSource> {
  readonly inputSchema = WaldeInput.none();
  // @ts-expect-error a trigger is a branded descriptor, never a hand-written literal
  readonly triggers = [{ kind: 'schedule' }];
  async handler(): Promise<void> {}
}

// A calendar schedule without its time zone is a step, not a schedule: the compiler refuses it where a trigger is due.
class ScheduleWithoutTimeZone extends WaldeTask<undefined, void, ScheduleTriggerSource> {
  readonly inputSchema = WaldeInput.none();
  // @ts-expect-error `WaldeSchedule.daily().at('08:00')` is the step before `inTimeZone`, not a schedule
  readonly triggers = [WaldeTrigger.schedule('x', WaldeSchedule.daily().at('08:00'))];
  async handler(): Promise<void> {}
}

// An HTTP source declares no input: the handler's argument is the input.
class HttpSourceHasNoInput extends WaldeApi<LeadCreated, void> {
  readonly inputSchema = z.strictObject({ leadId: z.string() });
  async handler(input: LeadCreated): Promise<void> {
    const source = this.context.event.source;
    // @ts-expect-error an HTTP source carries no input
    const leadId: string = source.input.leadId;
    void [input, leadId];
  }
}

void [
  DailyLeadDigest, RegionSync,
  SyncCrmOnLead, SyncCrmSeveralTriggers, SubmitLead, LeadCreated,
  DailyDigest, TypedSchedule, OnLead, SyncCrm, UntypedSource, ContactForm, Payloadless,
  tie, tieRefused, untypedTie, noPhantom,
  completeInterval, completeCalendar, completeOnce, completeCron, withStaticInput, incompleteCalendar,
  EventOnPayloadless, EventOfAnotherPayload, PayloadlessScheduleOnTypedTask, StaticInputOfAnotherLiteral, SourceOutsideTaskInput, WrongKind, EventOnApi, ScheduleOnApi, CommandOnTask, ConversationOnTask, HandWritten, ScheduleWithoutTimeZone, HttpSourceHasNoInput,
];
