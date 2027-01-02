import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { FileSystemScaffoldingRepo } from '@/sdk/infra/adapters/filesystem/file-system-scaffolding-repo';
import { MakeWaldeWorkspace } from '@/sdk/make-walde-workspace';
import { WaldeSchedule } from '@/sdk/domain/entities/schedule';
import { ScaffoldApi } from '../workspace/scaffold-api';
import { ScaffoldProjectWorkspace } from '../workspace/scaffold-project-workspace';
import { ScaffoldTask, defaultEventTriggerIdOf, eventConstantNameOf, eventDefinitionFileStemOf } from '../workspace/scaffold-task';

/**
 * `ScaffoldTask` scaffolds one task and its contracts under `dev/cloud/src/`,
 * keeps the typeRoots registry and the task directory's barrel in sync, and
 * ensures `zod` in `dev/cloud/package.json`. `ScaffoldApi` delegates to it
 * while choosing the directory by what the workspace already holds.
 */

let workspaceDir: string;

function read(relativePath: string): string {
  return fs.readFileSync(path.join(workspaceDir, relativePath), 'utf8');
}

function exists(relativePath: string): boolean {
  return fs.existsSync(path.join(workspaceDir, relativePath));
}

describe('ScaffoldTask and ScaffoldApi', () => {
  let repo: FileSystemScaffoldingRepo;

  beforeEach(() => {
    workspaceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-scaffold-task-'));
    repo = new FileSystemScaffoldingRepo();
  });

  afterEach(() => {
    fs.rmSync(workspaceDir, { recursive: true, force: true });
  });

  it('scaffolds an API task into dev/cloud/src/tasks/, its contracts, the barrel, the registry and zod', async () => {
    fs.mkdirSync(path.join(workspaceDir, 'dev/cloud'), { recursive: true });
    fs.writeFileSync(
      path.join(workspaceDir, 'dev/cloud/package.json'),
      JSON.stringify({ name: 'cloud', dependencies: { '@walde.ai/sdk': 'latest' } }, null, 2),
      'utf8',
    );

    const result = await new ScaffoldTask(repo).execute({ name: 'ContactForm', kind: 'api', targetPath: workspaceDir });

    expect(result.isOk()).toBe(true);
    expect(result.unwrap()).toEqual({ kebab: 'contact-form', className: 'ContactForm', camel: 'contactForm', directory: 'tasks' });
    expect(read('dev/cloud/src/tasks/contact-form.ts')).toContain('export class ContactForm extends WaldeApi<ContactFormInput, ContactFormOutput>');
    expect(read('dev/cloud/src/contracts/contact-form.ts')).toContain('export const ContactFormInputSchema = z.strictObject({});');
    expect(read('dev/cloud/src/tasks/index.ts')).toContain("export { ContactForm } from './contact-form';");
    expect(read('dev/ui/types/walde-cloud-api/index.d.ts')).toContain('contactForm: { input: ContactFormInput; output: ContactFormOutput };');
    expect(JSON.parse(read('dev/cloud/package.json')).dependencies.zod).toBe('^4');
  });

  it('keeps the registry well-formed across several tasks, one entry per line and one import per task', async () => {
    const interactor = new ScaffoldTask(repo);
    await interactor.execute({ name: 'ContactForm', kind: 'api', targetPath: workspaceDir });
    await interactor.execute({ name: 'GreetApi', kind: 'api', targetPath: workspaceDir });
    await interactor.execute({ name: 'StatusApi', kind: 'api', targetPath: workspaceDir });

    const registry = read('dev/ui/types/walde-cloud-api/index.d.ts');
    expect(registry.replace(/^\/\/ Auto-managed by Walde\..*$/m, '<header>')).toBe(
      [
        '<header>',
        "import type {} from '@walde.ai/sdk';",
        "import type { ContactFormInput, ContactFormOutput } from '../../../cloud/src/contracts/contact-form';",
        "import type { GreetApiInput, GreetApiOutput } from '../../../cloud/src/contracts/greet-api';",
        "import type { StatusApiInput, StatusApiOutput } from '../../../cloud/src/contracts/status-api';",
        '',
        "declare module '@walde.ai/sdk' {",
        '  interface WaldeApiRegistry {',
        '    contactForm: { input: ContactFormInput; output: ContactFormOutput };',
        '    greetApi: { input: GreetApiInput; output: GreetApiOutput };',
        '    statusApi: { input: StatusApiInput; output: StatusApiOutput };',
        '  }',
        '}',
        '',
      ].join('\n'),
    );
    expect(read('dev/cloud/src/tasks/index.ts').replace(/^\/\/ Auto-managed by Walde\..*$/m, '<header>')).toBe(
      [
        '<header>',
        "export { ContactForm } from './contact-form';",
        "export { GreetApi } from './greet-api';",
        "export { StatusApi } from './status-api';",
        '',
      ].join('\n'),
    );
  });

  it('refuses a kind the platform cannot scaffold, before touching the disk', async () => {
    const result = await new ScaffoldTask(repo).execute({ name: 'DailyDigest', kind: 'cron' as never, targetPath: workspaceDir });

    expect(result.isErr()).toBe(true);
    expect(result.unwrapErr()).toContain('--kind');
    expect(result.unwrapErr()).toContain('api, task');
    expect(exists('dev')).toBe(false);
  });

  it('refuses a plain task without its trigger, and a trigger on an API, before touching the disk', async () => {
    const noTrigger = await new ScaffoldTask(repo).execute({ name: 'DailyDigest', kind: 'task', targetPath: workspaceDir });
    expect(noTrigger.unwrapErr()).toBe('walde task create --kind task requires a trigger: pass the schedule it runs under, or the event it subscribes to.');

    const onApi = await new ScaffoldTask(repo).execute({
      name: 'DailyDigest',
      kind: 'api',
      targetPath: workspaceDir,
      trigger: { kind: 'schedule', id: 'schedule', schedule: WaldeSchedule.every(1).days() },
    });
    expect(onApi.unwrapErr()).toBe('walde task create --kind api takes no trigger; an API is reached over HTTP.');

    const badId = await new ScaffoldTask(repo).execute({
      name: 'DailyDigest',
      kind: 'task',
      targetPath: workspaceDir,
      trigger: { kind: 'schedule', id: 'Nightly', schedule: WaldeSchedule.every(1).days() },
    });
    expect(badId.unwrapErr()).toBe('walde task create requires --trigger-id to be 1 to 30 lowercase letters, digits or dashes that never start or end with a dash; received "Nightly".');
    expect(exists('dev')).toBe(false);
  });

  it('refuses a name that is not a PascalCase task name, before touching the disk', async () => {
    for (const name of ['contact-form', 'contact_form', '', 'Contact Form', '2026Form', 'A'.repeat(61)]) {
      const result = await new ScaffoldTask(repo).execute({ name, kind: 'api', targetPath: workspaceDir });
      expect(result.isErr(), JSON.stringify(name)).toBe(true);
      expect(result.unwrapErr(), JSON.stringify(name)).toMatch(/--name/);
    }
    expect(exists('dev')).toBe(false);
  });

  it('refuses an API task whose route API Gateway reserves (Ping, Sping), explaining why, before touching the disk (#1763)', async () => {
    for (const name of ['Ping', 'Sping']) {
      const result = await new ScaffoldTask(repo).execute({ name, kind: 'api', targetPath: workspaceDir });
      expect(result.isErr(), name).toBe(true);
      expect(result.unwrapErr(), name).toContain(`"${name.toLowerCase()}" is reserved`);
      expect(result.unwrapErr(), name).toContain('health check');
    }
    expect(exists('dev')).toBe(false);

    // A name that merely contains a reserved one is a different route.
    const allowed = await new ScaffoldTask(repo).execute({ name: 'PingStatus', kind: 'api', targetPath: workspaceDir });
    expect(allowed.isOk()).toBe(true);
  });

  it('refuses a name that already exists in WaldeApiRegistry or as a file in either directory', async () => {
    await new ScaffoldTask(repo).execute({ name: 'ContactForm', kind: 'api', targetPath: workspaceDir });

    const duplicate = await new ScaffoldTask(repo).execute({ name: 'ContactForm', kind: 'api', targetPath: workspaceDir });
    expect(duplicate.isErr()).toBe(true);
    expect(duplicate.unwrapErr()).toContain('contactForm');

    // A file that already lives in the legacy directory, with no registry entry: still refused, naming the file.
    fs.mkdirSync(path.join(workspaceDir, 'dev/cloud/src/apis'), { recursive: true });
    fs.writeFileSync(path.join(workspaceDir, 'dev/cloud/src/apis/legacy-only.ts'), 'export class LegacyOnly {}\n', 'utf8');
    const collides = await new ScaffoldTask(repo).execute({ name: 'LegacyOnly', kind: 'api', targetPath: workspaceDir });
    expect(collides.isErr()).toBe(true);
    expect(collides.unwrapErr()).toContain('dev/cloud/src/apis/legacy-only.ts');
  });

  it('ScaffoldApi writes into apis/ when apis/ exists and tasks/ does not, and into tasks/ otherwise', async () => {
    // A fresh workspace: no apis/ directory, so tasks/ is chosen.
    const fresh = await new ScaffoldApi(repo).execute({ name: 'GreetApi', targetPath: workspaceDir });
    expect(fresh.isOk()).toBe(true);
    expect(fresh.unwrap().directory).toBe('tasks');
    expect(exists('dev/cloud/src/tasks/greet-api.ts')).toBe(true);

    // A legacy workspace: apis/ exists and tasks/ does not, so apis/ is kept.
    const legacyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-scaffold-legacy-'));
    try {
      fs.mkdirSync(path.join(legacyDir, 'dev/cloud/src/apis'), { recursive: true });
      const legacy = await new ScaffoldApi(repo).execute({ name: 'StatusApi', targetPath: legacyDir });
      expect(legacy.isOk()).toBe(true);
      expect(legacy.unwrap().directory).toBe('apis');
      expect(fs.existsSync(path.join(legacyDir, 'dev/cloud/src/apis/status-api.ts'))).toBe(true);
      expect(fs.existsSync(path.join(legacyDir, 'dev/cloud/src/tasks'))).toBe(false);
    } finally {
      fs.rmSync(legacyDir, { recursive: true, force: true });
    }
  });

  it('ScaffoldProjectWorkspace creates dev/cloud/src/tasks/ with its barrel, never dev/cloud/src/apis/', async () => {
    const result = await new ScaffoldProjectWorkspace(repo).execute({ targetPath: workspaceDir });

    expect(result.isOk()).toBe(true);
    expect(exists('dev/cloud/src/tasks/index.ts')).toBe(true);
    expect(exists('dev/ui/types/walde-cloud-api/index.d.ts')).toBe(true);
    expect(exists('dev/cloud/src/apis')).toBe(false);
  });

  it('MakeWaldeWorkspace().task(...).scaffold().resolve() runs the same scaffold, and resolving the navigation future refuses', async () => {
    const nav = await MakeWaldeWorkspace().task({ name: 'StatusApi', kind: 'api', targetPath: workspaceDir }).resolve();
    expect(nav.isErr()).toBe(true);

    const created = await MakeWaldeWorkspace().task({ name: 'StatusApi', kind: 'api', targetPath: workspaceDir }).scaffold().resolve();
    expect(created.isOk()).toBe(true);
    expect(exists('dev/cloud/src/tasks/status-api.ts')).toBe(true);
  });
});

