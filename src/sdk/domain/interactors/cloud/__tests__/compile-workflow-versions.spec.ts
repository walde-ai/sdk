import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { WaldeSchedule } from '@/sdk/domain/entities/schedule';
import { WaldeTrigger } from '@/sdk/domain/entities/task-trigger';
import { hashStateSchema } from '@/sdk/domain/entities/workflow/hash-state-schema';
import { WaldeStep } from '@/sdk/domain/entities/workflow/walde-step';
import { WaldeTransition } from '@/sdk/domain/entities/workflow/walde-transition';
import { WaldeWorkflow } from '@/sdk/domain/entities/workflow/walde-workflow';
import { WaldeWorkflowVersion } from '@/sdk/domain/entities/workflow/walde-workflow-version';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { CompileWorkflow, type WorkflowCompilation } from '../compile-workflow';
import { type CompilingCli, readWorkflowModule } from '../read-workflow-module';

const FILE = '/work/shop/dev/cloud/src/workflows/handle-order.ts';
const FILE_TEXT = 'The workflow file "dev/cloud/src/workflows/handle-order.ts"';

const StateV3 = z.object({ message: z.string(), unavailable: z.array(z.string()).default([]), pickupAt: z.string().default('17:00') });
const StateV2 = z.object({ message: z.string(), unavailable: z.array(z.string()) });
const StateV1 = z.object({ message: z.string() });

class FlowV3 extends WaldeWorkflowVersion {
  static readonly version = '2026-12-21';
  static readonly stateSchema = StateV3;
}
class FlowV2 extends WaldeWorkflowVersion {
  static readonly version = '2026-12-10';
  static readonly stateSchema = StateV2;
  static readonly renamedSteps: Readonly<Record<string, string>> = { notifyOwner: 'escalateFailure' };
  static upgrade(state: z.infer<typeof StateV2>): z.infer<typeof StateV3> {
    return { ...state, pickupAt: '17:00' };
  }
}
class FlowV1 extends WaldeWorkflowVersion {
  static readonly version = '2026-12-01';
  static readonly stateSchema = StateV1;
  static readonly renamedSteps: Readonly<Record<string, string>> = { escalate: 'notifyOwner' };
  static upgrade(state: z.infer<typeof StateV1>): z.infer<typeof StateV2> {
    return { ...state, unavailable: [] };
  }
}
const VERSIONS_FILE = { FlowV3, FlowV2, FlowV1, helper: 'not a class' };

class Notify {
  readonly inputSchema = z.object({ message: z.string() });
  readonly outputSchema = z.object({});
}
const TASKS = [{ taskClass: Notify, name: 'notify' }];

const CLI: CompilingCli = { projectSteps: [], definitionVersion: '2027-01-10', loadVersions: () => VERSIONS_FILE };

/** Reads a workflow with the static members given, as the push does. */
function read(statics: Readonly<Record<string, unknown>>, { cli = CLI, members = {} }: { readonly cli?: CompilingCli; readonly members?: Readonly<Record<string, unknown>> } = {}) {
  class HandleOrderWorkflow extends WaldeWorkflow<unknown> {
    readonly steps = { classify: WaldeStep.of(Notify), escalateFailure: WaldeStep.of(Notify) };

    constructor() {
      super();
      Object.assign(this, members);
    }

    transitions({ classify, escalateFailure }: typeof this.steps): readonly WaldeTransition<unknown>[] {
      return [WaldeTransition.start(classify), WaldeTransition.from(classify).to(escalateFailure), WaldeTransition.from(escalateFailure).toEnd()];
    }
  }
  Object.assign(HandleOrderWorkflow, statics);
  return readWorkflowModule(() => ({ HandleOrderWorkflow }), FILE, TASKS, null, cli);
}

function compile(...parts: Parameters<typeof read>): WorkflowCompilation {
  // What the push compiles has crossed a process boundary as JSON.
  return new CompileWorkflow().execute({ source: JSON.parse(JSON.stringify(read(...parts))), taskTimeouts: new Map() });
}

