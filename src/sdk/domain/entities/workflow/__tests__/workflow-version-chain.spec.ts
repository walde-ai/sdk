import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { WaldeConfigurationError } from '@/sdk/domain/errors';

import { WaldeWorkflow } from '../walde-workflow';
import { WaldeWorkflowVersion } from '../walde-workflow-version';
import { assertWaldeWorkflowVersionChain, isWaldeWorkflowVersionChain } from '../workflow-version-chain';

const StateSchema = z.object({ message: z.string() });

class Newest extends WaldeWorkflowVersion {
  static readonly version = '2026-12-21';
  static readonly stateSchema = StateSchema;
}

class Oldest extends WaldeWorkflowVersion {
  static readonly version = '2026-12-10';
  static readonly stateSchema = StateSchema;
  static readonly renamedSteps = { notifyOwner: 'escalateFailure' };
  static upgrade(state: z.infer<typeof StateSchema>): z.infer<typeof StateSchema> {
    return state;
  }
}

/** A version class with the static members given, and nothing else. */
const versionWith = (members: Readonly<Record<string, unknown>>): unknown =>
  Object.defineProperties(class extends WaldeWorkflowVersion {}, Object.fromEntries(
    Object.entries({ stateSchema: StateSchema, ...members }).map(([name, value]) => [name, { value, enumerable: true, configurable: true }]),
  ));

const upgrade = (state: unknown): unknown => state;

describe('WaldeWorkflow.versions', () => {
  it('answers the classes it was given, newest first, as a list that nobody can change', () => {
    const chain = WaldeWorkflow.versions(Newest, Oldest);

    expect([...chain]).toEqual([Newest, Oldest]);
    expect(Object.isFrozen(chain)).toBe(true);
  });

  it('is known for a list that it has built, and for no other', () => {
    expect(isWaldeWorkflowVersionChain(WaldeWorkflow.versions(Newest))).toBe(true);
    for (const value of [[Newest, Oldest], Object.freeze([Newest]), WaldeWorkflow.versions, undefined, null, 'versions']) {
      expect(isWaldeWorkflowVersionChain(value)).toBe(false);
    }
  });

  it('renames no step unless the class says so', () => {
    expect(Newest.renamedSteps).toEqual({});
  });
});

describe('assertWaldeWorkflowVersionChain', () => {
  const versions = 'WaldeWorkflow.versions:';

  it('accepts one class, and an older one that takes its state further', () => {
    for (const chain of [[Newest], [Newest, Oldest], [Newest, versionWith({ version: 'v'.repeat(64), upgrade })]]) {
      expect(() => assertWaldeWorkflowVersionChain(chain)).not.toThrow();
    }
  });

  it.each<[string, readonly unknown[], string]>([
    ['no class', [], `${versions} declare at least one version class.`],
    ['a class of another kind', [Newest, class Other {}], `${versions} the version at position 2 does not extend WaldeWorkflowVersion.`],
    ['the base class', [WaldeWorkflowVersion], `${versions} the version at position 1 does not extend WaldeWorkflowVersion.`],
    ['an instance', [new (class extends WaldeWorkflowVersion {})()], `${versions} the version at position 1 does not extend WaldeWorkflowVersion.`],
    ['a class without a name', [versionWith({})], `${versions} the version at position 1 must declare a static version of 1 to 64 characters.`],
    ['a name that is too long', [versionWith({ version: 'v'.repeat(65) })], `${versions} the version at position 1 must declare a static version of 1 to 64 characters.`],
    ['a name that is a number', [Newest, versionWith({ version: 2, upgrade })], `${versions} the version at position 2 must declare a static version of 1 to 64 characters.`],
    ['a name twice', [Newest, versionWith({ version: '2026-12-21', upgrade })], `${versions} "2026-12-21" is declared twice.`],
    ['a class without a schema', [versionWith({ version: 'v1', stateSchema: undefined })], `${versions} the version "v1" must declare a static stateSchema that is a z.object({...}).`],
    ['a schema that is none', [versionWith({ version: 'v1', stateSchema: { type: 'object' } })], `${versions} the version "v1" must declare a static stateSchema that is a z.object({...}).`],
    ['an older class first', [Oldest], `${versions} the current version (the first class) must not declare upgrade or renamedSteps, because nothing is newer.`],
    ['a current class that renames steps', [versionWith({ version: 'v1', renamedSteps: {} })], `${versions} the current version (the first class) must not declare upgrade or renamedSteps, because nothing is newer.`],
    ['an older class without upgrade', [Newest, versionWith({ version: 'v1' })],
      `${versions} the version at position 2 ("v1") must declare a static upgrade that turns its state into the state of the version directly above it.`],
    ['an upgrade that is no function', [Newest, versionWith({ version: 'v1', upgrade: 'later' })],
      `${versions} the version at position 2 ("v1") must declare a static upgrade that turns its state into the state of the version directly above it.`],
    ['renames that are a list', [Newest, versionWith({ version: 'v1', upgrade, renamedSteps: ['notifyOwner'] })], `${versions} renamedSteps of "v1" must map step keys to step keys.`],
    ['a rename to no key', [Newest, versionWith({ version: 'v1', upgrade, renamedSteps: { notifyOwner: '' } })], `${versions} renamedSteps of "v1" must map step keys to step keys.`],
    ['a rename of no key', [Newest, versionWith({ version: 'v1', upgrade, renamedSteps: { 'notify-owner': 'reply' } })], `${versions} renamedSteps of "v1" must map step keys to step keys.`],
    ['a rename to a step itself', [Newest, versionWith({ version: 'v1', upgrade, renamedSteps: { reply: { key: 'reply' } } })], `${versions} renamedSteps of "v1" must map step keys to step keys.`],
  ])('refuses %s', (_label, classes, message) => {
    expect(() => assertWaldeWorkflowVersionChain(classes)).toThrow(new WaldeConfigurationError(message));
    expect(() => (WaldeWorkflow.versions as (...given: readonly unknown[]) => unknown)(...classes)).toThrow(message);
  });

  it('asks each older class for an upgrade of its own, not for one it inherits', () => {
    const older = Object.defineProperty(class extends Oldest {}, 'version', { value: '2026-12-01' });

    expect(() => assertWaldeWorkflowVersionChain([Newest, Oldest, older])).toThrow('the version at position 3 ("2026-12-01") must declare a static upgrade');
  });
});
