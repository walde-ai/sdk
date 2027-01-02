import { describe, expect, it } from 'vitest';

import { PUBLIC_CLOUD_API_AUTH_RULE } from '@/sdk/domain/entities/cloud-api-auth-rule';
import { hashStateSchema } from '@/sdk/domain/entities/workflow/hash-state-schema';
import type { WorkflowSource, WorkflowStepSource } from '@/sdk/domain/entities/workflow/workflow-source';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { CloudDescriptorRunInput, CloudDescriptorRunOutput, CloudTaskDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import { ReadCloudDescriptor } from '../cloud/read-cloud-descriptor';

class CapturingRunner {
  public readonly inputs: CloudDescriptorRunInput[] = [];

  constructor(private readonly output: CloudDescriptorRunOutput) {}

  async run(input: CloudDescriptorRunInput): Promise<CloudDescriptorRunOutput> {
    this.inputs.push(input);
    return this.output;
  }
}

const TASKS_DIR = '/project/src/tasks';
const APIS_DIR = '/project/src/apis';

const INPUT: CloudDescriptorRunInput = {
  taskFilePaths: [
    { filePath: `${APIS_DIR}/zeta-api.ts`, sourceKind: 'apis' },
    { filePath: `${TASKS_DIR}/alpha-api.ts`, sourceKind: 'tasks' },
  ],
  storeFilePaths: ['/project/src/stores/leads.ts'],
  userPoolFilePaths: [],
  storesDirectoryPath: '/project/src/stores',
};

const ANY_SCHEMA = { currentVersion: '', versionCount: 0, jsonSchema: {} };
const LEADS = {
  name: 'leads',
  partitionKey: 'id',
  terminationProtection: true,
  schema: ANY_SCHEMA,
  exportComplete: true,
};
const CONTACTS = {
  name: 'contacts',
  partitionKey: 'email',
  terminationProtection: false,
  schema: ANY_SCHEMA,
  exportComplete: true,
};

const TASK_FILES = {
  'alpha-api': `${TASKS_DIR}/alpha-api.ts`,
  'zeta-api': `${APIS_DIR}/zeta-api.ts`,
  'contact-form': `${TASKS_DIR}/contact-form.ts`,
  'daily-digest': `${TASKS_DIR}/daily-digest.ts`,
  'on-order': `${TASKS_DIR}/on-order.ts`,
};

/** An API task as `readTaskDescriptor` answers it for a `WaldeApi` subclass. */
function apiTask(name: string, overrides: Partial<CloudTaskDescriptor> = {}): CloudTaskDescriptor {
  return { name, kind: 'api', triggers: [{ kind: 'http-api', routeName: name }], permissions: [], auth: PUBLIC_CLOUD_API_AUTH_RULE, ...overrides };
}

/** A legacy handler as `readTaskDescriptor` answers it for a duck-typed class of the `apis` directory. */
function legacyApi(name: string): CloudTaskDescriptor {
  return { name, kind: 'api', triggers: [{ kind: 'http-api', routeName: name }], permissions: [], auth: PUBLIC_CLOUD_API_AUTH_RULE };
}

/** A plain task as `readTaskDescriptor` answers it for a `WaldeTask` subclass with no trigger. */
function plainTask(name: string, triggers: CloudTaskDescriptor['triggers'] = []): CloudTaskDescriptor {
  return { name, kind: 'task', triggers, permissions: [], auth: PUBLIC_CLOUD_API_AUTH_RULE, runtime: { kind: 'dedicated', memoryMb: 512, timeoutSeconds: 30 } };
}

function outputWith(
  tasks: CloudTaskDescriptor[],
  stores: CloudDescriptorRunOutput['stores'] = [CONTACTS, LEADS],
  userPools: CloudDescriptorRunOutput['userPools'] = [],
  userPoolFiles: Record<string, string> = {},
): CloudDescriptorRunOutput {
  return { stores, userPools, tasks, taskFiles: TASK_FILES, userPoolFiles, failures: [] };
}

describe('ReadCloudDescriptor', () => {
  it('hands the input to the runner unchanged', async () => {
    const runner = new CapturingRunner(outputWith([]));
    await new ReadCloudDescriptor(runner).execute(INPUT);
    expect(runner.inputs).toEqual([INPUT]);
  });

  it('returns both lists sorted by name', async () => {
    const runner = new CapturingRunner(outputWith([
      legacyApi('zeta-api'),
      { ...apiTask('alpha-api'), permissions: [{ kind: 'store', name: 'leads', capabilities: ['read'] }], auth: { mode: 'required', branches: [{ pool: 'users', rule: 'signed-in', values: [] }] } },
    ]));
    const descriptor = await new ReadCloudDescriptor(runner).execute(INPUT);

    expect(descriptor.stores.map((store) => store.name)).toEqual(['contacts', 'leads']);
    expect(descriptor.tasks.map((task) => task.name)).toEqual(['alpha-api', 'zeta-api']);
    expect(descriptor.tasks[0].permissions).toEqual([{ kind: 'store', name: 'leads', capabilities: ['read'] }]);
    expect(descriptor.tasks[0].auth).toEqual({ mode: 'required', branches: [{ pool: 'users', rule: 'signed-in', values: [] }] });
    expect(descriptor.tasks[1].permissions).toEqual([]);
    expect(descriptor.tasks[1].auth).toEqual(PUBLIC_CLOUD_API_AUTH_RULE);
  });

  it('keeps the kind and the triggers each task was read with', async () => {
    const runner = new CapturingRunner(outputWith([legacyApi('zeta-api'), apiTask('alpha-api')]));
    const descriptor = await new ReadCloudDescriptor(runner).execute(INPUT);

    expect(descriptor.tasks.map((task) => [task.kind, task.triggers])).toEqual([
      ['api', [{ kind: 'http-api', routeName: 'alpha-api' }]],
      ['api', [{ kind: 'http-api', routeName: 'zeta-api' }]],
    ]);
  });

  it('gives a task the default runtime when the SDK of the project predates the runtimes, and keeps the one it declares', async () => {
    const grouped = { kind: 'grouped', name: 'forms', memoryMb: 1024, timeoutSeconds: 20 } as const;
    const runner = new CapturingRunner(outputWith([apiTask('alpha-api'), apiTask('zeta-api', { runtime: grouped })]));
    const descriptor = await new ReadCloudDescriptor(runner).execute(INPUT);

    expect(descriptor.tasks.map((task) => task.runtime)).toEqual([{ kind: 'dedicated', memoryMb: 512, timeoutSeconds: 30 }, grouped]);
  });

  it('returns a frozen descriptor nobody can reshape on the way to the manifest', async () => {
    const runner = new CapturingRunner(outputWith([apiTask('alpha-api')], [LEADS]));
    const descriptor = await new ReadCloudDescriptor(runner).execute(INPUT);
    expect(Object.isFrozen(descriptor)).toBe(true);
    expect(Object.isFrozen(descriptor.stores)).toBe(true);
    expect(Object.isFrozen(descriptor.tasks)).toBe(true);
    expect(Object.isFrozen(descriptor.stores[0])).toBe(true);
    expect(Object.isFrozen(descriptor.tasks[0])).toBe(true);
    expect(Object.isFrozen(descriptor.tasks[0].triggers)).toBe(true);
    expect(Object.isFrozen(descriptor.tasks[0].triggers[0])).toBe(true);
    expect(Object.isFrozen(descriptor.tasks[0].auth)).toBe(true);
    expect(Object.isFrozen(descriptor.tasks[0].runtime)).toBe(true);
  });

  it('sorts each handler permissions by kind then name', async () => {
    const runner = new CapturingRunner(outputWith([
      {
        ...apiTask('alpha-api'),
        permissions: [
          { kind: 'store', name: 'leads', capabilities: ['write'] },
          { kind: 'store', name: 'contacts', capabilities: ['read'] },
        ],
      },
    ]));
    const descriptor = await new ReadCloudDescriptor(runner).execute(INPUT);
    expect(descriptor.tasks[0].permissions).toEqual([
      { kind: 'store', name: 'contacts', capabilities: ['read'] },
      { kind: 'store', name: 'leads', capabilities: ['write'] },
    ]);
  });

  it('refuses the descriptor when a module failed, naming the file and carrying every failure', async () => {
    const runner = new CapturingRunner({
      stores: [],
      userPools: [],
      tasks: [],
      taskFiles: {},
      userPoolFiles: {},
      failures: [
        { file: '/project/src/stores/leads.ts', message: 'Store file "/project/src/stores/leads.ts" breaks rule 1: ...' },
        { file: `${TASKS_DIR}/alpha-api.ts`, message: 'The file does not export a class named "AlphaApi"' },
      ],
    });
    const attempt = (): Promise<unknown> => new ReadCloudDescriptor(runner).execute(INPUT);

    await expect(attempt()).rejects.toBeInstanceOf(WaldeConfigurationError);
    await expect(attempt()).rejects.toThrow(/leads\.ts/);
    const error = await attempt().catch((caught: unknown) => caught) as WaldeConfigurationError;
    expect(error.details).toEqual({
      failures: [
        { file: '/project/src/stores/leads.ts', message: 'Store file "/project/src/stores/leads.ts" breaks rule 1: ...' },
        { file: `${TASKS_DIR}/alpha-api.ts`, message: 'The file does not export a class named "AlphaApi"' },
      ],
    });
  });

  it('refuses two files that name one task, across the tasks and the APIs directories, naming both files', async () => {
    // Two files of one push that carry the same stem: the runner records
    // both files, and the descriptor refuses before any bundle is built.
    const runner = new CapturingRunner(outputWith([
      apiTask('alpha-api'),
      legacyApi('alpha-api'),
    ]));
    const attempt = (): Promise<unknown> => new ReadCloudDescriptor(runner).execute({
      taskFilePaths: [
        { filePath: `${TASKS_DIR}/alpha-api.ts`, sourceKind: 'tasks' },
        { filePath: `${APIS_DIR}/alpha-api.ts`, sourceKind: 'apis' },
      ],
      storeFilePaths: [],
      storesDirectoryPath: '/project/src/stores',
    });

    await expect(attempt()).rejects.toBeInstanceOf(WaldeConfigurationError);
    await expect(attempt()).rejects.toThrow(/"alpha-api"/);
    await expect(attempt()).rejects.toThrow(/tasks\/alpha-api\.ts/);
    await expect(attempt()).rejects.toThrow(/apis\/alpha-api\.ts/);
  });

  it('refuses a plain WaldeTask file of the tasks directory, triggerless, naming the triggers to declare or the HTTP base class', async () => {
    const runner = new CapturingRunner(outputWith([apiTask('alpha-api'), plainTask('daily-digest')]));
    const attempt = (): Promise<unknown> => new ReadCloudDescriptor(runner).execute(INPUT);

    await expect(attempt()).rejects.toBeInstanceOf(WaldeConfigurationError);
    await expect(attempt()).rejects.toThrow(/tasks\/daily-digest\.ts/);
    await expect(attempt()).rejects.toThrow(/declares a task of kind "task" with no trigger/);
    await expect(attempt()).rejects.toThrow(
      `The task file "${TASKS_DIR}/daily-digest.ts" declares a task of kind "task" with no trigger; declare one with WaldeTrigger.schedule(...) or WaldeTrigger.event(...), use it as a step of a workflow, or extend WaldeApi to serve it over HTTP.`,
    );
  });

  it('accepts a plain WaldeTask that declares a schedule or an event trigger, which reach it through its queue', async () => {
    const scheduled = plainTask('daily-digest', [{ kind: 'schedule', id: 'nightly', schedule: { type: 'daily', at: '08:00', timeZone: 'Europe/Rome' } }]);
    const onEvents = plainTask('on-order', [{ kind: 'event', id: 'on-lead', name: 'lead.created' }, { kind: 'event', id: 'on-quote', name: 'quote.accepted' }]);
    const descriptor = await new ReadCloudDescriptor(new CapturingRunner(outputWith([apiTask('alpha-api'), scheduled, onEvents]))).execute(INPUT);

    expect(descriptor.tasks.map((task) => [task.name, task.kind, task.triggers])).toEqual([
      ['alpha-api', 'api', [{ kind: 'http-api', routeName: 'alpha-api' }]],
      ['daily-digest', 'task', [{ kind: 'schedule', id: 'nightly', schedule: { type: 'daily', at: '08:00', timeZone: 'Europe/Rome' } }]],
      ['on-order', 'task', [{ kind: 'event', id: 'on-lead', name: 'lead.created' }, { kind: 'event', id: 'on-quote', name: 'quote.accepted' }]],
    ]);
  });

  it('refuses a plain WaldeTask that declares an http-api trigger: it is never reached over HTTP', async () => {
    const runner = new CapturingRunner(outputWith([
      plainTask('on-order', [{ kind: 'http-api', routeName: 'on-order' }, { kind: 'event', id: 'on-lead', name: 'lead.created' }]),
    ]));

    await expect(new ReadCloudDescriptor(runner).execute(INPUT)).rejects.toThrow(/tasks\/on-order\.ts/);
    await expect(new ReadCloudDescriptor(runner).execute(INPUT)).rejects.toThrow(/declares a task of kind "task" with no trigger/);
  });

  it('refuses an API task that declares no trigger, or more than one', async () => {
    const none = new CapturingRunner(outputWith([{ ...apiTask('contact-form'), triggers: [] }]));
    const several = new CapturingRunner(outputWith([{
      ...apiTask('contact-form'),
      triggers: [{ kind: 'http-api', routeName: 'contact-form' }, { kind: 'http-api', routeName: 'contact-form-2' }],
    }]));

    await expect(new ReadCloudDescriptor(none).execute(INPUT)).rejects.toThrow(/exactly one HTTP trigger/);
    await expect(new ReadCloudDescriptor(none).execute(INPUT)).rejects.toThrow(/received none/);
    await expect(new ReadCloudDescriptor(several).execute(INPUT)).rejects.toThrow(/exactly one HTTP trigger/);
    await expect(new ReadCloudDescriptor(several).execute(INPUT)).rejects.toThrow(/"http-api", "http-api"/);
  });

  it('refuses two APIs whose paths cannot live together, naming both files, and accepts the rest (#2045)', async () => {
    const at = (name: string, declaredPath: string): CloudTaskDescriptor =>
      apiTask(name, { declaredPath, triggers: [{ kind: 'http-api', routeName: declaredPath }] });
    const read = (...tasks: CloudTaskDescriptor[]): Promise<unknown> => new ReadCloudDescriptor(new CapturingRunner(outputWith(tasks))).execute(INPUT);
    const [contact, zeta] = [TASK_FILES['contact-form'], TASK_FILES['zeta-api']];

    await expect(read(at('zeta-api', 'hooks/a'), at('contact-form', 'hooks/a')))
      .rejects.toThrow(`The task files "${contact}" and "${zeta}" both declare the path "hooks/a"; give each API its own path.`);
    for (const other of [apiTask('contact-form'), at('contact-form', 'forms/contact')]) {
      await expect(read(at('zeta-api', 'contact-form'), other))
        .rejects.toThrow(`The task file "${zeta}" declares the path "contact-form", which is the name of the API in "${contact}"; choose another path.`);
    }
    await expect(read(at('zeta-api', 'daily-digest'), at('contact-form', 'contact-form'), plainTask('daily-digest', [{ kind: 'event', id: 'on-lead', name: 'lead.created' }]))).resolves.toBeDefined();
  });

  it('refuses an API task whose single trigger is not the HTTP one', async () => {
    const runner = new CapturingRunner(outputWith([{ ...apiTask('contact-form'), triggers: [{ kind: 'schedule' }] }]));

    await expect(new ReadCloudDescriptor(runner).execute(INPUT)).rejects.toThrow(/exactly one HTTP trigger/);
    await expect(new ReadCloudDescriptor(runner).execute(INPUT)).rejects.toThrow(/"schedule"/);
  });

  it('refuses a task that grants a store the stores directory does not define, naming the task file', async () => {
    const runner = new CapturingRunner(outputWith([
      { ...apiTask('alpha-api'), permissions: [{ kind: 'store', name: 'leads', capabilities: ['read'] }] },
    ], [CONTACTS]));
    const attempt = (): Promise<unknown> => new ReadCloudDescriptor(runner).execute(INPUT);

    await expect(attempt()).rejects.toBeInstanceOf(WaldeConfigurationError);
    await expect(attempt()).rejects.toThrow(/tasks\/alpha-api\.ts/);
    await expect(attempt()).rejects.toThrow(/grants the store "leads", which the stores directory does not define/);
  });

  it('refuses an unknown store capability', async () => {
    const runner = new CapturingRunner(outputWith([
      { ...apiTask('alpha-api'), permissions: [{ kind: 'store', name: 'leads', capabilities: ['admin'] }] },
    ]));
    await expect(new ReadCloudDescriptor(runner).execute(INPUT)).rejects.toThrow(/admin/);
  });

  it('returns no warnings when every store export is complete', async () => {
    const runner = new CapturingRunner(outputWith([]));
    const descriptor = await new ReadCloudDescriptor(runner).execute(INPUT);
    expect(descriptor.warnings).toEqual([]);
  });

  it('collects one warning per store whose schema export is incomplete, sorted by store name', async () => {
    const incompleteLeads = {
      ...LEADS,
      schema: { currentVersion: '2026-12-05', versionCount: 2, jsonSchema: {} },
      exportComplete: false,
    };
    const incompleteContacts = {
      ...CONTACTS,
      schema: { currentVersion: '2026-11-01', versionCount: 1, jsonSchema: {} },
      exportComplete: false,
    };
    const runner = new CapturingRunner(outputWith([], [incompleteLeads, incompleteContacts]));

    const descriptor = await new ReadCloudDescriptor(runner).execute(INPUT);

    expect(descriptor.warnings).toEqual([
      "Store 'contacts': part of schema 2026-11-01 cannot be checked by the platform. Edits from the hub, the CLI and the admin SDK skip those rules; your handlers still enforce them.",
      "Store 'leads': part of schema 2026-12-05 cannot be checked by the platform. Edits from the hub, the CLI and the admin SDK skip those rules; your handlers still enforce them.",
    ]);
  });

  it('resolves the default user pool, sorts pools/groups/attributes, and refuses ambiguous defaults or >10 pools', async () => {
    const policy = {
      minimumLength: 8,
      requireUppercase: true,
      requireLowercase: true,
      requireNumbers: true,
      requireSymbols: false,
    };
    const singleRunner = new CapturingRunner(
      outputWith([], [], [
        {
          name: 'users',
          declaredDefault: false,
          selfSignUp: false,
          groups: [
            { name: 'editor', terminationProtection: true },
            { name: 'admin', terminationProtection: true },
          ],
          attributes: [
            { name: 'plan', type: 'string', required: false },
            { name: 'company', type: 'string', required: true },
          ],
          passwordPolicy: policy,
          mfa: 'off',
          terminationProtection: true,
        },
      ], { users: '/project/src/user-pools/users.ts' }),
    );

    const single = await new ReadCloudDescriptor(singleRunner).execute(INPUT);
    expect(single.userPools).toEqual([
      {
        name: 'users',
        default: true,
        selfSignUp: false,
        groups: [
          { name: 'admin', terminationProtection: true },
          { name: 'editor', terminationProtection: true },
        ],
        attributes: [
          { name: 'company', type: 'string', required: true },
          { name: 'plan', type: 'string', required: false },
        ],
        passwordPolicy: policy,
        mfa: 'off',
        terminationProtection: true,
        identityProviders: [],
        oauthCallbackPath: '/auth/callback',
      },
    ]);

    const ambiguousRunner = new CapturingRunner(
      outputWith([], [], [
        { name: 'users', declaredDefault: false, selfSignUp: false, groups: [], attributes: [], passwordPolicy: policy, mfa: 'off', terminationProtection: true },
        { name: 'staff', declaredDefault: false, selfSignUp: false, groups: [], attributes: [], passwordPolicy: policy, mfa: 'off', terminationProtection: true },
      ], {
        users: '/project/src/user-pools/users.ts',
        staff: '/project/src/user-pools/staff.ts',
      }),
    );
    await expect(new ReadCloudDescriptor(ambiguousRunner).execute(INPUT)).rejects.toThrow(/staff\.ts.*users\.ts/);

    const eleven = Array.from({ length: 11 }, (_, i) => ({
      name: `pool-${i}`,
      declaredDefault: i === 0,
      selfSignUp: false,
      groups: [],
      attributes: [],
      passwordPolicy: policy,
      mfa: 'off' as const,
      terminationProtection: true,
    }));
    const tooManyRunner = new CapturingRunner(outputWith([], [], eleven));
    await expect(new ReadCloudDescriptor(tooManyRunner).execute(INPUT)).rejects.toThrow(/11.*10/);
  });

  it('refuses two tasks that declare one environment name with different kinds, naming both files', async () => {
    const runner = new CapturingRunner(outputWith([
      { ...apiTask('alpha-api'), environment: [{ name: 'CRM_TOKEN', kind: 'secret', required: true }] },
      { ...legacyApi('zeta-api'), environment: [{ name: 'CRM_TOKEN', kind: 'variable', required: true }] },
    ]));

    await expect(new ReadCloudDescriptor(runner).execute(INPUT)).rejects.toThrow(/different kinds \(secret and variable\)/);
    await expect(new ReadCloudDescriptor(runner).execute(INPUT)).rejects.toThrow(/apis\/zeta-api\.ts/);
  });
});

describe('ReadCloudDescriptor charts', () => {
  const ITALIAN_GAAP = { name: 'italian-gaap', terminationProtection: true, properties: { version: '', jsonSchema: {}, complete: true } };
  const US_GAAP = { name: 'us-gaap', terminationProtection: false, properties: { version: '2026-12-19', jsonSchema: {}, complete: false } };

  function chartOutput(tasks: CloudTaskDescriptor[], charts: CloudDescriptorRunOutput['charts']): CloudDescriptorRunOutput {
    return { ...outputWith(tasks), charts };
  }

  it('returns the charts sorted by name and lets a task grant one', async () => {
    const reader = new ReadCloudDescriptor(new CapturingRunner(chartOutput(
      [apiTask('alpha-api', { permissions: [{ kind: 'chart', name: 'italian-gaap', capabilities: ['read', 'manage'] }] })],
      [US_GAAP, ITALIAN_GAAP],
    )));
    const descriptor = await reader.execute(INPUT);
    expect(descriptor.charts.map((chart) => chart.name)).toEqual(['italian-gaap', 'us-gaap']);
  });

  it('warns when part of a chart properties version cannot be exported', async () => {
    const reader = new ReadCloudDescriptor(new CapturingRunner(chartOutput([], [US_GAAP])));
    const descriptor = await reader.execute(INPUT);
    expect(descriptor.warnings.join('\n')).toContain("Chart 'us-gaap'");
  });

  it('refuses a grant of a chart the charts directory does not define', async () => {
    const reader = new ReadCloudDescriptor(new CapturingRunner(chartOutput(
      [apiTask('alpha-api', { permissions: [{ kind: 'chart', name: 'us-gaap', capabilities: ['read'] }] })],
      [ITALIAN_GAAP],
    )));
    await expect(reader.execute(INPUT)).rejects.toBeInstanceOf(WaldeConfigurationError);
    await expect(reader.execute(INPUT)).rejects.toThrow('dev/cloud/src/charts/us-gaap.ts');
  });

  it('refuses two chart files that name one chart', async () => {
    const reader = new ReadCloudDescriptor(new CapturingRunner(chartOutput([], [ITALIAN_GAAP, ITALIAN_GAAP])));
    await expect(reader.execute(INPUT)).rejects.toThrow(/Two chart files declare the chart "italian-gaap"/);
  });
});

describe('ReadCloudDescriptor ledgers', () => {
  const ITALIAN_GAAP = { name: 'italian-gaap', terminationProtection: true, properties: { version: '', jsonSchema: {}, complete: true } };
  const BOOKS = { name: 'books', chart: 'italian-gaap', terminationProtection: true };
  const BUDGET = { name: 'budget', chart: 'italian-gaap', terminationProtection: false };

  function ledgerOutput(tasks: CloudTaskDescriptor[], ledgers: CloudDescriptorRunOutput['ledgers']): CloudDescriptorRunOutput {
    return { ...outputWith(tasks), charts: [ITALIAN_GAAP], ledgers };
  }

  it('returns the ledgers sorted by name and lets a task grant one', async () => {
    const reader = new ReadCloudDescriptor(new CapturingRunner(ledgerOutput(
      [apiTask('alpha-api', { permissions: [{ kind: 'ledger', name: 'books', capabilities: ['read', 'post'] }] })],
      [BUDGET, BOOKS],
    )));
    const descriptor = await reader.execute(INPUT);
    expect(descriptor.ledgers).toEqual([BOOKS, BUDGET]);
  });

  it('answers no ledgers when the runner predates them', async () => {
    const descriptor = await new ReadCloudDescriptor(new CapturingRunner(outputWith([]))).execute(INPUT);
    expect(descriptor.ledgers).toEqual([]);
  });

  it('refuses two ledger files that name one ledger', async () => {
    const reader = new ReadCloudDescriptor(new CapturingRunner(ledgerOutput([], [BOOKS, BOOKS])));
    await expect(reader.execute(INPUT)).rejects.toThrow(/Two ledger files declare the ledger "books"/);
  });

  it('refuses a ledger whose chart the charts directory does not define', async () => {
    const reader = new ReadCloudDescriptor(new CapturingRunner(ledgerOutput([], [{ name: 'us-books', chart: 'us-gaap', terminationProtection: true }])));
    await expect(reader.execute(INPUT)).rejects.toBeInstanceOf(WaldeConfigurationError);
    await expect(reader.execute(INPUT)).rejects.toThrow('dev/cloud/src/charts/us-gaap.ts');
  });

  it('refuses a grant of a ledger the ledgers directory does not define', async () => {
    const reader = new ReadCloudDescriptor(new CapturingRunner(ledgerOutput(
      [apiTask('alpha-api', { permissions: [{ kind: 'ledger', name: 'us-books', capabilities: ['post'] }] })],
      [BOOKS],
    )));
    await expect(reader.execute(INPUT)).rejects.toThrow('dev/cloud/src/ledgers/us-books.ts');
  });

  it('refuses an unknown ledger capability', async () => {
    const reader = new ReadCloudDescriptor(new CapturingRunner(ledgerOutput(
      [apiTask('alpha-api', { permissions: [{ kind: 'ledger', name: 'books', capabilities: ['write'] }] })],
      [BOOKS],
    )));
    await expect(reader.execute(INPUT)).rejects.toThrow(/unknown capability "write" on the ledger "books"; available capabilities are read, post/);
  });
});

describe('ReadCloudDescriptor, pool federation settings and presets', () => {
  const GOOGLE = { kind: 'google' as const, clientIdVariable: 'GOOGLE_CLIENT_ID', clientSecretSecret: 'GOOGLE_CLIENT_SECRET' };
  const USERS = {
    name: 'users',
    declaredDefault: false,
    selfSignUp: true,
    groups: [],
    attributes: [],
    passwordPolicy: {
      minimumLength: 8,
      requireUppercase: true,
      requireLowercase: true,
      requireNumbers: true,
      requireSymbols: false,
    },
    mfa: 'off' as const,
    terminationProtection: true,
    identityProviders: [GOOGLE],
    oauthCallbackPath: '/auth/callback',
  };
  const PRESET_FILE = '/project/src/presets/auth.ts';

  it('carries each pool identity providers and callback path, and the preset sources', async () => {
    const output: CloudDescriptorRunOutput = {
      ...outputWith([apiTask('auth-me')], [], [USERS], { users: PRESET_FILE }),
      taskFiles: { 'auth-me': PRESET_FILE },
      presetApis: [{ name: 'auth-me', preset: 'auth', key: 'me', presetClassName: 'Auth', filePath: PRESET_FILE }],
      presetUserPools: [{ pool: 'users', preset: 'auth', presetClassName: 'Auth', filePath: PRESET_FILE, auth: true, index: 0 }],
    };
    const descriptor = await new ReadCloudDescriptor(new CapturingRunner(output)).execute({
      ...INPUT,
      taskFilePaths: [],
      presetFilePaths: [PRESET_FILE],
    });
    expect(descriptor.userPools[0]).toMatchObject({
      name: 'users',
      default: true,
      identityProviders: [GOOGLE],
      oauthCallbackPath: '/auth/callback',
    });
    expect(descriptor.presetApis.map((api) => api.name)).toEqual(['auth-me']);
    expect(descriptor.presetUserPools.map((pool) => pool.pool)).toEqual(['users']);
  });

  it('reads a pool without the settings as no provider and the default callback path', async () => {
    const { identityProviders: _providers, oauthCallbackPath: _path, ...legacy } = USERS;
    const descriptor = await new ReadCloudDescriptor(
      new CapturingRunner(outputWith([], [], [legacy as never], { users: '/project/src/user-pools/users.ts' })),
    ).execute({ ...INPUT, taskFilePaths: [] });
    expect(descriptor.userPools[0].identityProviders).toEqual([]);
    expect(descriptor.userPools[0].oauthCallbackPath).toBe('/auth/callback');
    expect(descriptor.presetApis).toEqual([]);
  });

  it('refuses a task that declares a provider name with the other kind', async () => {
    const output = outputWith(
      [
        apiTask('alpha-api', {
          environment: [{ name: 'GOOGLE_CLIENT_ID', kind: 'secret', required: true }],
        }),
      ],
      [],
      [USERS],
      { users: PRESET_FILE },
    );
    await expect(
      new ReadCloudDescriptor(new CapturingRunner(output)).execute({
        ...INPUT,
        taskFilePaths: [{ filePath: `${TASKS_DIR}/alpha-api.ts`, sourceKind: 'tasks' }],
      }),
    ).rejects.toThrow(
      `The user pool file "${PRESET_FILE}" declares the environment name "GOOGLE_CLIENT_ID" as a variable for its identity provider, and the task file "${TASKS_DIR}/alpha-api.ts" declares it as a secret; a name has one kind.`,
    );
  });

  it('accepts a task that declares a provider name with the same kind', async () => {
    const output = outputWith(
      [
        apiTask('alpha-api', {
          environment: [{ name: 'GOOGLE_CLIENT_ID', kind: 'variable', required: true }],
        }),
      ],
      [],
      [USERS],
      { users: PRESET_FILE },
    );
    await expect(
      new ReadCloudDescriptor(new CapturingRunner(output)).execute({
        ...INPUT,
        taskFilePaths: [{ filePath: `${TASKS_DIR}/alpha-api.ts`, sourceKind: 'tasks' }],
      }),
    ).resolves.toBeDefined();
  });
});

describe('ReadCloudDescriptor file stores', () => {
  const INVOICES = { name: 'invoices', access: 'private' as const, accept: ['application/pdf'], maxSizeBytes: 26214400, terminationProtection: true };
  const AVATARS = { name: 'avatars', access: 'private' as const, accept: ['image/*'], maxSizeBytes: 10485760, terminationProtection: false };

  function filesOutput(tasks: CloudTaskDescriptor[], files: CloudDescriptorRunOutput['files']): CloudDescriptorRunOutput {
    return { ...outputWith(tasks), files };
  }

  it('returns the file stores sorted by name and lets a task grant one', async () => {
    const reader = new ReadCloudDescriptor(new CapturingRunner(filesOutput(
      [apiTask('alpha-api', { permissions: [{ kind: 'files', name: 'invoices', capabilities: ['read', 'write'] }] })],
      [INVOICES, AVATARS],
    )));
    const descriptor = await reader.execute(INPUT);
    expect(descriptor.files).toEqual([AVATARS, INVOICES]);
  });

  it('answers no file stores when the runner predates them', async () => {
    const descriptor = await new ReadCloudDescriptor(new CapturingRunner(outputWith([]))).execute(INPUT);
    expect(descriptor.files).toEqual([]);
  });

  it('refuses two file store files that name one file store', async () => {
    const reader = new ReadCloudDescriptor(new CapturingRunner(filesOutput([], [INVOICES, INVOICES])));
    await expect(reader.execute(INPUT)).rejects.toThrow(/Two file store files declare the file store "invoices"/);
  });

  it('refuses a task that grants a file store the files directory does not define', async () => {
    const reader = new ReadCloudDescriptor(new CapturingRunner(filesOutput(
      [apiTask('alpha-api', { permissions: [{ kind: 'files', name: 'scans', capabilities: ['read'] }] })],
      [INVOICES],
    )));
    await expect(reader.execute(INPUT)).rejects.toThrow(/grants the file store "scans", which the files directory does not define\. Create dev\/cloud\/src\/files\/scans\.ts/);
  });
});

describe('ReadCloudDescriptor tools', () => {
  function toolNamed(fileName: string, permissions: CloudTaskDescriptor['permissions']): NonNullable<CloudDescriptorRunOutput['tools']>[number] {
    return {
      filePath: `/shop/dev/cloud/src/tools/${fileName}.ts`,
      fileName,
      toolName: fileName.replace('-', '_'),
      className: 'Tool',
      description: 'A tool.',
      inputJsonSchema: { type: 'object' },
      outputJsonSchema: {},
      permissions,
    };
  }

  it('keeps the definitions sorted by file name, and answers none when the runner predates them', async () => {
    const [second, first] = [toolNamed('get-order', []), toolNamed('add-note', [])];
    const descriptor = await new ReadCloudDescriptor(new CapturingRunner({ ...outputWith([]), tools: [second, first] })).execute(INPUT);
    expect(descriptor.tools).toEqual([first, second]);
    expect((await new ReadCloudDescriptor(new CapturingRunner(outputWith([]))).execute(INPUT)).tools).toEqual([]);
  });

  it('refuses a tool that grants a store the project does not define', async () => {
    const tool = toolNamed('get-order', [{ kind: 'store', name: 'orders', capabilities: ['read'] }]);
    const reader = new ReadCloudDescriptor(new CapturingRunner({ ...outputWith([]), stores: [], tools: [tool] }));
    await expect(reader.execute(INPUT)).rejects.toThrow(/"dev\/cloud\/src\/tools\/get-order\.ts" grants the store "orders", which the stores directory does not define/);
  });
});

describe('ReadCloudDescriptor skills', () => {
  const SKILLS = '/shop/dev/cloud/src/skills';

  function skillNamed(name: string): NonNullable<CloudDescriptorRunOutput['skills']>[number] {
    return { filePath: `${SKILLS}/${name}.ts`, className: 'Skill', name, description: 'A skill.', text: 'Text.', files: [], toolNames: [] };
  }

  it('keeps the skills sorted by name and warns about a file no skill reads', async () => {
    const runner = new CapturingRunner({ ...outputWith([]), skills: [skillNamed('refunds'), skillNamed('invoices')] });
    const descriptor = await new ReadCloudDescriptor(runner).execute({
      ...INPUT,
      skillFilePaths: [`${SKILLS}/refunds.ts`, `${SKILLS}/invoices.ts`],
      skillFolders: [{ path: `${SKILLS}/refunds`, filePaths: [`${SKILLS}/refunds/SKILL.md`, `${SKILLS}/refunds/notes.txt`] }],
    });
    expect(descriptor.skills.map((skill) => skill.name)).toEqual(['invoices', 'refunds']);
    expect(descriptor.warnings).toEqual([
      'dev/cloud/src/skills/refunds/notes.txt is not part of the skill. Only SKILL.md is read; declare longer texts in "files".',
    ]);
  });

  it('refuses a folder without a class', async () => {
    const reader = new ReadCloudDescriptor(new CapturingRunner(outputWith([])));
    await expect(reader.execute({ ...INPUT, skillFolders: [{ path: `${SKILLS}/refunds`, filePaths: [] }] })).rejects.toThrow(
      'dev/cloud/src/skills/refunds/SKILL.md: there is no dev/cloud/src/skills/refunds.ts beside this folder.',
    );
  });
});

describe('ReadCloudDescriptor case categories', () => {
  it('keeps the paths in the order the project declares them', async () => {
    const runner = new CapturingRunner({ ...outputWith([]), caseCategories: ['orders/new', 'orders', 'complaints'] });
    const descriptor = await new ReadCloudDescriptor(runner).execute(INPUT);

    expect(descriptor.caseCategories).toEqual(['orders/new', 'orders', 'complaints']);
    expect(Object.isFrozen(descriptor.caseCategories)).toBe(true);
  });

  it('has none when the project has no file, or the runner predates them', async () => {
    expect((await new ReadCloudDescriptor(new CapturingRunner(outputWith([]))).execute(INPUT)).caseCategories).toEqual([]);
  });
});

describe('ReadCloudDescriptor WhatsApp templates', () => {
  it('sorts them by name, and has none when the runner predates them', async () => {
    const template = (name: string) => ({ name, category: 'UTILITY', variables: [], bodies: [{ language: 'en', body: 'Ready.' }] });
    const runner = new CapturingRunner({ ...outputWith([]), whatsappTemplates: [template('order-ready'), template('booking')] });

    expect((await new ReadCloudDescriptor(runner).execute(INPUT)).whatsappTemplates.map(({ name }) => name)).toEqual(['booking', 'order-ready']);
    expect((await new ReadCloudDescriptor(new CapturingRunner(outputWith([]))).execute(INPUT)).whatsappTemplates).toEqual([]);
  });

  it('warns of a templates directory that the SDK of the project cannot read', async () => {
    const { warnings } = await new ReadCloudDescriptor(new CapturingRunner({ ...outputWith([]), unreadDirectories: ['templates'] })).execute(INPUT);

    expect(warnings).toContain('dev/cloud/src/templates was not read: the @walde.ai/sdk installed in dev/cloud does not support WhatsApp templates. If this folder declares WhatsApp templates, update the package and push again.');
  });
});

describe('ReadCloudDescriptor workflows', () => {
  const WORKFLOWS = '/shop/dev/cloud/src/workflows';
  const ALWAYS = { kind: 'recorded', node: { kind: 'always' } } as const;
  const STATE = { type: 'object', properties: { message: { type: 'string' } }, required: ['message'] };

  function step(key: string, task: string, outputFields: Record<string, unknown> = {}): WorkflowStepSource {
    return {
      key,
      kind: 'task',
      task,
      input: { kind: 'none' },
      output: { kind: 'object', schema: { type: 'object', properties: outputFields }, isComplete: true },
    };
  }

  /** A workflow whose steps each lead to the end, the first being the start. */
  function workflowOf(name: string, steps: readonly WorkflowStepSource[], overrides: Partial<WorkflowSource> = {}): WorkflowSource {
    return {
      name,
      filePath: `${WORKFLOWS}/${name}.ts`,
      upgradePolicy: 'PINNED',
      defaultCategory: null,
      stateSchema: STATE,
      steps,
      starts: [steps[0].key],
      rows: [{ from: steps.map(({ key }) => key), target: { kind: 'end' }, condition: ALWAYS }],
      ...overrides,
    };
  }

  /** The tasks as an SDK with steps reads them, which says what each can do. */
  function readerOf(workflows: readonly WorkflowSource[], tasks: CloudTaskDescriptor[] = [plainTask('daily-digest')]): ReadCloudDescriptor {
    return new ReadCloudDescriptor(new CapturingRunner({ ...outputWith(tasks.map((task) => ({ stepContract: '2026-12-23', ...task }))), workflows: [...workflows] }));
  }

  it('refuses a workflow whose task the SDK of the project cannot run as a step', async () => {
    const runner = new CapturingRunner({ ...outputWith([plainTask('daily-digest')]), workflows: [workflowOf('order', [step('digest', 'daily-digest')])] });

    await expect(new ReadCloudDescriptor(runner).execute(INPUT)).rejects.toThrow(
      'The cloud code cannot be pushed. The workflow "order" runs the task "daily-digest" as a step, and the @walde.ai/sdk installed in dev/cloud is too old for that. Update @walde.ai/sdk in the project and push it again.',
    );
  });

  it('compiles the workflows, sorted by name, and adds their warnings', async () => {
    const reader = readerOf([
      workflowOf('refund', [step('digest', 'daily-digest', { extra: {} })]),
      workflowOf('order', [step('digest', 'daily-digest')]),
    ]);
    const descriptor = await reader.execute(INPUT);

    expect(descriptor.workflows.map((workflow) => workflow.name)).toEqual(['order', 'refund']);
    expect(descriptor.workflows[0]).toEqual({
      apiVersion: '2027-01-10',
      name: 'order',
      upgradePolicy: 'PINNED',
      defaultCategory: null,
      stateSchema: STATE,
      startStep: 'digest',
      steps: [{
        key: 'digest', kind: 'task', task: { name: 'daily-digest' }, reads: [], writes: [], forEach: null, timeoutSeconds: null, retry: { kind: 'none' }, repeatsOnChange: false,
        routes: [{ on: 'success', when: { kind: 'always' }, target: { kind: 'end' } }],
      }],
      triggers: [],
      opening: { intent: null, title: null, requester: null },
      versionClass: null,
      versionChain: [{ version: null, stateSchemaHash: hashStateSchema(STATE), renamedSteps: {} }],
      upgrade: null,
    });
    expect(descriptor.warnings).toEqual([
      'The workflow "refund": the step "digest" returns "extra", which the state does not declare, so no later step can read it.',
    ]);
    expect(Object.isFrozen(descriptor.workflows)).toBe(true);
  });

  it('names the upgrade function of a workflow with an older version class, and none for the others', async () => {
    const version = (name: string) => ({ version: name, exportName: `Flow${name}`, stateSchema: STATE, renamedSteps: {} });
    const steps = [step('digest', 'daily-digest')];
    const { workflowUpgrades } = await readerOf([
      workflowOf('refund', steps, { versions: [version('2'), version('1')] }), workflowOf('order', steps), workflowOf('claim', steps, { versions: [version('1')] }),
    ]).execute(INPUT);

    expect(workflowUpgrades).toEqual([
      { taskName: 'refund.upgrade', workflow: 'refund', versionsFilePath: `${WORKFLOWS}/refund.versions.ts`, exportNames: ['Flow2', 'Flow1'] },
    ]);
  });

  it('refuses a versions file without its workflow', async () => {
    const runner = new CapturingRunner({ ...outputWith([]), workflows: [] });
    const versionsFile = `${WORKFLOWS}/order.versions.ts`;
    const files = { workflowFilePaths: [`${WORKFLOWS}/refund.ts`], workflowVersionsFilePaths: [versionsFile] };

    await expect(new ReadCloudDescriptor(runner).execute({ ...INPUT, ...files }))
      .rejects.toThrow('The cloud code cannot be pushed. The workflow file "dev/cloud/src/workflows/order.versions.ts" has no workflow; create "order.ts" beside it or delete the file.');
    await expect(new ReadCloudDescriptor(runner).execute({ ...INPUT, ...files, workflowFilePaths: [`${WORKFLOWS}/order.ts`] })).resolves.toMatchObject({ workflows: [] });
  });

  it('refuses a workflow with an agent step whose bound value an agent writes', async () => {
    const limits = [{ parameter: 'paymentId', form: 'fixed', operands: { value: { kind: 'bound', name: 'payment', allowAgentValue: false } } }] as const;
    const agentSteps = [{ name: 'refund', connectors: [{ connector: 'stripe', tool: 'refundPayment', limits }] }] as unknown as CloudDescriptorRunOutput['agentSteps'];
    const stateSchema = { type: 'object', properties: { payment: { type: 'string' } }, required: ['payment'] };
    const placed = { ...step('giveBack', 'walde-step-refund', { payment: { type: 'string' } }), kind: 'agent' } as WorkflowStepSource;
    const reader = new ReadCloudDescriptor(new CapturingRunner({ ...outputWith([]), agentSteps, workflows: [workflowOf('order', [placed], { stateSchema })] }));

    await expect(reader.execute(INPUT)).rejects.toThrow('takes the value "payment", which the agent step "giveBack" writes in the workflow "order"');
  });

  it('accepts a chat whose agent needs a bound value, and warns that people cannot open it', async () => {
    const limits = [{ parameter: 'paymentId', form: 'fixed', operands: { value: { kind: 'bound', name: 'payment', allowAgentValue: false } } }] as const;
    const agents = [{ name: 'support', connectors: [{ connector: 'stripe', tool: 'refundPayment', limits }] }] as unknown as CloudDescriptorRunOutput['agents'];
    const agentProfiles = [{ name: 'support-chat', agent: 'support', chat: { name: 'Support', description: 'Helps.', handle: 'support' } }] as unknown as CloudDescriptorRunOutput['agentProfiles'];
    const { warnings } = await new ReadCloudDescriptor(new CapturingRunner({ ...outputWith([]), agents, agentProfiles })).execute(INPUT);

    expect(warnings).toEqual([expect.stringContaining('do not offer the chat of the profile "support-chat"')]);
  });

  it('has no workflow when the project has none, or the runner predates them', async () => {
    expect((await new ReadCloudDescriptor(new CapturingRunner(outputWith([]))).execute(INPUT)).workflows).toEqual([]);
  });

  it('accepts a plain task without a trigger only when a workflow uses it', async () => {
    const steps = [step('digest', 'daily-digest')];

    expect((await readerOf([workflowOf('order', steps)]).execute(INPUT)).tasks).toMatchObject([{ name: 'daily-digest', triggers: [] }]);
    await expect(readerOf([workflowOf('order', steps)], [plainTask('daily-digest'), plainTask('on-order')]).execute(INPUT))
      .rejects.toThrow(`The task file "${TASKS_DIR}/on-order.ts" declares a task of kind "task" with no trigger;`);
  });

  it('accepts a job without a trigger although no workflow uses it yet', async () => {
    const job: CloudTaskDescriptor = { ...plainTask('export-orders'), runtime: { kind: 'job', size: 'm1.large', timeoutSeconds: 3600, diskGb: 20 } };

    expect((await readerOf([], [job]).execute(INPUT)).tasks).toMatchObject([{ name: 'export-orders', triggers: [] }]);
  });

  it.each(['callback', 'human'] as const)('accepts a %s step although no workflow uses it yet', async (kind) => {
    const quote: CloudTaskDescriptor = { ...plainTask('request-quote'), kind };

    expect((await readerOf([], [quote]).execute(INPUT)).tasks).toMatchObject([{ name: 'request-quote', kind, triggers: [] }]);
  });

  it('refuses an HTTP trigger on a plain task although a workflow uses it', async () => {
    const task = plainTask('daily-digest', [{ kind: 'http-api', routeName: 'daily-digest' }]);

    await expect(readerOf([workflowOf('order', [step('digest', 'daily-digest')])], [task]).execute(INPUT))
      .rejects.toThrow('declares a task of kind "task" with no trigger');
  });

  it('lists every problem of the first workflow that has any', async () => {
    const broken = (name: string): WorkflowSource => workflowOf(name, [step('digest', 'daily-digest'), { key: 'raw', kind: 'not-a-step' }], { rows: [] });
    const attempt = readerOf([broken('refund'), workflowOf('order', [step('digest', 'daily-digest')]), broken('invoice')]).execute(INPUT);

    await expect(attempt).rejects.toBeInstanceOf(WaldeConfigurationError);
    await expect(attempt).rejects.toThrow([
      'The cloud code cannot be pushed. The workflow file "dev/cloud/src/workflows/invoice.ts" has 3 problems:',
      '  - The step "raw" is not built with one of the methods of WaldeStep, such as WaldeStep.of(...).',
      '  - The step "digest" has no outgoing transition.',
      '  - The step "raw" has no outgoing transition.',
    ].join('\n'));
  });

  it('refuses two workflows that declare one WhatsApp command, and accepts two commands', async () => {
    const commanded = (name: string, ...commands: readonly string[]): WorkflowSource =>
      workflowOf(name, [step('digest', 'daily-digest')], { triggers: commands.map((id) => ({ kind: 'whatsapp', id })) });

    await expect(readerOf([commanded('refund', 'complaint', 'order'), commanded('order', 'order')]).execute(INPUT))
      .rejects.toThrow('The cloud code cannot be pushed. The workflows "order" and "refund" both declare the WhatsApp command "/order".');
    expect((await readerOf([commanded('refund', 'complaint'), commanded('order', 'order')]).execute(INPUT)).workflows.map(({ triggers }) => triggers))
      .toEqual([[{ id: 'order', kind: 'whatsapp' }], [{ id: 'complaint', kind: 'whatsapp' }]]);
  });

  it('refuses more workflows than a site may have before any module runs', async () => {
    const runner = new CapturingRunner(outputWith([]));
    const workflowFilePaths = Array.from({ length: 51 }, (_unused, index) => `${WORKFLOWS}/workflow-${index}.ts`);

    await expect(new ReadCloudDescriptor(runner).execute({ ...INPUT, workflowFilePaths }))
      .rejects.toThrow('The cloud code cannot be pushed. The project declares 51 workflows, exceeding the limit of 50.');
    expect(runner.inputs).toEqual([]);
  });
});

describe('ReadCloudDescriptor directories the SDK of the project cannot read', () => {
  it('warns about each, and holds the folders of the skills directory to no rule', async () => {
    const runner = new CapturingRunner({ ...outputWith([], []), unreadDirectories: ['tools', 'skills'] });
    const descriptor = await new ReadCloudDescriptor(runner).execute({
      ...INPUT,
      skillFolders: [{ path: '/shop/dev/cloud/src/skills/matching', filePaths: ['/shop/dev/cloud/src/skills/matching/score.ts'] }],
    });
    expect(descriptor.tools).toEqual([]);
    expect(descriptor.skills).toEqual([]);
    expect(descriptor.warnings).toEqual([
      'dev/cloud/src/tools was not read: the @walde.ai/sdk installed in dev/cloud does not support tools. If this folder declares tools, update the package and push again.',
      'dev/cloud/src/skills was not read: the @walde.ai/sdk installed in dev/cloud does not support skills. If this folder declares skills, update the package and push again.',
    ]);
  });

  it('leaves a versions file without its workflow alone in a workflows directory that was not read', async () => {
    const runner = new CapturingRunner({ ...outputWith([], []), unreadDirectories: ['workflows'] });
    const descriptor = await new ReadCloudDescriptor(runner).execute({ ...INPUT, workflowVersionsFilePaths: ['/shop/dev/cloud/src/workflows/order.versions.ts'] });

    expect(descriptor.workflows).toEqual([]);
    expect(descriptor.warnings).toEqual([
      'dev/cloud/src/workflows was not read: the @walde.ai/sdk installed in dev/cloud does not support workflows. If this folder declares workflows, update the package and push again.',
    ]);
  });
});

describe('ReadCloudDescriptor feeds', () => {
  const ANNOUNCEMENTS = { name: 'announcements', auth: PUBLIC_CLOUD_API_AUTH_RULE, parameters: false, check: 'none' as const, permissions: [] };
  const ORDER_STATUS = {
    name: 'order-status',
    auth: { mode: 'required' as const, branches: [{ pool: 'users', rule: 'signed-in' as const, values: [] }] },
    parameters: true,
    check: 'method' as const,
    permissions: [{ kind: 'store', name: 'leads', capabilities: ['read'] }],
  };
  const read = async (tasks: CloudTaskDescriptor[], feeds: CloudDescriptorRunOutput['feeds']) =>
    await new ReadCloudDescriptor(new CapturingRunner({ ...outputWith(tasks), feeds })).execute(INPUT);

  it('returns the feeds sorted by name, with their grants, and lets a task grant one', async () => {
    const task = apiTask('alpha-api', { permissions: [{ kind: 'feed', name: 'order-status', capabilities: ['publish'] }] });
    expect((await read([task], [ORDER_STATUS, ANNOUNCEMENTS])).feeds).toEqual([ANNOUNCEMENTS, ORDER_STATUS]);
  });

  it('answers no feeds when the runner predates them', async () => {
    expect((await read([], undefined)).feeds).toEqual([]);
  });

  it('refuses two feed files that name one feed', async () => {
    await expect(read([], [ANNOUNCEMENTS, ANNOUNCEMENTS])).rejects.toThrow(/Two feed files declare the feed "announcements"/);
  });

  it('refuses a grant of a feed or by a feed that the project does not define', async () => {
    await expect(read([apiTask('alpha-api', { permissions: [{ kind: 'feed', name: 'stock', capabilities: ['publish'] }] })], [ANNOUNCEMENTS]))
      .rejects.toThrow(/grants the feed "stock", which the feeds directory does not define/);
    await expect(read([], [{ ...ORDER_STATUS, permissions: [{ kind: 'store', name: 'orders', capabilities: ['read'] }] }]))
      .rejects.toThrow(/"dev\/cloud\/src\/feeds\/order-status\.ts" grants the store "orders"/);
  });

  it.each(['walde-chat-x', 'walde-step-x'])('refuses the task file %s, whose name belongs to the tasks of agents', async (name) => {
    await expect(new ReadCloudDescriptor(new CapturingRunner({
      stores: [], userPools: [], tasks: [apiTask(name)], taskFiles: { [name]: `/shop/dev/cloud/src/tasks/${name}.ts` }, userPoolFiles: {}, failures: [],
    })).execute({ ...INPUT, taskFilePaths: [] }))
      .rejects.toThrow(`dev/cloud/src/tasks/${name}.ts: task names that start with "walde-chat-" or "walde-step-" are reserved to the platform.`);
  });

  it('refuses a task file that takes the name of the gate, with and without feeds', async () => {
    const message = 'dev/cloud/src/tasks/walde-feed-gate.ts: the task name "walde-feed-gate" is reserved to the platform.';
    await expect(read([apiTask('walde-feed-gate')], [])).rejects.toThrow(message);
    await expect(read([apiTask('walde-feed-gate')], [ANNOUNCEMENTS])).rejects.toThrow(message);
  });
});