const documentOf = (schema: z.ZodType): Readonly<Record<string, unknown>> => z.toJSONSchema(schema, { io: 'output' });
const versions = WaldeWorkflow.versions(FlowV3, FlowV2, FlowV1);

describe('CompileWorkflow, the version classes', () => {
  it('writes the chain, the schema of the first class, and the task that upgrades', () => {
    const { $schema: _dialect, ...stateSchema } = documentOf(StateV3);

    expect(compile({ versions })).toMatchObject({
      ok: true,
      warnings: [],
      workflow: {
        stateSchema,
        versionClass: '2026-12-21',
        versionChain: [
          { version: '2026-12-21', stateSchemaHash: hashStateSchema(documentOf(StateV3)), renamedSteps: {} },
          { version: '2026-12-10', stateSchemaHash: hashStateSchema(documentOf(StateV2)), renamedSteps: { notifyOwner: 'escalateFailure' } },
          { version: '2026-12-01', stateSchemaHash: hashStateSchema(documentOf(StateV1)), renamedSteps: { escalate: 'notifyOwner' } },
        ],
        upgrade: { task: { name: 'handle-order.upgrade' }, contract: '2026-12-24' },
      },
    });
  });

  it('names no task for a chain of one class, whose state nothing has to change', () => {
    expect(compile({ versions: WaldeWorkflow.versions(FlowV3) })).toMatchObject({
      ok: true, workflow: { versionClass: '2026-12-21', versionChain: [{ version: '2026-12-21', renamedSteps: {} }], upgrade: null },
    });
  });

  it('writes one form without a name for a workflow with a stateSchema of its own', () => {
    expect(compile({ stateSchema: StateV1 })).toMatchObject({
      ok: true,
      workflow: { versionClass: null, versionChain: [{ version: null, stateSchemaHash: hashStateSchema(documentOf(StateV1)), renamedSteps: {} }], upgrade: null },
    });
  });

  it('checks the input of a schedule with the schema of the first class', () => {
    const triggersWith = (input: unknown) => ({ members: { triggers: [WaldeTrigger.schedule('hourly', WaldeSchedule.every(1).hours().withInput(input))] } });
    const input = { message: 'Check', pickupAt: '09:00' };

    expect(compile({ versions }, triggersWith(input))).toMatchObject({ ok: true, workflow: { triggers: [{ id: 'hourly', kind: 'schedule', input }] } });
    expect(compile({ versions }, triggersWith({ message: 'Check', pickupAt: 9 }))).toMatchObject({ ok: false, refusal: expect.stringContaining('pickupAt') as unknown });
  });

  it('refuses a renaming to a step that the workflow does not have', () => {
    const renaming = class extends WaldeWorkflowVersion {
      static readonly version = '2026-12-10';
      static readonly stateSchema = StateV2;
      static readonly renamedSteps = { notifyOwner: 'escalateFailure', check: 'checkStock' };
      static readonly upgrade = FlowV2.upgrade;
    };

    expect(compile({ versions: WaldeWorkflow.versions(FlowV3, renaming) }, { cli: { ...CLI, loadVersions: () => ({ FlowV3, renaming }) } })).toEqual({
      ok: false, refusal: `${FILE_TEXT} renames "check" to "checkStock" in the version "2026-12-10", but the current steps have no "checkStock".`,
    });
  });

  it('warns of a step of an older class that no renaming brings to one of today', () => {
    const oldest = class extends WaldeWorkflowVersion {
      static readonly version = '2026-12-01';
      static readonly stateSchema = StateV1;
      static readonly renamedSteps = { escalate: 'notifyOwner', check: 'checkStock', count: 'checkStock' };
      static readonly upgrade = FlowV1.upgrade;
    };

    expect(compile({ versions: WaldeWorkflow.versions(FlowV3, FlowV2, oldest) }, { cli: { ...CLI, loadVersions: () => ({ FlowV3, FlowV2, oldest }) } })).toMatchObject({
      ok: true,
      warnings: ['The workflow "handle-order": the step "checkStock" of the version "2026-12-10" no longer exists and renamedSteps does not name it. A run that ends this step stays on its version.'],
    });
  });
});

