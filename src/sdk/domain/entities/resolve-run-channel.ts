import type { WaldeRecipient } from './auth/walde-user';
import type { CaseUser } from './case/walde-case';
import { CHANNEL_CONNECTOR_TOOL, ChannelConnectorUse, type ConversationChannel, type WaldeChannelConnector } from './channel-connectors';
import { cloudFileError } from './cloud-class-file';
import { connectorToolLabelOf } from './connector-naming';
import type { WaldeConnectorClass } from './connector';
import type { ConnectorUse } from './connector-use';
import type { JsonSchemaDocument } from './json-schema/export-json-schema';
import { type JsonSchemaObjectShape, type JsonSchemaPart, type JsonSchemaShape, branchesOf, objectShapeOfDocument, shapeOf } from './json-schema/json-schema-part';
import type { ConnectorUser } from './resolve-run-connectors';
import { parseWaldeDuration } from './walde-duration';

/** How long the container of an agent that waits for a person stays up when its connector does not say. */
const DEFAULT_WARM_SECONDS = 1_800;
const MAX_WARM_SECONDS = 7_200;
const MAX_EMAIL_LENGTH = 254;
const EMAIL = /^[^\s@]+@[^\s@]+$/;

/** How the agent of a step talks with a person, as the manifest carries it. */
export interface AgentConversation {
  readonly channel: ConversationChannel;
  readonly recipient: WaldeRecipient;
  /** How long the container stays up while the agent waits for the person. */
  readonly warmSeconds: number;
}

export interface RunChannelInput {
  readonly filePath: string;
  readonly agent: ConnectorUser;
  /** The step the run works for; absent for an agent by itself, whose chats need no such entry. */
  readonly step?: ConnectorUser & {
    /** The input side of the step's schema. */
    readonly inputJsonSchema: JsonSchemaDocument;
  };
}

export interface RunChannel<TStep> {
  /** Null for a run that talks with nobody. */
  readonly conversation: AgentConversation | null;
  /** The agent without the entries of channels, as `resolveRunConnectors` takes it. */
  readonly agent: ConnectorUser;
  readonly step: TStep;
}

interface Entry {
  readonly label: string;
  readonly channel: ConversationChannel;
  readonly to: unknown;
  readonly options: unknown;
}

/**
 * Takes the entry of a channel out of what an agent and a step may call, and
 * answers the conversation it stands for. The other entries are for
 * `resolveRunConnectors`: Walde sends the messages of a channel itself, so
 * such an entry is no permission of a run and counts toward no limit.
 */
export function resolveRunChannel({ filePath, agent }: Omit<RunChannelInput, 'step'>): RunChannel<undefined>;
export function resolveRunChannel(input: RunChannelInput & Required<Pick<RunChannelInput, 'step'>>): RunChannel<ConnectorUser>;
export function resolveRunChannel({ filePath, agent, step }: RunChannelInput): RunChannel<ConnectorUser | undefined> {
  const refuse = (message: string): Error => cloudFileError(filePath, message);
  const ofAgent = entriesOf(agent, { user: `agent "${agent.name}"`, refuse });
  const ofStep = step === undefined ? [] : entriesOf(step, { user: `step "${step.name}"`, refuse });
  const owner = step === undefined ? `agent "${agent.name}"` : `step "${step.name}"`;
  const both = ofStep.find(({ channel }) => ofAgent.some((entry) => entry.channel === channel));
  if (step !== undefined && both !== undefined) {
    throw refuse(`The tool ${both.label} is allowed by the agent "${agent.name}" and by the step "${step.name}", which runs it. Keep one of the two.`);
  }
  const entries = [...ofAgent, ...ofStep];
  if (entries.length > 1) {
    const labels = [...new Set(entries.map(({ label }) => label))];
    throw refuse(`${owner} can write to one person on one channel. Keep one ${labels.length === 1 ? labels[0] : `of ${labels.join(' and ')}`}.`);
  }
  const [entry] = entries;
  const rest = { agent: withoutChannels(agent), step: step === undefined ? undefined : withoutChannels(step) };
  if (entry === undefined) {
    return { conversation: null, ...rest };
  }
  const conversation = {
    channel: entry.channel,
    recipient: recipientOf(entry, { owner, inputJsonSchema: step?.inputJsonSchema ?? null, refuse }),
    warmSeconds: warmSecondsOf(entry, refuse),
  };
  // In a chat the agent answers the person who opened it.
  return { conversation: step === undefined ? null : Object.freeze(conversation), ...rest };
}

function withoutChannels({ name, connectors }: ConnectorUser): ConnectorUser {
  return { name, connectors: connectors.filter((use) => !(use instanceof ChannelConnectorUse)) };
}

