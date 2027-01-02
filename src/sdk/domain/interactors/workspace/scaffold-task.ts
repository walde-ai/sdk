import * as path from 'path';

import { Result, err, ok } from '@/std';

import type { WaldeSchedule } from '@/sdk/domain/entities/schedule';
import { renderScheduleSource } from '@/sdk/domain/entities/schedule';
import type { TaskKind } from '@/sdk/domain/entities/task-context';
import { reservedHttpApiRouteReason } from '@/sdk/domain/entities/task-trigger';
import { EVENT_NAME_MAX_LENGTH, EVENT_NAME_PATTERN, isPlatformEventName, isSubscribableEventName, reservedOpPrefixOf } from '@/sdk/domain/entities/walde-event';
import { STRIPE_EVENT_TYPES, WHATSAPP_MESSAGE_EVENT_NAME, WHATSAPP_STATUS_EVENT_NAME, stripeEventName } from '@/sdk/domain/entities/walde-cloud-event';
import { kebabToPascal, pascalToKebab } from '@/sdk/domain/entities/store-definition-reader';
import { IScaffoldingRepo } from '@/sdk/domain/ports/out/scaffolding-repo';
import { TRIGGER_ID_PATTERN } from '@/sdk/domain/entities/queued-trigger-reader';

import { buildBarrelContent, EnsureApiRegistry, REGISTRY_RELATIVE_PATH } from './ensure-api-registry';
import { ensureZodDependency } from './ensure-zod-dependency';
import { CONTRACTS_RELATIVE_PATH, relativeDirectoryOf } from './task-directories';
import type { ScaffoldTaskDirectory } from './task-directories';
import { UI_REGISTRY_CLOUD_IMPORT_PREFIX, repairUiRegistryCloudImports } from './ui-api-registry-paths';

/** The task kinds a task file can be scaffolded as: an API, and a plain task under a schedule or an event trigger. */
export const SCAFFOLDABLE_TASK_KINDS: readonly TaskKind[] = Object.freeze(['api', 'task'] as const);

/**
 * A task name is the name of its file: one to sixty lowercase letters,
 * digits or dashes, never starting or ending with a dash.
 */
const TASK_NAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;

const PASCAL_NAME_PATTERN = /^[A-Z][A-Za-z0-9]*$/;

/** The trigger a plain task is scaffolded under: a schedule, or an application event. */
export type ScaffoldTaskTrigger = ScaffoldTaskScheduleTrigger | ScaffoldTaskEventTrigger;

/** A schedule trigger: the schedule the scaffold writes, built by the caller and rendered as the chain that produced it. */
export interface ScaffoldTaskScheduleTrigger {
  readonly kind: 'schedule';
  /** The id of the trigger inside the task; `schedule` unless the developer names one. */
  readonly id: string;
  readonly schedule: WaldeSchedule;
}

/**
 * An event trigger: the task runs when the application event of the name is
 * published. The scaffold also writes the definition file of the event,
 * `dev/cloud/src/contracts/<name with dots as dashes>.ts`, with an empty
 * payload under a TODO, unless that file exists already. An event of the
 * platform is defined in the SDK, so it gets no such file.
 */
export interface ScaffoldTaskEventTrigger {
  readonly kind: 'event';
  /** The id of the trigger inside the task; `on-<name with dots as dashes>` unless the developer names one. */
  readonly id: string;
  /** The event name the trigger subscribes to. */
  readonly eventName: string;
}

/** The id an event trigger takes unless the developer names one: `on-<event name with dots as dashes>`. */
export function defaultEventTriggerIdOf(eventName: string): string {
  return `on-${eventName.replace(/\./g, '-')}`;
}

/** The constant an event's definition is exported under: the event name in PascalCase (`order.created` is `OrderCreated`). */
export function eventConstantNameOf(eventName: string): string {
  return eventName
    .split(/[.-]/)
    .filter((segment) => segment.length > 0)
    .map((segment) => segment.charAt(0).toUpperCase() + segment.slice(1))
    .join('');
}