describe('readWorkflowModule, the version classes', () => {
  const OLD_CLASSES = Array.from({ length: 50 }, (_unused, index) => (
    Object.assign(class extends WaldeWorkflowVersion {}, { version: `old-${index}`, stateSchema: StateV1, upgrade: FlowV1.upgrade })
  ));

  it.each<[string, Readonly<Record<string, unknown>>, string]>([
    ['both members', { versions, stateSchema: StateV3 }, 'declares both stateSchema and versions; the state schema belongs to the first version class.'],
    ['a list that no call has built', { versions: [FlowV3, FlowV2] }, 'declares versions that are not built with WaldeWorkflow.versions(...).'],
    ['a member set to nothing', { versions: undefined }, 'declares versions that are not built with WaldeWorkflow.versions(...).'],
    ['more than 50 classes', { versions: (WaldeWorkflow.versions as (...classes: readonly unknown[]) => unknown)(FlowV3, ...OLD_CLASSES) }, 'declares 51 versions, exceeding the limit of 50.'],
  ])('refuses %s', (_label, statics, problem) => {
    expect(() => read(statics)).toThrow(new WaldeConfigurationError(`${FILE_TEXT} ${problem}`));
  });

  it.each<[string, object, string]>([
    ['the versions file lacks a class', { FlowV3, FlowV2 }, 'FlowV1'],
    ['the project has no versions file', {}, 'FlowV3'],
  ])('refuses a chain when %s', (_label, exported, className) => {
    expect(() => read({ versions }, { cli: { ...CLI, loadVersions: () => exported } }))
      .toThrow(new WaldeConfigurationError(`${FILE_TEXT} uses the version class "${className}", which "handle-order.versions.ts" does not export.`));
  });

  it('reports what the versions file throws against the workflow', () => {
    expect(() => read({ versions }, { cli: { ...CLI, loadVersions: () => { throw new Error('No versions today.'); } } }))
      .toThrow(new WaldeConfigurationError(`${FILE_TEXT} could not be compiled: No versions today.`));
  });

  it.each<[string, z.ZodType, string]>([
    ['is no object', z.string(), 'WaldeWorkflow.versions: the version "2026-12-01" must declare a static stateSchema that is a z.object({...}).'],
    ['JSON cannot hold', z.object({ at: z.date() }),
      `${FILE_TEXT} declares in the version "2026-12-01" a stateSchema that cannot be stored as JSON: Date cannot be represented in JSON Schema. Use strings, numbers, booleans, arrays and objects.`],
  ])('refuses an older class with a schema that %s', (_label, stateSchema, message) => {
    const oldest = Object.assign(class extends WaldeWorkflowVersion {}, { version: '2026-12-01', stateSchema, upgrade: FlowV1.upgrade });
    const chain = (WaldeWorkflow.versions as (...classes: readonly unknown[]) => unknown)(FlowV3, FlowV2, oldest);

    expect(() => read({ versions: chain }, { cli: { ...CLI, loadVersions: () => ({ FlowV3, FlowV2, oldest }) } })).toThrow(new WaldeConfigurationError(message));
  });

  it('refuses the member without static, which would publish the workflow without its chain', () => {
    expect(() => read({ stateSchema: StateV3 }, { members: { versions } }))
      .toThrow(new WaldeConfigurationError(`${FILE_TEXT} declares "versions" without static; write static readonly versions.`));
  });

  it('refuses a chain for a CLI that knows no version classes, whichever definitions it writes', () => {
    for (const definitionVersion of ['2026-12-25', '2027-01-04', '2027-01-07', '2027-01-08', '2027-01-09', '2027-01-10']) {
      const cli = { projectSteps: [], definitionVersion };
      expect(() => read({ versions }, { cli }))
        .toThrow(new WaldeConfigurationError('The workflow declares versions, which this version of the Walde CLI does not know. Update the CLI and push again.'));
      expect(read({ stateSchema: StateV3 }, { cli })).not.toHaveProperty('versions');
    }
  });
});
