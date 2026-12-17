import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { WaldeApi } from '@/sdk/domain/entities/api';
import { WaldeEnv } from '@/sdk/domain/entities/environment';
import { WaldeStore } from '@/sdk/domain/entities/store';
import { PUBLIC_CLOUD_API_AUTH_RULE } from '@/sdk/domain/entities/cloud-api-auth-rule';
import { WaldeTask } from '@/sdk/domain/entities/task';
import { WaldeInput } from '@/sdk/domain/entities/task-input';
import { TRIGGER_BRAND, WaldeTrigger } from '@/sdk/domain/entities/task-trigger';
import type { WaldeTrigger as WaldeTriggerDescriptor } from '@/sdk/domain/entities/task-trigger';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { readTaskDescriptor } from '../cloud/read-task-descriptor';

/**
 * `readTaskDescriptor` is what the push's generated entry calls inside its
 * child process for every task file: one read of every member the descriptor
 * carries, validated with the rules of the authoring surface.
 */

const TASKS_DIR = '/project/dev/cloud/src/tasks';
const APIS_DIR = '/project/dev/cloud/src/apis';

class LeadsStore extends WaldeStore {
  static readonly partitionKey = 'email';
}

class ContactForm extends WaldeApi<{ email: string }, { received: boolean }> {
  readonly inputSchema = WaldeInput.none();
  readonly permissions = [LeadsStore.grant().write()];
  readonly environment = {
    CRM_BASE_URL: WaldeEnv.variable({ schema: WaldeInput.none() as never }),
    CRM_API_TOKEN: WaldeEnv.secret(),
  };

  async handler(): Promise<{ received: boolean }> {
    return { received: true };
  }
}

/** An API exported under another name than its file's, as a legacy directory may hold. */
class UnderAnotherName extends WaldeApi<undefined, void> {
  readonly inputSchema = WaldeInput.none();

  async handler(): Promise<void> {}
}

class PlainTask extends WaldeTask {
  readonly inputSchema = WaldeInput.none();
  readonly triggers: readonly WaldeTriggerDescriptor<'http-api'>[] = [];

  async handler(): Promise<void> {}
}

/** A duck-typed handler of the legacy directory: it extends nothing and carries no kind and no triggers. */
class DuckTyped {
  readonly inputSchema = WaldeInput.none();
  readonly permissions = [LeadsStore.grant().read()];

  async handler(): Promise<void> {}
}

const fileOf = (directory: string, name: string): string => path.join(directory, `${name}.ts`);