/** The stem of the file an event's definition lives in: the event name with dots as dashes. */
export function eventDefinitionFileStemOf(eventName: string): string {
  return eventName.replace(/\./g, '-');
}

export interface ScaffoldTaskParams {
  /** The task's PascalCase class name, which is the PascalCase form of its file's name (`ContactForm`). */
  name: string;
  /** The kind of task to scaffold: an API, or a plain task under a trigger. */
  kind: TaskKind;
  /** Absolute path to the project root (the folder containing walde.json) */
  targetPath: string;
  /** The directory the task file is written to; the canonical tasks directory when omitted. */
  directory?: ScaffoldTaskDirectory;
  /** The trigger a plain task (`kind: 'task'`) is scaffolded under: required for that kind, refused for an API. */
  trigger?: ScaffoldTaskTrigger;
}

/** What the scaffold wrote, for the caller to report: the three name forms, the directory chosen, and the trigger of a plain task. */
export interface ScaffoldTaskResult {
  /** The kebab-case file stem, which is the task's name. */
  kebab: string;
  /** The class name: the PascalCase form of the stem. */
  className: string;
  /** The registry key: the camelCase form of the stem. */
  camel: string;
  /** The directory the task file was written to. */
  directory: ScaffoldTaskDirectory;
  /** The trigger a plain task was scaffolded under; absent for an API, which is reached over HTTP. */
  trigger?: ScaffoldTaskResultTrigger;
}

/** The trigger the scaffold wrote, for the caller to report: a schedule as its sentence, an event as its name. */
export interface ScaffoldTaskResultTrigger {
  readonly kind: 'schedule' | 'event';
  readonly id: string;
  readonly description: string;
  /** An event trigger alone: the name of the event it subscribes to. */
  readonly eventName?: string;
  /** An event of the project alone: the definition file the scaffold wrote, relative to the project root. */
  readonly eventDefinitionFile?: string;
}

interface ScaffoldTaskNames {
  kebab: string;
  className: string;
  camel: string;
}

/**
 * Derive the file name, the class name and the registry key from the given
 * PascalCase name, and refuse a name that is not one. The push reads a
 * task's name off its file and requires its class to be that name in
 * PascalCase, so a name whose round trip changes it would never push.
 */
function deriveNames(name: string): Result<ScaffoldTaskNames, string> {
  const refuse = (reason: string): Result<ScaffoldTaskNames, string> => err(
    `walde task create requires --name to be the task's PascalCase name (ContactForm); received "${name}": ${reason}`,
  );

  if (!PASCAL_NAME_PATTERN.test(name)) {
    return refuse('a PascalCase name starts with a letter and continues with letters and digits only.');
  }
  const kebab = pascalToKebab(name);
  const className = kebabToPascal(kebab);
  if (className !== name || !TASK_NAME_PATTERN.test(kebab)) {
    return refuse('the name cannot be turned into a task file name and back unchanged.');
  }
  return ok({ kebab, className, camel: `${name.charAt(0).toLowerCase()}${name.slice(1)}` });
}

function buildContractsContent(className: string, kebab: string): string {
  return [
    `// ${kebab}.ts — contracts for ${className}`,
    `import { z } from 'zod';`,
    '',
    `// TODO: define the input fields for ${className} (the platform validates`,
    `// every request against this schema before the handler runs)`,
    `export const ${className}InputSchema = z.strictObject({});`,
    '',
    `export type ${className}Input = z.infer<typeof ${className}InputSchema>;`,
    '',
    `// TODO: define the output fields for ${className}`,
    `export const ${className}OutputSchema = z.strictObject({});`,
    '',
    `export type ${className}Output = z.infer<typeof ${className}OutputSchema>;`,
    '',
  ].join('\n');
}

/**
 * The task file of a plain task under a schedule trigger: a `WaldeTask`
 * subclass that takes no input and runs when its schedule says so. The
 * schedule is rendered as the builder chain that produced it, so the file
 * reads as the developer would have written it.
 */
