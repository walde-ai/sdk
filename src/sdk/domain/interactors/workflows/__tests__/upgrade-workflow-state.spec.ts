import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { WaldeWorkflowVersion } from '@/sdk/domain/entities/workflow/walde-workflow-version';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { UpgradeWorkflowState } from '../upgrade-workflow-state';

const StateV3 = z.object({ message: z.string(), unavailable: z.array(z.string()), pickupAt: z.string().default('17:00'), note: z.unknown().optional() });
const StateV2 = z.object({ message: z.string(), unavailable: z.array(z.string()) });
const StateV1 = z.object({ message: z.string() });

class FlowV3 extends WaldeWorkflowVersion {
  static readonly version = '3';
  static readonly stateSchema = StateV3;
}

type Upgrade = (state: { message: string; unavailable: string[] }) => unknown;

/** The chain of three with the `upgrade` of the middle class given. */
function upgradeWith(upgrade: Upgrade): UpgradeWorkflowState {
  class FlowV2 extends WaldeWorkflowVersion {
    static readonly version = '2';
    static readonly stateSchema = StateV2;
    static readonly upgrade = upgrade;
  }
  class FlowV1 extends WaldeWorkflowVersion {
    static readonly version = '1';
    static readonly stateSchema = StateV1;
    static upgrade(state: z.infer<typeof StateV1>): z.infer<typeof StateV2> {
      return { ...state, unavailable: [`from ${state.message}`] };
    }
  }
  return new UpgradeWorkflowState([FlowV3, FlowV2, FlowV1]);
}

const chain = upgradeWith((state) => ({ ...state, message: state.message.toUpperCase() }));
const FROM_TWO = { fromClass: '2', toClass: '3', state: { message: 'hi', unavailable: [] } } as const;