describe('readTaskDescriptor', () => {
  let rootDir: string;

  beforeEach(() => {
    rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-read-task-descriptor-'));
  });

  afterEach(() => {
    fs.rmSync(rootDir, { recursive: true, force: true });
  });

  it('refuses an HTTP task whose route API Gateway reserves, declared or implied by the legacy directory, and reads a plain task of that name (#1763)', () => {
    for (const name of ['ping', 'sping']) {
      expect(() => readTaskDescriptor(new ContactForm(), { filePath: fileOf(TASKS_DIR, name), sourceKind: 'tasks', authPools: null }))
        .toThrow(WaldeConfigurationError);
      expect(() => readTaskDescriptor(new DuckTyped(), { filePath: fileOf(APIS_DIR, name), sourceKind: 'apis', authPools: null }))
        .toThrow(/reserved: API Gateway answers \/(s)?ping itself/);
    }
    // A task with no HTTP trigger has no route to shadow.
    expect(readTaskDescriptor(new PlainTask(), { filePath: fileOf(TASKS_DIR, 'ping'), sourceKind: 'tasks', authPools: null }).triggers).toEqual([]);
  });

  it('reads an API task of the tasks directory: its name from the file, its kind, its HTTP trigger and route, its permissions, its auth rule and its environment', () => {
    const descriptor = readTaskDescriptor(new ContactForm(), { filePath: fileOf(TASKS_DIR, 'contact-form'), sourceKind: 'tasks', authPools: null });

    expect(descriptor).toEqual({
      name: 'contact-form',
      kind: 'api',
      triggers: [{ kind: 'http-api', routeName: 'contact-form' }],
      permissions: [{ kind: 'store', name: 'leads', capabilities: ['write'] }],
      auth: PUBLIC_CLOUD_API_AUTH_RULE,
      environment: [
        { name: 'CRM_API_TOKEN', kind: 'secret', required: true },
        { name: 'CRM_BASE_URL', kind: 'variable', required: true },
      ],
    });
    expect(Object.isFrozen(descriptor)).toBe(true);
    expect(Object.isFrozen(descriptor.triggers[0])).toBe(true);
    expect(Object.isFrozen(descriptor.permissions)).toBe(true);
  });

  it('names the route after the file, whatever the class is called', () => {
    const descriptor = readTaskDescriptor(new UnderAnotherName(), { filePath: fileOf(TASKS_DIR, 'status-api'), sourceKind: 'tasks', authPools: null });

    expect(descriptor.name).toBe('status-api');
    expect(descriptor.triggers).toEqual([{ kind: 'http-api', routeName: 'status-api' }]);
  });

  it('reads an API task of the legacy directory exactly as one of the tasks directory', () => {
    const descriptor = readTaskDescriptor(new ContactForm(), { filePath: fileOf(APIS_DIR, 'contact-form'), sourceKind: 'apis', authPools: null });

    expect(descriptor).toEqual(readTaskDescriptor(new ContactForm(), { filePath: fileOf(TASKS_DIR, 'contact-form'), sourceKind: 'tasks', authPools: null }));
  });

  it('reads a duck-typed handler of the legacy directory as an API reached over HTTP, with no triggers member at all', () => {
    const descriptor = readTaskDescriptor(new DuckTyped(), { filePath: fileOf(APIS_DIR, 'status-api'), sourceKind: 'apis', authPools: null });

    expect(descriptor).toEqual({
      name: 'status-api',
      kind: 'api',
      triggers: [{ kind: 'http-api', routeName: 'status-api' }],
      permissions: [{ kind: 'store', name: 'leads', capabilities: ['read'] }],
      auth: PUBLIC_CLOUD_API_AUTH_RULE,
      environment: [],
    });
  });

  it('reads a plain WaldeTask as kind task with the triggers it declares — none here', () => {
    const descriptor = readTaskDescriptor(new PlainTask(), { filePath: fileOf(TASKS_DIR, 'daily-digest'), sourceKind: 'tasks', authPools: null });

    expect(descriptor).toMatchObject({ name: 'daily-digest', kind: 'task', triggers: [] });
  });

  it('reads a class of the tasks directory that declares no kind as a plain task, never as an API', () => {
    const descriptor = readTaskDescriptor(new DuckTyped(), { filePath: fileOf(TASKS_DIR, 'duck'), sourceKind: 'tasks', authPools: null });

    expect(descriptor).toMatchObject({ kind: 'task', triggers: [] });
  });

  it('keeps a trigger of another kind the instance declares, as data, for the push to judge', () => {
    class Scheduled extends WaldeTask<undefined, void> {
      readonly inputSchema = WaldeInput.none();
      readonly triggers = [{ [TRIGGER_BRAND]: true, kind: 'test-schedule', at: '08:00' } satisfies WaldeTriggerDescriptor<'test-schedule'>];

      async handler(): Promise<void> {}
    }

    const descriptor = readTaskDescriptor(new Scheduled(), { filePath: fileOf(TASKS_DIR, 'digest'), sourceKind: 'tasks', authPools: null });

    expect(descriptor.triggers).toEqual([{ kind: 'test-schedule' }]);
  });

  it('refuses a hand-written trigger literal that no WaldeTrigger factory created, naming the file', () => {
    class HandWritten extends WaldeTask<undefined, void> {
      readonly inputSchema = WaldeInput.none();
      // The deploy path never type-checks user code: this is what esbuild would bundle.
      readonly triggers = [{ kind: 'http-api' }] as unknown as readonly WaldeTriggerDescriptor<'http-api'>[];

      async handler(): Promise<void> {}
    }

    expect(() => readTaskDescriptor(new HandWritten(), { filePath: fileOf(TASKS_DIR, 'hand-written'), sourceKind: 'tasks', authPools: null }))
      .toThrow(WaldeConfigurationError);
    expect(() => readTaskDescriptor(new HandWritten(), { filePath: fileOf(TASKS_DIR, 'hand-written'), sourceKind: 'tasks', authPools: null }))
      .toThrow(/tasks\/hand-written\.ts/);
    expect(() => readTaskDescriptor(new HandWritten(), { filePath: fileOf(TASKS_DIR, 'hand-written'), sourceKind: 'tasks', authPools: null }))
      .toThrow(/WaldeTrigger\.httpApi\(\)/);
  });

  it('refuses a triggers member that is not an array, naming the file', () => {
    class NotAnArray extends WaldeTask<undefined, void> {
      readonly inputSchema = WaldeInput.none();
      readonly triggers = WaldeTrigger.httpApi() as unknown as readonly WaldeTriggerDescriptor<'http-api'>[];

      async handler(): Promise<void> {}
    }

    expect(() => readTaskDescriptor(new NotAnArray(), { filePath: fileOf(TASKS_DIR, 'not-an-array'), sourceKind: 'tasks', authPools: null }))
      .toThrow(/"triggers" member that is not an array/);
  });

  it('refuses a source kind it does not know', () => {
    expect(() => readTaskDescriptor(new DuckTyped(), { filePath: fileOf(TASKS_DIR, 'x'), sourceKind: 'elsewhere' as never, authPools: null }))
      .toThrow(/Unknown task source kind/);
  });

  it('reads a plain task as public whatever pools the project declares: no caller reaches it over HTTP', () => {
    const descriptor = readTaskDescriptor(new PlainTask(), { filePath: fileOf(TASKS_DIR, 'daily-digest'), sourceKind: 'tasks', authPools: [] });

    expect(descriptor.auth).toEqual(PUBLIC_CLOUD_API_AUTH_RULE);
  });
});