function buildScheduledTaskContent(className: string, kebab: string, trigger: ScaffoldTaskScheduleTrigger): string {
  return [
    "import { WaldeInput, WaldeSchedule, WaldeTask, WaldeTrigger } from '@walde.ai/sdk';",
    "import type { ScheduleTriggerSource } from '@walde.ai/sdk';",
    '',
    '// A scheduled task: on the deployed site it runs when its schedule says so, never over HTTP.',
    `// Under \`walde dev\` it runs only through: walde task run ${kebab} --trigger ${trigger.id}`,
    `export class ${className} extends WaldeTask<undefined, void, ScheduleTriggerSource> {`,
    `  readonly inputSchema = WaldeInput.none();`,
    `  readonly triggers = [`,
    `    WaldeTrigger.schedule('${trigger.id}', ${renderScheduleSource(trigger.schedule.spec)}),`,
    `  ];`,
    '',
    `  async handler(): Promise<void> {`,
    `    throw new Error('Not implemented');`,
    '  }',
    '}',
    '',
  ].join('\n');
}

/**
 * The definition file of an application event (spec
 * `issues/2026-12-15-scheduled-event-triggers`, part 3): the payload schema
 * under a TODO, the type it infers, and the definition the publisher and
 * every subscriber import.
 */
function buildEventDefinitionContent(eventName: string): string {
  const constant = eventConstantNameOf(eventName);
  const stem = eventDefinitionFileStemOf(eventName);
  return [
    `// ${stem}.ts — the application event ${eventName}`,
    "import { WaldeEvent } from '@walde.ai/sdk';",
    "import { z } from 'zod';",
    '',
    `// TODO: define the payload of ${eventName}. The publisher validates against this`,
    '// schema before the event reaches the bus, and every subscriber validates it again',
    '// on arrival. A change a subscriber deployed from an earlier push would refuse',
    '// takes a new event name, by convention with a version suffix.',
    `export const ${constant}PayloadSchema = z.strictObject({});`,
    '',
    `export type ${constant}Payload = z.infer<typeof ${constant}PayloadSchema>;`,
    '',
    `export const ${constant} = WaldeEvent.define({ name: '${eventName}', payload: ${constant}PayloadSchema });`,
    '',
  ].join('\n');
}

/** How a task file names what it takes from the definition of an event. */
interface EventReference {
  readonly definition: string;
  readonly schema: string;
  readonly payload: string;
  /** Its import lines, the one of `WaldeTask` and `WaldeTrigger` among them. */
  readonly imports: readonly string[];
}

const STRIPE_CHECKOUT_COMPLETED = stripeEventName('checkout.session.completed');

interface PlatformEventReference extends Pick<EventReference, 'definition' | 'payload'> {
  /** The class of the SDK that holds the event. */
  readonly owner: string;
}

/** The events of the platform, by name: how the SDK spells each, and the type of its payload. */
const PLATFORM_EVENT_REFERENCES: ReadonlyMap<string, PlatformEventReference> = new Map([
  [WHATSAPP_MESSAGE_EVENT_NAME, { owner: 'WaldeWhatsApp', definition: 'WaldeWhatsApp.Message', payload: 'WaldeWhatsAppCustomerMessage' }],
  [WHATSAPP_STATUS_EVENT_NAME, { owner: 'WaldeWhatsApp', definition: 'WaldeWhatsApp.Status', payload: 'WaldeWhatsAppMessageStatus' }],
  ...STRIPE_EVENT_TYPES.map((type): [string, PlatformEventReference] => [
    stripeEventName(type), { owner: 'WaldeStripe', definition: `WaldeStripe.event('${type}')`, payload: 'WaldeStripeEvent' },
  ]),
]);