function entriesOf({ connectors }: ConnectorUser, { user, refuse }: { readonly user: string; readonly refuse: (message: string) => Error }): readonly Entry[] {
  return connectors.filter((use: ConnectorUse): use is ChannelConnectorUse => use instanceof ChannelConnectorUse).flatMap((use) => {
    const { channel } = new (use.connectorClass as WaldeConnectorClass<WaldeChannelConnector>)();
    if (use.allowed.length === 0) {
      throw refuse(`The ${user} uses the connector "${channel}" and allows none of its tools. Add .allow('${CHANNEL_CONNECTOR_TOOL}', { to }).`);
    }
    return use.allowed.map(({ tool, to }) => {
      if (tool !== CHANNEL_CONNECTOR_TOOL) {
        throw refuse(`The ${user} allows "${String(tool)}", which is not a tool of the connector "${channel}".`);
      }
      return { label: connectorToolLabelOf(channel, tool), channel, to, options: use.options };
    });
  });
}

function warmSecondsOf({ channel, options }: Entry, refuse: (message: string) => Error): number {
  const warmFor = (options as { readonly warmFor?: unknown } | undefined)?.warmFor;
  if (channel !== 'whatsapp' || warmFor === undefined) {
    return DEFAULT_WARM_SECONDS;
  }
  const seconds = parseWaldeDuration(warmFor);
  if (seconds === null || seconds > MAX_WARM_SECONDS) {
    throw refuse(`"warmFor" of WaldeWhatsApp.use() is ${JSON.stringify(warmFor)}. Set it from 0s to 2h, for example "5m".`);
  }
  return seconds;
}

function recipientOf({ channel, label, to }: Entry, { owner, inputJsonSchema, refuse }: {
  readonly owner: string;
  readonly inputJsonSchema: JsonSchemaDocument | null;
  readonly refuse: (message: string) => Error;
}): WaldeRecipient {
  const { kind, email, field } = (typeof to === 'object' && to !== null ? to : {}) as { readonly kind?: unknown; readonly email?: unknown; readonly field?: unknown };
  if (kind === 'email') {
    if (typeof email !== 'string' || email.length > MAX_EMAIL_LENGTH || !EMAIL.test(email)) {
      throw refuse(`${JSON.stringify(email)} is not an email address.`);
    }
    return Object.freeze({ kind, email });
  }
  if (kind !== 'input' || typeof field !== 'string') {
    throw refuse(`${label} of ${owner} needs "to", the person the agent may write to.`);
  }
  if (inputJsonSchema !== null) {
    checkField({ field, channel, owner, inputJsonSchema, refuse });
  }
  return Object.freeze({ kind, field });
}

function checkField({ field, channel, owner, inputJsonSchema, refuse }: {
  readonly field: string;
  readonly channel: ConversationChannel;
  readonly owner: string;
  readonly inputJsonSchema: JsonSchemaDocument;
  readonly refuse: (message: string) => Error;
}): void {
  const input = objectShapeOfDocument(inputJsonSchema);
  const fields = input?.fields ?? new Map<string, JsonSchemaPart>();
  // A user of a user pool has an account on a phone, and no hub.
  const canBePoolUser = channel !== 'hub';
  const canName = (name: string): boolean => input?.required.has(name) === true && branchesOf(fields.get(name)!).every((branch) => {
    const shape = shapeOf(branch);
    return namesUser(shape) || (canBePoolUser && namesPoolUser(shape));
  });
  if (!fields.has(field)) {
    const candidates = [...fields.keys()].filter(canName);
    const hint = candidates.length === 0 ? 'None of its fields can name a user.' : `The fields that can name a user are: ${candidates.join(', ')}.`;
    throw refuse(`WaldeUser.fromInput(${JSON.stringify(field)}) names no field of the input of ${owner}. ${hint}`);
  }
  if (!canName(field)) {
    throw refuse(`the input field "${field}" of ${owner} must be a required text, or a required object { scope: 'walde', userId }${canBePoolUser ? " or { scope: 'pool', pool, userId }" : ''}.`);
  }
}

/** Whether every value of a shape can be an address, or a Walde user in the form that a case names one. */
function namesUser(shape: JsonSchemaShape): boolean {
  return shape.kind === 'object' ? canHaveScope(shape, 'walde') && hasText(shape, 'userId') : isText(shape);
}

/** Whether every value of a shape can be a user of a user pool, in the form that a case names one. */
function namesPoolUser(shape: JsonSchemaShape): boolean {
  return shape.kind === 'object' && canHaveScope(shape, 'pool') && hasText(shape, 'pool') && hasText(shape, 'userId');
}

function canHaveScope({ fields, required }: JsonSchemaObjectShape, wanted: CaseUser['scope']): boolean {
  const scope = fields.get('scope');
  return scope !== undefined && required.has('scope') && branchesOf(scope).some((branch) => canBe(shapeOf(branch), wanted));
}

function hasText({ fields, required }: JsonSchemaObjectShape, name: string): boolean {
  const part = fields.get(name);
  return part !== undefined && required.has(name) && branchesOf(part).every((branch) => isText(shapeOf(branch)));
}

function isText(shape: JsonSchemaShape): boolean {
  return shape.kind === 'string' || (shape.kind === 'values' && shape.values.every((value) => typeof value === 'string'));
}

function canBe(shape: JsonSchemaShape, text: string): boolean {
  return shape.kind === 'string' || (shape.kind === 'values' && shape.values.includes(text));
}