/**
 * A plain task under a schedule trigger (spec
 * `issues/2026-12-15-scheduled-event-triggers`, part 2): the task file
 * declares `WaldeInput.none()` and its schedule, written as the chain that
 * produced it; no contracts file and no registry entry are written, and the
 * barrel export is kept.
 */
describe('ScaffoldTask: a plain task under a schedule trigger', () => {
  let repo: FileSystemScaffoldingRepo;

  beforeEach(() => {
    workspaceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-scaffold-scheduled-task-'));
    repo = new FileSystemScaffoldingRepo();
  });

  afterEach(() => {
    fs.rmSync(workspaceDir, { recursive: true, force: true });
  });

  it('scaffolds a scheduled task into dev/cloud/src/tasks/ with its schedule, and writes neither contracts nor a registry entry', async () => {
    const result = await new ScaffoldTask(repo).execute({
      name: 'NightlyDigest',
      kind: 'task',
      targetPath: workspaceDir,
      trigger: { kind: 'schedule', id: 'schedule', schedule: WaldeSchedule.daily().at('08:00').inTimeZone('Europe/Rome') },
    });

    expect(result.isOk()).toBe(true);
    expect(result.unwrap()).toEqual({
      kebab: 'nightly-digest',
      className: 'NightlyDigest',
      camel: 'nightlyDigest',
      directory: 'tasks',
      trigger: { kind: 'schedule', id: 'schedule', description: 'every day at 08:00 Europe/Rome' },
    });
    expect(read('dev/cloud/src/tasks/nightly-digest.ts')).toBe([
      "import { WaldeInput, WaldeSchedule, WaldeTask, WaldeTrigger } from '@walde.ai/sdk';",
      "import type { ScheduleTriggerSource } from '@walde.ai/sdk';",
      '',
      '// A scheduled task: on the deployed site it runs when its schedule says so, never over HTTP.',
      '// Under `walde dev` it runs only through: walde task run nightly-digest --trigger schedule',
      'export class NightlyDigest extends WaldeTask<undefined, void, ScheduleTriggerSource> {',
      '  readonly inputSchema = WaldeInput.none();',
      '  readonly triggers = [',
      "    WaldeTrigger.schedule('schedule', WaldeSchedule.daily().at('08:00').inTimeZone('Europe/Rome')),",
      '  ];',
      '',
      '  async handler(): Promise<void> {',
      "    throw new Error('Not implemented');",
      '  }',
      '}',
      '',
    ].join('\n'));
    expect(exists('dev/cloud/src/contracts')).toBe(false);
    expect(exists('dev/ui/types/walde-cloud-api/index.d.ts')).toBe(false);
    expect(read('dev/cloud/src/tasks/index.ts')).toContain("export { NightlyDigest } from './nightly-digest';");
  });

  it('writes the schedule under the id given, as the chain that produced it', async () => {
    const result = await new ScaffoldTask(repo).execute({
      name: 'DataRetention',
      kind: 'task',
      targetPath: workspaceDir,
      trigger: { kind: 'schedule', id: 'purge', schedule: WaldeSchedule.every(1).days() },
    });

    expect(result.unwrap().trigger).toEqual({ kind: 'schedule', id: 'purge', description: 'every 1 day' });
    expect(read('dev/cloud/src/tasks/data-retention.ts')).toContain("WaldeTrigger.schedule('purge', WaldeSchedule.every(1).days()),");
    expect(read('dev/cloud/src/tasks/data-retention.ts')).toContain('walde task run data-retention --trigger purge');
  });

  it('refuses a task file that already exists, naming it', async () => {
    await new ScaffoldTask(repo).execute({ name: 'NightlyDigest', kind: 'task', targetPath: workspaceDir, trigger: { kind: 'schedule', id: 'schedule', schedule: WaldeSchedule.every(1).days() } });

    const again = await new ScaffoldTask(repo).execute({ name: 'NightlyDigest', kind: 'task', targetPath: workspaceDir, trigger: { kind: 'schedule', id: 'schedule', schedule: WaldeSchedule.every(1).days() } });

    expect(again.unwrapErr()).toContain('dev/cloud/src/tasks/nightly-digest.ts');
  });

});