function eventReferenceOf(eventName: string): EventReference {
  const ofPlatform = PLATFORM_EVENT_REFERENCES.get(eventName);
  if (ofPlatform !== undefined) {
    const { definition, owner, payload } = ofPlatform;
    return {
      definition,
      payload,
      schema: `${definition}.payload`,
      imports: [
        `import { ${['WaldeTask', 'WaldeTrigger', owner].sort().join(', ')} } from '@walde.ai/sdk';`,
        `import type { EventTriggerSource, ${payload} } from '@walde.ai/sdk';`,
      ],
    };
  }
  const constant = eventConstantNameOf(eventName);
  const stem = eventDefinitionFileStemOf(eventName);
  return {
    definition: constant,
    schema: `${constant}PayloadSchema`,
    payload: `${constant}Payload`,
    imports: [
      "import { WaldeTask, WaldeTrigger } from '@walde.ai/sdk';",
      "import type { EventTriggerSource } from '@walde.ai/sdk';",
      `import { ${constant}, ${constant}PayloadSchema } from '../contracts/${stem}';`,
      `import type { ${constant}Payload } from '../contracts/${stem}';`,
    ],
  };
}

/**
 * The task file of a plain task under an event trigger: a `WaldeTask`
 * subclass whose input is the event's payload, read from the definition that
 * the scaffold wrote beside it, or from the SDK for an event of the platform.
 */
function buildEventTaskContent(className: string, kebab: string, trigger: ScaffoldTaskEventTrigger): string {
  if (trigger.eventName === WHATSAPP_MESSAGE_EVENT_NAME) {
    return buildWhatsAppTaskContent(className, trigger);
  }
  if (trigger.eventName === STRIPE_CHECKOUT_COMPLETED) {
    return buildPaidCheckoutTaskContent(className, trigger);
  }
  const { definition, schema, payload, imports } = eventReferenceOf(trigger.eventName);
  return [
    ...imports,
    '',
    `// A task that runs when ${trigger.eventName} is published on the site, never over HTTP.`,
    `// Under \`walde dev\` it runs only through: walde event emit ${trigger.eventName} --data '{...}'`,
    `export class ${className} extends WaldeTask<${payload}, void, EventTriggerSource<${payload}>> {`,
    `  readonly inputSchema = ${schema};`,
    `  readonly triggers = [`,
    `    WaldeTrigger.event('${trigger.id}', ${definition}),`,
    `  ];`,
    '',
    `  async handler(input: ${payload}): Promise<void> {`,
    `    // Delivery is at least once: a handler keeps itself idempotent with this.context.event.id.`,
    '    void input;',
    `    throw new Error('Not implemented');`,
    '  }',
    '}',
    '',
  ].join('\n');
}

/** The task file of a task that answers customers on WhatsApp. It works as it is, with an answer that the developer replaces. */
function buildWhatsAppTaskContent(className: string, trigger: ScaffoldTaskEventTrigger): string {
  const { definition, schema, payload, imports } = eventReferenceOf(trigger.eventName);
  return [
    ...imports,
    '',
    '// Runs for every message that a customer sends to a WhatsApp number of the stage, never over HTTP.',
    '// Under `walde dev`: walde whatsapp receive "Hello" --from +393335550123',
    `export class ${className} extends WaldeTask<${payload}, void, EventTriggerSource<${payload}>> {`,
    `  readonly inputSchema = ${schema};`,
    '  readonly triggers = [',
    `    WaldeTrigger.event('${trigger.id}', ${definition}),`,
    '  ];',
    '  readonly permissions = [WaldeWhatsApp.grant().send()] as const;',
    '',
    `  async handler(message: ${payload}): Promise<void> {`,
    '    // The number that the customer wrote to. A customer id belongs to it alone.',
    '    const whatsapp = this.cloud().whatsapp({ number: message.number.identifier });',
    '    await whatsapp.message(message.messageId).markRead({ typing: true }).resolve();',
    '',
    '    // TODO: write the answer. WhatsApp takes it within 24 hours of the last message of the customer.',
    '    const answer = `You wrote: ${message.text}`;',
    '    const sent = await whatsapp.to(message.customer.id).text(answer).resolve();',
    '    if (sent.isErr()) {',
    '      throw sent.unwrapErr();',
    '    }',
    '  }',
    '}',
    '',
  ].join('\n');
}