describe('UpgradeWorkflowState', () => {
  it('runs every upgrade on the way, and the schema above parses what each returned', () => {
    expect(chain.execute({ fromClass: '1', toClass: '3', state: { message: 'hi' } }))
      .toEqual({ status: 'upgraded', state: { message: 'HI', unavailable: ['from hi'], pickupAt: '17:00' } });
    expect(chain.execute({ fromClass: '1', toClass: '2', state: { message: 'hi' } })).toEqual({ status: 'upgraded', state: { message: 'hi', unavailable: ['from hi'] } });
    expect(chain.execute(FROM_TWO)).toEqual({ status: 'upgraded', state: { message: 'HI', unavailable: [], pickupAt: '17:00' } });
  });

  it('takes a state without a class for one of the oldest class', () => {
    expect(chain.execute({ fromClass: null, toClass: '2', state: { message: 'hi' } })).toEqual({ status: 'upgraded', state: { message: 'hi', unavailable: ['from hi'] } });
  });

  it('answers the state as JSON holds it', () => {
    const upgraded = upgradeWith((state) => ({ ...state, note: { at: new Date(0), left: undefined } })).execute(FROM_TWO);

    expect(upgraded).toStrictEqual({ status: 'upgraded', state: { ...FROM_TWO.state, pickupAt: '17:00', note: { at: '1970-01-01T00:00:00.000Z' } } });
  });

  it('answers what an upgrade threw, on one line of at most 500 characters', () => {
    const thrown = new Error(`No price\n  for ${'x'.repeat(600)}`);
    const failed = upgradeWith(() => { throw thrown; }).execute({ fromClass: '1', toClass: '3', state: { message: 'hi' } });

    expect(failed).toEqual({ status: 'failed', code: 'upgrade-failed', versionClass: '2', message: `No price for ${'x'.repeat(487)}`, issues: [], error: thrown });
  });

  it('cuts no character in half', () => {
    const failed = upgradeWith(() => { throw new Error(`${'x'.repeat(499)}\u{1F600}`); }).execute(FROM_TWO);

    expect(failed).toMatchObject({ message: 'x'.repeat(499) });
  });

  it.each<[string, Upgrade]>([
    ['a promise', async (state) => state],
    ['a promise that rejects later', async () => { throw new Error('Too late'); }],
    ['another thing with a then', () => ({ then: () => undefined })],
  ])('refuses %s', (_label, upgrade) => {
    expect(upgradeWith(upgrade).execute(FROM_TWO))
      .toEqual({ status: 'failed', code: 'upgrade-failed', versionClass: '2', message: 'upgrade must return the state, not a promise', issues: [], error: null });
  });

  it('answers where the returned state breaks the schema above, and no value of it', () => {
    const failed = upgradeWith(() => ({ message: 41, unavailable: ['a', 7] })).execute(FROM_TWO);

    expect(failed).toEqual({
      status: 'failed',
      code: 'state-invalid',
      versionClass: '2',
      message: 'the state it returned does not fit the version "3": message: Invalid input: expected string, received number; unavailable.1: Invalid input: expected string, received number',
      issues: [
        { path: ['message'], rule: 'Invalid input: expected string, received number' },
        { path: ['unavailable', 1], rule: 'Invalid input: expected string, received number' },
      ],
      error: null,
    });
  });

  it('names at most ten places', () => {
    const failed = upgradeWith((state) => ({ ...state, unavailable: Array.from({ length: 12 }, (_unused, index) => index) })).execute(FROM_TWO);

    expect(failed).toMatchObject({ code: 'state-invalid', issues: { length: 10 } });
  });

  it.each<[string, Upgrade, Readonly<Record<string, unknown>>]>([
    ['nothing', () => undefined, { code: 'state-invalid', issues: [{ path: [], rule: 'Invalid input: expected object, received undefined' }] }],
    ['a number JSON has no text for', (state) => ({ ...state, note: Number.NaN }), { code: 'state-invalid', issues: [{ path: ['note'], rule: 'must be a finite number' }] }],
    ['a BigInt', (state) => ({ ...state, note: 1n }), { code: 'upgrade-failed', issues: [] }],
  ])('refuses %s', (_label, upgrade, failure) => {
    expect(upgradeWith(upgrade).execute(FROM_TWO)).toMatchObject({ status: 'failed', versionClass: '2', ...failure });
  });

  it('refuses a schema with an asynchronous refinement', () => {
    const stateSchema = StateV2.refine(async () => true);
    const newest = Object.assign(class extends WaldeWorkflowVersion {}, { version: '2', stateSchema });
    const oldest = Object.assign(class extends WaldeWorkflowVersion {}, { version: '1', stateSchema: StateV1, upgrade: () => FROM_TWO.state });

    expect(new UpgradeWorkflowState([newest, oldest]).execute({ fromClass: '1', toClass: '2', state: { message: 'hi' } }))
      .toMatchObject({ status: 'failed', code: 'upgrade-failed', message: 'the stateSchema has an asynchronous refinement, which no state can be checked with' });
  });

  it.each([
    ['a state that is not of its class', { fromClass: '2', toClass: '3', state: { message: 'hi' } }, '2', 'the state of the run does not fit this version: unavailable: Invalid input: expected array, received undefined'],
    ['a class to come from that it does not know', { fromClass: '0', toClass: '3', state: {} }, '0', 'the function knows no version "0"'],
    ['a class to reach that it does not know', { fromClass: null, toClass: '4', state: {} }, '4', 'the function knows no version "4"'],
    ['a class that is older', { fromClass: '2', toClass: '1', state: {} }, '2', 'the version "1" is not newer'],
    ['the class of the state', { fromClass: '2', toClass: '2', state: {} }, '2', 'the version "2" is not newer'],
  ])('refuses %s', (_label, input, versionClass, message) => {
    expect(chain.execute(input)).toEqual({ status: 'failed', code: 'upgrade-failed', versionClass, message, issues: [], error: null });
  });

  it('checks the rules of the chain again', () => {
    expect(() => new UpgradeWorkflowState([])).toThrow(new WaldeConfigurationError('WaldeWorkflow.versions: declare at least one version class.'));
  });
});
