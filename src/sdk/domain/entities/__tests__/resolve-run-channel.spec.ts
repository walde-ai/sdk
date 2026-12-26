import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { WaldeUser, type WaldeRecipient } from '../auth/walde-user';
import { type ChannelMessageLimits, WaldeHub, WaldeTelegram, WaldeWhatsApp, type WaldeWhatsAppUseOptions } from '../channel-connectors';
import type { ConnectorUse } from '../connector-use';
import type { JsonSchemaDocument } from '../json-schema/export-json-schema';
import { resolveRunChannel } from '../resolve-run-channel';
import { Stripe } from './connector-fixtures';

const FILE = '/shop/dev/cloud/src/steps/confirm-address.ts';
const AT = 'dev/cloud/src/steps/confirm-address.ts: ';
const INPUT = z.object({
  message: z.string(),
  ownerEmail: z.email(),
  total: z.number(),
  nickname: z.string().optional(),
  sender: z.object({ scope: z.literal('walde'), userId: z.string() }),
  either: z.union([z.string(), z.object({ scope: z.enum(['walde', 'site']), userId: z.string() })]),
  customer: z.object({ scope: z.literal('site'), userId: z.string() }),
  maybe: z.string().nullable(),
});
const OWNER = WaldeUser.fromInput('ownerEmail');

function resolve(ofStep: readonly ConnectorUse[], ofAgent: readonly ConnectorUse[] = [], input: z.ZodType = INPUT) {
  return resolveRunChannel({
    filePath: FILE,
    agent: { name: 'support', connectors: ofAgent },
    step: { name: 'confirm-address', connectors: ofStep, inputJsonSchema: z.toJSONSchema(input, { io: 'input' }) as JsonSchemaDocument },
  });
}

const refusalOf = (...given: Parameters<typeof resolve>): string => {
  try {
    resolve(...given);
  } catch (error) {
    return (error as Error).message;
  }
  return 'accepted';
};

describe('resolveRunChannel', () => {
  it('takes the entry of a channel out of the step, and leaves the others', () => {
    const stripe = Stripe.use().allow('listPrices');
    const answer = resolve([stripe, WaldeWhatsApp.use({ warmFor: '5m' }).allow('message', { to: OWNER })], [stripe]);
    expect(answer).toEqual({
      conversation: { channel: 'whatsapp', recipient: { kind: 'input', field: 'ownerEmail' }, warmSeconds: 300 },
      agent: { name: 'support', connectors: [stripe] },
      step: { name: 'confirm-address', connectors: [stripe] },
    });
  });

  it('holds an entry of the agent for each of its steps, and for no chat', () => {
    const connectors = [WaldeTelegram.use().allow('message', { to: WaldeUser.email('Anna@example.com') })];
    expect(resolve([], connectors).conversation).toEqual({ channel: 'telegram', recipient: { kind: 'email', email: 'Anna@example.com' }, warmSeconds: 1_800 });
    expect(resolveRunChannel({ filePath: FILE, agent: { name: 'support', connectors } })).toEqual({ conversation: null, agent: { name: 'support', connectors: [] }, step: undefined });
  });

  it('answers none for a step that works alone', () => {
    expect(resolve([], [])).toMatchObject({ conversation: null });
  });

  it.each([['0s', 0], ['2h', 7_200], [undefined, 1_800]] as const)('keeps the container up for %s', (warmFor, warmSeconds) => {
    expect(resolve([WaldeWhatsApp.use(warmFor === undefined ? undefined : { warmFor }).allow('message', { to: OWNER })]).conversation).toMatchObject({ warmSeconds });
  });

  it.each(['3h', '121m', '5', 'long', 300])('refuses to keep it up for %s', (warmFor) => {
    expect(refusalOf([WaldeWhatsApp.use({ warmFor } as unknown as WaldeWhatsAppUseOptions).allow('message', { to: OWNER })]))
      .toBe(`${AT}"warmFor" of WaldeWhatsApp.use() is ${JSON.stringify(warmFor)}. Set it from 0s to 2h, for example "5m".`);
  });

  it('refuses two persons and two channels for one run', () => {
    const whatsApp = WaldeWhatsApp.use().allow('message', { to: OWNER });
    const hub = WaldeHub.use().allow('message', { to: OWNER });
    expect(refusalOf([whatsApp, hub])).toBe(`${AT}step "confirm-address" can write to one person on one channel. Keep one of whatsapp.message and hub.message.`);
    expect(refusalOf([hub], [whatsApp])).toBe(`${AT}step "confirm-address" can write to one person on one channel. Keep one of whatsapp.message and hub.message.`);
    expect(refusalOf([hub.allow('message', { to: WaldeUser.email('b@example.com') })])).toBe(`${AT}step "confirm-address" can write to one person on one channel. Keep one hub.message.`);
    expect(refusalOf([hub], [hub])).toBe(`${AT}The tool hub.message is allowed by the agent "support" and by the step "confirm-address", which runs it. Keep one of the two.`);
  });

  it('refuses a use that allows nothing, another tool, and no person', () => {
    expect(refusalOf([WaldeHub.use()])).toBe(`${AT}The step "confirm-address" uses the connector "hub" and allows none of its tools. Add .allow('message', { to }).`);
    expect(refusalOf([], [WaldeHub.use()])).toContain('The agent "support" uses the connector "hub" and allows none of its tools.');
    expect(refusalOf([WaldeHub.use().allow('delete' as 'message', { to: OWNER })])).toBe(`${AT}The step "confirm-address" allows "delete", which is not a tool of the connector "hub".`);
    for (const limits of [undefined, {}, { to: 'anna@example.com' }, { to: { kind: 'input' } }]) {
      expect(refusalOf([WaldeWhatsApp.use().allow('message', limits as unknown as ChannelMessageLimits)]))
        .toBe(`${AT}whatsapp.message of step "confirm-address" needs "to", the person the agent may write to.`);
    }
    expect(refusalOf([WaldeHub.use().allow('message', { to: WaldeUser.email('anna') })])).toBe(`${AT}"anna" is not an email address.`);
  });

  describe('the field that names the person', () => {
    const refusalOfField = (field: string, input?: z.ZodType): string => refusalOf([WaldeHub.use().allow('message', { to: WaldeUser.fromInput(field) as WaldeRecipient })], [], input);

    it.each(['message', 'ownerEmail', 'sender', 'either'])('can be %s', (field) => {
      expect(refusalOfField(field)).toBe('accepted');
    });

    it.each(['total', 'nickname', 'customer', 'maybe'])('cannot be %s', (field) => {
      expect(refusalOfField(field)).toBe(`${AT}the input field "${field}" of step "confirm-address" must be a required text, or a required object { scope: 'walde', userId }.`);
    });

    it('must be there, and the message names those that could be meant', () => {
      expect(refusalOfField('ownerMail')).toBe(`${AT}WaldeUser.fromInput("ownerMail") names no field of the input of step "confirm-address". The fields that can name a user are: message, ownerEmail, sender, either.`);
      expect(refusalOfField('toString', z.object({ total: z.number() }))).toBe(`${AT}WaldeUser.fromInput("toString") names no field of the input of step "confirm-address". None of its fields can name a user.`);
    });

    it('of an agent is checked for each step that runs it', () => {
      expect(refusalOf([], [WaldeHub.use().allow('message', { to: WaldeUser.fromInput('ownerMail') })])).toContain('names no field of the input of step "confirm-address"');
    });
  });
});