/** The task file of a task that a payment on Stripe's page starts. It works as it is, and logs the order that the developer saves in its place. */
function buildPaidCheckoutTaskContent(className: string, trigger: ScaffoldTaskEventTrigger): string {
  const { definition, payload, imports } = eventReferenceOf(trigger.eventName);
  return [
    "import Stripe from 'stripe';",
    ...imports,
    '',
    `const Paid = ${definition};`,
    '',
    "// Runs when a customer completes Stripe's checkout, never over HTTP.",
    '// Under `walde dev`: put STRIPE_SECRET_KEY, the key of an account in test mode, into dev/cloud/.env.local and pay with a test card.',
    `export class ${className} extends WaldeTask<${payload}, void, EventTriggerSource<${payload}>> {`,
    '  readonly inputSchema = Paid.payload;',
    '  readonly triggers = [',
    `    WaldeTrigger.event('${trigger.id}', Paid),`,
    '  ];',
    '  readonly permissions = [WaldeStripe.grant().read()] as const;',
    '',
    `  async handler(event: ${payload}): Promise<void> {`,
    '    // The event only names the session, and events come in any order: the session itself says how it stands.',
    '    const session = await this.cloud().stripe(Stripe).checkout.sessions.retrieve(event.objectId, { expand: [\'line_items\'] });',
    "    if (session.payment_status === 'unpaid') {",
    "      // Such as a bank transfer. Stripe tells of its payment with 'checkout.session.async_payment_succeeded'.",
    '      return;',
    '    }',
    '',
    '    // TODO: save the order under session.id, so that an event that arrives twice makes one order.',
    "    this.context.logger.info('order.paid', { session: session.id, amount: session.amount_total, currency: session.currency });",
    '  }',
    '}',
    '',
  ].join('\n');
}

/** The task file: an API task, a `WaldeApi` subclass that declares its input schema. */
function buildApiTaskContent(className: string, kebab: string): string {
  return [
    "import { WaldeApi } from '@walde.ai/sdk';",
    `import { ${className}InputSchema } from '../contracts/${kebab}';`,
    `import type { ${className}Input, ${className}Output } from '../contracts/${kebab}';`,
    '',
    '// Requires a signed-in user of the default pool once the project declares a user pool; declare `readonly auth = WaldeAuth.public();` to open it.',
    `export class ${className} extends WaldeApi<${className}Input, ${className}Output> {`,
    `  readonly inputSchema = ${className}InputSchema;`,
    '',
    `  async handler(_input: ${className}Input): Promise<${className}Output> {`,
    `    throw new Error('Not implemented');`,
    '  }',
    '}',
    '',
  ].join('\n');
}

/**
 * Parses the existing registry file content and extracts all registered camelCase keys
 * from inside the `WaldeApiRegistry` interface block (ignoring any auto-managed
 * user pools augmentation appended below it).
 */