/**
 * An event trigger's scaffold (spec `issues/2026-12-15-scheduled-event-triggers`,
 * part 3): the definition file of the event, the task file that takes its
 * input from it, the barrel export and no registry entry.
 */
describe('ScaffoldTask: an event trigger', () => {
  let repo: FileSystemScaffoldingRepo;

  beforeEach(() => {
    workspaceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-scaffold-event-'));
    repo = new FileSystemScaffoldingRepo();
  });

  afterEach(() => {
    fs.rmSync(workspaceDir, { recursive: true, force: true });
  });

  it('writes the definition file of the event with an empty payload under a TODO, and the task that subscribes to it', async () => {
    const result = await new ScaffoldTask(repo).execute({
      name: 'OnLeadCreated',
      kind: 'task',
      targetPath: workspaceDir,
      trigger: { kind: 'event', id: 'on-lead', eventName: 'lead.created' },
    });

    expect(result.isOk()).toBe(true);
    expect(result.unwrap()).toEqual({
      kebab: 'on-lead-created',
      className: 'OnLeadCreated',
      camel: 'onLeadCreated',
      directory: 'tasks',
      trigger: { kind: 'event', id: 'on-lead', description: 'lead.created', eventName: 'lead.created', eventDefinitionFile: 'dev/cloud/src/contracts/lead-created.ts' },
    });
    const definition = read('dev/cloud/src/contracts/lead-created.ts');
    expect(definition).toContain('export const LeadCreatedPayloadSchema = z.strictObject({});');
    expect(definition).toContain('export type LeadCreatedPayload = z.infer<typeof LeadCreatedPayloadSchema>;');
    expect(definition).toContain("export const LeadCreated = WaldeEvent.define({ name: 'lead.created', payload: LeadCreatedPayloadSchema });");
    expect(definition).toContain('TODO');
    const task = read('dev/cloud/src/tasks/on-lead-created.ts');
    expect(task).toContain("import { LeadCreated, LeadCreatedPayloadSchema } from '../contracts/lead-created';");
    expect(task).toContain("export class OnLeadCreated extends WaldeTask<LeadCreatedPayload, void, EventTriggerSource<LeadCreatedPayload>> {");
    expect(task).toContain('readonly inputSchema = LeadCreatedPayloadSchema;');
    expect(task).toContain("WaldeTrigger.event('on-lead', LeadCreated)");
    expect(task).toContain("walde event emit lead.created --data '{...}'");
    expect(read('dev/cloud/src/tasks/index.ts')).toContain("export { OnLeadCreated } from './on-lead-created';");
    expect(exists('dev/ui/types/walde-cloud-api/index.d.ts')).toBe(false);
  });

  it('names the constant after the event in PascalCase, the definition file with dots as dashes, and takes on-<dashes> as the default trigger id', async () => {
    const result = await new ScaffoldTask(repo).execute({
      name: 'OnOrderPaid',
      kind: 'task',
      targetPath: workspaceDir,
      trigger: { kind: 'event', id: defaultEventTriggerIdOf('order.paid.v2'), eventName: 'order.paid.v2' },
    });

    expect(result.unwrap().trigger).toMatchObject({ id: 'on-order-paid-v2', eventName: 'order.paid.v2', eventDefinitionFile: 'dev/cloud/src/contracts/order-paid-v2.ts' });
    expect(read('dev/cloud/src/contracts/order-paid-v2.ts')).toContain('export const OrderPaidV2 = WaldeEvent.define({ name: \'order.paid.v2\', payload: OrderPaidV2PayloadSchema });');
    expect(eventConstantNameOf('order.created')).toBe('OrderCreated');
    expect(eventDefinitionFileStemOf('order.created')).toBe('order-created');
  });

  it('refuses when the definition file exists already, and leaves the disk untouched', async () => {
    fs.mkdirSync(path.join(workspaceDir, 'dev/cloud/src/contracts'), { recursive: true });
    fs.writeFileSync(path.join(workspaceDir, 'dev/cloud/src/contracts/lead-created.ts'), 'export const LeadCreated = 1;', 'utf8');

    const result = await new ScaffoldTask(repo).execute({
      name: 'OnLeadCreated',
      kind: 'task',
      targetPath: workspaceDir,
      trigger: { kind: 'event', id: 'on-lead', eventName: 'lead.created' },
    });

    expect(result.unwrapErr()).toBe('An event definition already exists at dev/cloud/src/contracts/lead-created.ts; import its constant and pass --trigger-id to add a trigger, or choose another --event.');
    expect(exists('dev/cloud/src/tasks')).toBe(false);
  });

  it('subscribes to an event of the platform through the definition of the SDK, and writes no definition file', async () => {
    for (const { name, stem, eventName, definition, payload } of [
      { name: 'AnswerCustomer', stem: 'answer-customer', eventName: 'walde.whatsapp.message', definition: 'WaldeWhatsApp.Message', payload: 'WaldeWhatsAppCustomerMessage' },
      { name: 'ReadStatus', stem: 'read-status', eventName: 'walde.whatsapp.status', definition: 'WaldeWhatsApp.Status', payload: 'WaldeWhatsAppMessageStatus' },
    ]) {
      const result = await new ScaffoldTask(repo).execute({ name, kind: 'task', targetPath: workspaceDir, trigger: { kind: 'event', id: 'on-whatsapp', eventName } });

      expect(result.unwrap().trigger).toEqual({ kind: 'event', id: 'on-whatsapp', description: eventName, eventName });
      const task = read(`dev/cloud/src/tasks/${stem}.ts`);
      expect(task).toContain("import { WaldeTask, WaldeTrigger, WaldeWhatsApp } from '@walde.ai/sdk';");
      expect(task).toContain(`import type { EventTriggerSource, ${payload} } from '@walde.ai/sdk';`);
      expect(task).toContain(`export class ${name} extends WaldeTask<${payload}, void, EventTriggerSource<${payload}>> {`);
      expect(task).toContain(`readonly inputSchema = ${definition}.payload;`);
      expect(task).toContain(`WaldeTrigger.event('on-whatsapp', ${definition}),`);
      expect(read('dev/cloud/src/tasks/index.ts')).toContain(`export { ${name} } from './${stem}';`);
    }
    expect(exists('dev/cloud/src/contracts')).toBe(false);
    const answering = read('dev/cloud/src/tasks/answer-customer.ts');
    expect(answering).toContain('readonly permissions = [WaldeWhatsApp.grant().send()] as const;');
    expect(answering).toContain('// Under `walde dev`: walde whatsapp receive "Hello" --from +393335550123');
    expect(answering).toContain('await whatsapp.to(message.customer.id).text(answer).resolve();');
  });

  it('subscribes to an event of Stripe by the type that Stripe gives it', async () => {
    const eventName = 'walde.stripe.payment-intent.payment-failed';
    (await new ScaffoldTask(repo).execute({ name: 'TellTheShop', kind: 'task', targetPath: workspaceDir, trigger: { kind: 'event', id: 'on-failure', eventName } })).unwrap();

    const task = read('dev/cloud/src/tasks/tell-the-shop.ts');
    expect(task).toContain("import { WaldeStripe, WaldeTask, WaldeTrigger } from '@walde.ai/sdk';");
    expect(task).toContain("import type { EventTriggerSource, WaldeStripeEvent } from '@walde.ai/sdk';");
    expect(task).toContain("readonly inputSchema = WaldeStripe.event('payment_intent.payment_failed').payload;");
    expect(task).toContain("WaldeTrigger.event('on-failure', WaldeStripe.event('payment_intent.payment_failed')),");
    expect(exists('dev/cloud/src/contracts')).toBe(false);
  });

  it('writes a task that reads a paid checkout with the client of Stripe', async () => {
    const eventName = 'walde.stripe.checkout.session.completed';
    const { trigger } = (await new ScaffoldTask(repo).execute({ name: 'FulfilOrder', kind: 'task', targetPath: workspaceDir, trigger: { kind: 'event', id: 'on-paid', eventName } })).unwrap();
    expect(trigger).toEqual({ kind: 'event', id: 'on-paid', description: eventName, eventName });

    const task = read('dev/cloud/src/tasks/fulfil-order.ts');
    expect(task).toContain("import Stripe from 'stripe';");
    expect(task).toContain("const Paid = WaldeStripe.event('checkout.session.completed');");
    expect(task).toContain('readonly inputSchema = Paid.payload;');
    expect(task).toContain("WaldeTrigger.event('on-paid', Paid),");
    expect(task).toContain('readonly permissions = [WaldeStripe.grant().read()] as const;');
    expect(task).toContain('checkout.sessions.retrieve(event.objectId');
    expect(exists('dev/cloud/src/contracts')).toBe(false);
  });

  it('refuses a malformed event name and one of a namespace reserved to the platform, before touching the disk', async () => {
    const malformed = await new ScaffoldTask(repo).execute({ name: 'OnLead', kind: 'task', targetPath: workspaceDir, trigger: { kind: 'event', id: 'on-lead', eventName: 'Lead.Created' } });
    expect(malformed.unwrapErr()).toContain('--event must be an event name matching ^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$ and at most 64 characters; received "Lead.Created".');

    const reserved = await new ScaffoldTask(repo).execute({ name: 'OnLead', kind: 'task', targetPath: workspaceDir, trigger: { kind: 'event', id: 'on-lead', eventName: 'notification.admin' } });
    expect(reserved.unwrapErr()).toBe('walde task create --event "notification.admin" names an event of the "notification." namespace, which belongs to the platform.');
    const ofPlatform = await new ScaffoldTask(repo).execute({ name: 'OnLead', kind: 'task', targetPath: workspaceDir, trigger: { kind: 'event', id: 'on-lead', eventName: 'walde.whatsapp.other' } });
    expect(ofPlatform.unwrapErr()).toContain('names an event of the "walde." namespace, which belongs to the platform.');
    expect(exists('dev')).toBe(false);
  });
});