function parseRegisteredKeys(content: string): Set<string> {
  const keys = new Set<string>();
  const interfaceMatch = content.match(/interface WaldeApiRegistry \{([\s\S]*?)\}/);
  const body = interfaceMatch ? interfaceMatch[1] : content;
  const lineRegex = /^\s+(\w+):\s*\{/gm;
  let match;
  while ((match = lineRegex.exec(body)) !== null) {
    keys.add(match[1]);
  }
  return keys;
}

function waldeTimestamp(): string {
  return new Date().toISOString();
}

/**
 * Rewrites the typeRoots registry file to include a new entry for the given task.
 *
 * The file lives at `dev/ui/types/walde-cloud-api/index.d.ts`. It is a TypeScript
 * module (imports `@walde.ai/sdk`) so that `declare module '@walde.ai/sdk'` is
 * treated as an augmentation. The `typeRoots` + `types` settings in the UI tsconfig
 * cause TypeScript to auto-include this file globally — no manual import needed.
 *
 * The rewrite is line based: the import joins the import block before the
 * `declare module` line, and the entry joins the `WaldeApiRegistry` interface
 * before its closing brace, one entry per line. A file the earlier writer left
 * with its first entry on the interface's own line is normalized on the way.
 * A file that holds no interface block is left as it is rather than corrupted.
 */
function addEntryToRegistry(existing: string, names: ScaffoldTaskNames): string {
  const { className, kebab, camel } = names;
  const importLine = `import type { ${className}Input, ${className}Output } from '${UI_REGISTRY_CLOUD_IMPORT_PREFIX}/contracts/${kebab}';`;
  const entryLine = `    ${camel}: { input: ${className}Input; output: ${className}Output };`;
  const header = `// Auto-managed by Walde. Do not edit this file manually. Last updated: ${waldeTimestamp()}`;

  const rewritten: string[] = [];
  let importWritten = false;
  let entryWritten = false;

  const writeEntryBeforeInterfaceClose = (): boolean => {
    const insideInterface = rewritten.some((line) => line.includes('interface WaldeApiRegistry {'));
    if (insideInterface && !entryWritten) {
      rewritten.push(entryLine);
      entryWritten = true;
    }
    return insideInterface;
  };

  for (const line of existing.split('\n')) {
    if (/^\/\/ Auto-managed by Walde\./.test(line)) {
      rewritten.push(header);
      continue;
    }

    if (!importWritten && line.startsWith("declare module '@walde.ai/sdk'")) {
      // Strip blank lines between the existing imports and the declaration,
      // append the new import onto the import block, then restore the single
      // blank line separating imports from the declaration.
      while (rewritten.length > 0 && rewritten[rewritten.length - 1].trim() === '') {
        rewritten.pop();
      }
      if (!existing.includes(importLine)) {
        rewritten.push(importLine);
      }
      rewritten.push('', line);
      importWritten = true;
      continue;
    }

    const interfaceLine = line.match(/^(\s*interface WaldeApiRegistry \{)(.*)$/);
    if (interfaceLine !== null) {
      rewritten.push(`${interfaceLine[1]}`);
      const rest = interfaceLine[2].trim();
      if (rest === '}') {
        // An empty interface written on one line.
        rewritten.push(entryLine, '  }');
        entryWritten = true;
      } else if (rest.length > 0) {
        // A first entry the earlier writer left on the interface's own line.
        rewritten.push(`    ${rest}`);
      }
      continue;
    }

    // A closing brace on its own line: inside the interface, the new entry
    // precedes it; anywhere else it is just the line.
    if (/^\s*\}\s*$/.test(line)) {
      writeEntryBeforeInterfaceClose();
    }
    rewritten.push(line);
  }

  return entryWritten ? rewritten.join('\n') : existing;
}

/**
 * Appends a barrel export to the task directory's `index.ts` and refreshes the timestamp.
 */
function addBarrelExport(existing: string, names: ScaffoldTaskNames): string {
  const updated = existing.replace(
    /^\/\/ Auto-managed by Walde\..*$/m,
    `// Auto-managed by Walde. Do not edit this file manually. Last updated: ${waldeTimestamp()}`
  );
  const exportLine = `export { ${names.className} } from './${names.kebab}';`;
  return updated.trimEnd() + '\n' + exportLine + '\n';
}

/**
 * Scaffolds a new task in the user's Walde project.
 *
 * Creates:
 * 1. `dev/cloud/src/contracts/<kebab>.ts` — schema-first input/output zod
 *    schemas with the types inferred from them (`TODO` placeholders)
 * 2. `dev/cloud/src/<directory>/<kebab>.ts` — the task file: for an API task,
 *    a `WaldeApi` subclass stub declaring its input schema
 * 3. `dev/cloud/src/<directory>/index.ts` — the barrel export (Walde-managed)
 * 4. `dev/ui/types/walde-cloud-api/index.d.ts` — the typeRoots augmentation of an API task (Walde-managed)
 *
 * The directory is the canonical tasks directory unless the caller names the
 * legacy one. Also ensures the `zod` dependency exists in `dev/cloud/package.json`.
 */
export class ScaffoldTask {
  private readonly ensureApiRegistry: EnsureApiRegistry;

  constructor(private readonly scaffoldingRepo: IScaffoldingRepo) {
    this.ensureApiRegistry = new EnsureApiRegistry(scaffoldingRepo);
  }

  async execute(params: ScaffoldTaskParams): Promise<Result<ScaffoldTaskResult, string>> {
    try {
      if (!SCAFFOLDABLE_TASK_KINDS.includes(params.kind)) {
        return err(
          `walde task create requires --kind to be one of: ${SCAFFOLDABLE_TASK_KINDS.join(', ')}; received "${String(params.kind)}".`,
        );
      }
      const derived = deriveNames(params.name);
      if (derived.isErr()) {
        return err(derived.unwrapErr());
      }
      const names = derived.unwrap();
      // Every scaffoldable kind is an API task, reached at a route named after its file.
      const reservedReason = reservedHttpApiRouteReason(names.kebab);
      if (reservedReason !== null) {
        return err(`walde task create cannot create the API task "${params.name}": ${reservedReason}`);
      }
      const directory = params.directory ?? 'tasks';
      if (directory !== 'tasks' && directory !== 'apis') {
        return err(`Unknown task directory "${String(directory)}"; a task file lives under tasks or apis.`);
      }
      const plainTask = params.kind === 'task';
      if (plainTask && params.trigger === undefined) {
        return err('walde task create --kind task requires a trigger: pass the schedule it runs under, or the event it subscribes to.');
      }
      if (!plainTask && params.trigger !== undefined) {
        return err('walde task create --kind api takes no trigger; an API is reached over HTTP.');
      }
      if (params.trigger?.kind === 'event') {
        const eventName = params.trigger.eventName;
        if (typeof eventName !== 'string' || !isSubscribableEventName(eventName)) {
          const reserved = typeof eventName === 'string' ? reservedOpPrefixOf(eventName) : undefined;
          return err(reserved !== undefined
            ? `walde task create --event "${eventName}" names an event of the "${reserved}" namespace, which belongs to the platform.`
            : `walde task create --event must be an event name matching ${EVENT_NAME_PATTERN.source} and at most ${EVENT_NAME_MAX_LENGTH} characters; received "${String(eventName)}".`);
        }
        const definitionPath = path.join(params.targetPath, CONTRACTS_RELATIVE_PATH, `${eventDefinitionFileStemOf(eventName)}.ts`);
        if (!isPlatformEventName(eventName) && await this.scaffoldingRepo.fileExists(definitionPath)) {
          return err(`An event definition already exists at ${path.relative(params.targetPath, definitionPath)}; import its constant and pass --trigger-id to add a trigger, or choose another --event.`);
        }
      }

      if (params.trigger !== undefined && !TRIGGER_ID_PATTERN.test(params.trigger.id)) {
        return err(
          `walde task create requires --trigger-id to be 1 to 30 lowercase letters, digits or dashes that never start or end with a dash; received "${params.trigger.id}".`,
        );
      }
      const registryPath = path.join(params.targetPath, REGISTRY_RELATIVE_PATH);
      let registryContent = '';
      if (!plainTask) {
        const registryResult = await this.ensureApiRegistry.execute({ targetPath: params.targetPath, directory });
        if (registryResult.isErr()) {
          return err(registryResult.unwrapErr());
        }

        const zodResult = await ensureZodDependency(this.scaffoldingRepo, params.targetPath);
        if (zodResult.isErr()) {
          return err(zodResult.unwrapErr());
        }

        registryContent = await this.scaffoldingRepo.readFile(registryPath);
        const existingKeys = parseRegisteredKeys(registryContent);

        if (existingKeys.has(names.camel)) {
          return err(
            `An API named '${names.camel}' already exists in WaldeApiRegistry. ` +
              `Choose a different --name or edit the existing handler.`
          );
        }
      }

      const existingFile = await this.findExistingTaskFile(params.targetPath, names.kebab);
      if (existingFile !== null) {
        return err(
          `A task file already exists at ${existingFile}; choose another --name or edit the existing task.`,
        );
      }

      const taskDirectory = relativeDirectoryOf(directory);
      const taskPath = path.join(params.targetPath, taskDirectory, `${names.kebab}.ts`);
      await this.scaffoldingRepo.createDirectory(path.dirname(taskPath));

      if (params.trigger === undefined) {
        const contractsPath = path.join(params.targetPath, CONTRACTS_RELATIVE_PATH, `${names.kebab}.ts`);
        await this.scaffoldingRepo.createDirectory(path.dirname(contractsPath));
        await this.scaffoldingRepo.writeFile(contractsPath, buildContractsContent(names.className, names.kebab));
        await this.scaffoldingRepo.writeFile(taskPath, buildApiTaskContent(names.className, names.kebab));
        await this.scaffoldingRepo.writeFile(registryPath, addEntryToRegistry(repairUiRegistryCloudImports(registryContent), names));
        const barrelPath = path.join(params.targetPath, taskDirectory, 'index.ts');
        const barrelContent = await this.scaffoldingRepo.readFile(barrelPath);
        await this.scaffoldingRepo.writeFile(barrelPath, addBarrelExport(barrelContent, names));
        return ok({ ...names, directory });
      }

      // A plain task: no registry entry; its trigger is what starts it.
      const trigger = params.trigger;
      let resultTrigger: ScaffoldTaskResultTrigger;
      if (trigger.kind === 'schedule') {
        await this.scaffoldingRepo.writeFile(taskPath, buildScheduledTaskContent(names.className, names.kebab, trigger));
        resultTrigger = { kind: 'schedule', id: trigger.id, description: trigger.schedule.describe() };
      } else if (isPlatformEventName(trigger.eventName)) {
        await this.scaffoldingRepo.writeFile(taskPath, buildEventTaskContent(names.className, names.kebab, trigger));
        resultTrigger = { kind: 'event', id: trigger.id, description: trigger.eventName, eventName: trigger.eventName };
      } else {
        const definitionRelativePath = `${CONTRACTS_RELATIVE_PATH}/${eventDefinitionFileStemOf(trigger.eventName)}.ts`;
        const definitionPath = path.join(params.targetPath, definitionRelativePath);
        await this.scaffoldingRepo.createDirectory(path.dirname(definitionPath));
        await this.scaffoldingRepo.writeFile(definitionPath, buildEventDefinitionContent(trigger.eventName));
        await this.scaffoldingRepo.writeFile(taskPath, buildEventTaskContent(names.className, names.kebab, trigger));
        resultTrigger = { kind: 'event', id: trigger.id, description: trigger.eventName, eventName: trigger.eventName, eventDefinitionFile: definitionRelativePath };
      }
      const barrelPath = path.join(params.targetPath, taskDirectory, 'index.ts');
      // A workspace whose first task is a plain one holds no barrel yet.
      if (!(await this.scaffoldingRepo.fileExists(barrelPath))) {
        await this.scaffoldingRepo.writeFile(barrelPath, buildBarrelContent());
      }
      const barrelContent = await this.scaffoldingRepo.readFile(barrelPath);
      await this.scaffoldingRepo.writeFile(barrelPath, addBarrelExport(barrelContent, names));
      return ok({ ...names, directory, trigger: resultTrigger });
    } catch (error) {
      return err(error instanceof Error ? error.message : 'Failed to scaffold the task');
    }
  }

  /**
   * The file a task of this name already occupies, in either directory. A
   * name is the name of one file: two files naming one task could not both
   * be deployed.
   */
  private async findExistingTaskFile(targetPath: string, kebab: string): Promise<string | null> {
    for (const directory of ['tasks', 'apis'] as const) {
      const relativePath = `${relativeDirectoryOf(directory)}/${kebab}.ts`;
      if (await this.scaffoldingRepo.fileExists(path.join(targetPath, relativePath))) {
        return relativePath;
      }
    }
    return null;
  }
}
