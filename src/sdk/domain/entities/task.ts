import { none, some } from '@/std';

import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { getActiveConfigurationSource } from '@/sdk/domain/ports/out/configuration-source';
import { getActiveTaskContextProvider } from '@/sdk/domain/ports/out/task-context-provider';
import { formatIssueList } from './input-issues';
import {
  type EnvironmentDeclarationEntry,
  type WaldeEnvironment,
  readRuntimeEnvironmentEntries,
} from './environment';
import type { TaskContext, TaskKind } from './task-context';
import type { WaldeInputSchema } from './task-input';
import type { BaseTriggerSource, TaskTriggerSource } from './task-invocation';
import type { WaldeTaskRuntime } from './task-runtime-declaration';
import type { TaskTrigger } from './task-trigger';
import { createHandlerCloud } from './grant/handler-cloud-binding';
import type { WaldeGrantedCloud } from './grant/walde-cloud-types';
import type { WaldeAnyGrant } from './grant/walde-grant';
import { WaldeGrantSet } from './grant/walde-grant-set';

const EMPTY_PERMISSIONS: readonly never[] = Object.freeze([]);

const EMPTY_ENVIRONMENT: Readonly<Record<never, EnvironmentDeclarationEntry>> = Object.freeze({});

/** What the runtime reads of a task instance, duck-typed: the deploy path never type-checks user code. */
interface TaskInstanceMembers {
  readonly taskKind?: unknown;
  readonly environment?: unknown;
}

/**
 * The label a configuration error names a task by: its kind decides the
 * noun, so an API keeps the wording its developers know.
 */
function labelOf(kind: TaskKind, name: string): string {
  if (kind === 'api') {
    return `Cloud API handler ${name}`;
  }
  if (kind === 'task') {
    return `Task ${name}`;
  }
  throw new Error(`Unknown task kind: ${String(kind)}`);
}

/**
 * The abstract base class of every executable unit of backend work: a
 * well-defined input, an output, the context it runs in, and the triggers
 * that start it.
 *
 * A concrete Task declares three members: `inputSchema`, which the platform
 * validates every input against before `handler` runs; `triggers`, the
 * conditions that start it; and `handler`. Resource declarations —
 * `permissions` and `environment` — default to nothing, so a Task that needs
 * none declares neither.
 *
 * `TInput` and `TOutput` default to a payload-less Task. `TSource` is the
 * union of trigger sources a Task may be started by; the production union is
 * closed, and `WaldeApi` narrows it to the HTTP request. A source may carry
 * an input, typed, and each of the Task's triggers must then deliver the
 * input its source declares, or the Task's input when the source declares
 * none: `triggers` is tied to the sources by `TaskTrigger`, and the handler
 * reads the delivered input on `this.context.event.source.input`, narrowed
 * with the source by its `kind`.
 *
 * The class is browser-safe: it imports nothing from the infrastructure, so
 * frontend code can name a Task's types. It never starts a Task itself; that
 * is the runtime's job.
 */
export abstract class WaldeTask<
  TInput = undefined,
  TOutput = void,
  TSource extends BaseTriggerSource<string, TInput> = TaskTriggerSource,
> {
  /** The specialization of the Task: `task` here, `api` on `WaldeApi`. */
  readonly taskKind: TaskKind = 'task';

  /**
   * The schema every input is validated against before `handler` runs. It is
   * abstract, so a Task cannot compile without one; a Task that takes no
   * payload declares `WaldeInput.none()`.
   */
  abstract readonly inputSchema: WaldeInputSchema<TInput>;

  /**
   * The conditions that start the Task, each created by a `WaldeTrigger`
   * factory. Kept separate from the handler, so one Task can answer several
   * triggers and a trigger can be added without a new subclass. Each must be
   * of a kind one of the Task's sources names and deliver that source's
   * input, which the compiler checks (`TaskTrigger`).
   */
  abstract readonly triggers: readonly TaskTrigger<TSource, TInput>[];

  /** Runs once per invocation, with the input `inputSchema` accepted. */
  abstract handler(input: TInput): Promise<TOutput>;

  /**
   * Where the Task runs, created by a `WaldeRuntime` factory: its memory and
   * the longest one run may take. A Task that declares none runs in a Lambda
   * of its own with 512 MB and 30 seconds, as with `WaldeRuntime.dedicated()`.
   */
  readonly runtime?: WaldeTaskRuntime;

  /**
   * The resource grants the Task declares (for example
   * `[LeadsStore.grant().read().write()]`). The base class defaults it to a
   * frozen empty array, so every Task that touches no granted resource
   * declares nothing. The push carries the grants to the platform, which
   * gives the Task's Lambda exactly that access, and `this.cloud()` derives
   * its type from this array so an ungranted operation is a compile error.
   */
  readonly permissions: readonly WaldeAnyGrant[] = EMPTY_PERMISSIONS;

  /**
   * The variables and secrets the Task reads, declared with
   * `WaldeEnv.variable(...)` and `WaldeEnv.secret()`. Defaults to a frozen
   * empty object so existing tasks compile unchanged.
   */
  readonly environment: Readonly<Record<never, EnvironmentDeclarationEntry>> = EMPTY_ENVIRONMENT;

  private resolvedEnvironmentAccessor: (Record<string, unknown> & (() => Record<string, unknown>)) | null = null;

  /**
   * Returns a Task-scoped cloud client typed from this Task's
   * `readonly permissions` declaration. Only resources and capabilities
   * covered by a grant compile and pass the runtime guard.
   */
  cloud<TGrants extends readonly WaldeAnyGrant[]>(
    this: { readonly permissions: TGrants },
  ): WaldeGrantedCloud<TGrants[number]> {
    const handlerName = this.constructor?.name ?? 'WaldeTask';
    const grantSet = WaldeGrantSet.fromPermissions(this.permissions, handlerName);
    return createHandlerCloud(grantSet) as unknown as WaldeGrantedCloud<TGrants[number]>;
  }

  /**
   * Typed synchronous configuration accessor for this Task's declared
   * `environment`. Supports both property access (`this.env.NAME`) and a
   * zero-argument call (`this.env()`) returning a frozen record of all
   * declared values.
   */
  get env(): WaldeEnvironment<this['environment']> {
    if (this.resolvedEnvironmentAccessor === null) {
      const entries = readRuntimeEnvironmentEntries(this);
      const secretEntry = entries.find((entry) => entry.declaration.kind === 'secret');
      if (secretEntry !== undefined) {
        throw new WaldeConfigurationError(
          `${this.label()} declares secret "${secretEntry.name}". Await loadEnvironment() before reading this.env.`,
          { task: this.name(), name: secretEntry.name },
        );
      }
      this.resolvedEnvironmentAccessor = this.buildEnvironmentAccessor(entries);
    }
    return this.resolvedEnvironmentAccessor as unknown as WaldeEnvironment<this['environment']>;
  }

  /**
   * Loads any site secret keys the declared secrets need, validates every
   * declared entry (presence and variable schemas), and caches the frozen
   * callable accessor for `this.env`.
   *
   * The runtime calls it before `handler(input)` runs.
   */
  async loadEnvironment(): Promise<void> {
    if (this.resolvedEnvironmentAccessor !== null) {
      return;
    }
    const entries = readRuntimeEnvironmentEntries(this);
    if (entries.length === 0) {
      this.resolvedEnvironmentAccessor = this.buildFrozenCallableRecord({});
      return;
    }

    const hasSecret = entries.some((entry) => entry.declaration.kind === 'secret');
    if (hasSecret) {
      await getActiveConfigurationSource().loadSiteKeys();
    }

    this.resolvedEnvironmentAccessor = this.buildEnvironmentAccessor(entries);
  }

  /**
   * The context of the invocation in progress: its execution, the event that
   * caused it, the logger, and the outbound cloud surface. Bound per
   * invocation by the runtime; reading it outside one is a configuration
   * error, because nothing identifies an execution that is not running.
   */
  protected get context(): TaskContext<TSource> {
    const current = getActiveTaskContextProvider().current();
    if (current === undefined) {
      throw new WaldeConfigurationError(
        `${this.label()} read this.context outside of an invocation. The context exists only while the Task runtime runs handler(input).`,
        { task: this.name() },
      );
    }
    // The provider stores contexts of every trigger kind behind one erased
    // type; the runtime that bound this one was built for `TSource`.
    return current as TaskContext<TSource>;
  }

  private name(): string {
    return this.constructor?.name ?? 'WaldeTask';
  }

  private label(): string {
    return labelOf(this.kindOf(), this.name());
  }

  /**
   * The kind of this Task as the instance declares it. The deploy path is
   * duck-typed, so a class that never extended `WaldeTask` carries no member
   * and reads as a plain task.
   */
  private kindOf(): TaskKind {
    const declared = (this as unknown as TaskInstanceMembers).taskKind;
    if (declared === 'api' || declared === 'task') {
      return declared;
    }
    return 'task';
  }

  private buildEnvironmentAccessor(
    entries: ReadonlyArray<{ readonly name: string; readonly declaration: EnvironmentDeclarationEntry }>,
  ): Record<string, unknown> & (() => Record<string, unknown>) {
    if (entries.length === 0) {
      return this.buildFrozenCallableRecord({});
    }

    const source = getActiveConfigurationSource();
    const values: Record<string, unknown> = {};

    for (const { name, declaration } of entries) {
      const raw = declaration.kind === 'secret'
        ? source.readSecret(name)
        : source.readVariable(name);

      if (raw.isNone()) {
        if (declaration.required) {
          const where = source.localFilePath !== undefined
            ? `Add ${name}=... to ${source.localFilePath} (or export it in your shell).`
            : `Set it under Environment in Settings in the hub, or run: walde env set ${name}`;
          throw new WaldeConfigurationError(
            `${this.label()} requires configuration "${name}", which has no value. ${where}`,
            { task: this.name(), name },
          );
        }
        values[name] = none();
        continue;
      }

      if (declaration.kind === 'variable' && declaration.schema !== undefined) {
        const parsed = declaration.schema.safeParse(raw.value);
        if (!parsed.success) {
          const issues = parsed.error?.issues ?? [];
          throw new WaldeConfigurationError(
            `${this.label()} configuration "${name}" failed validation: ${formatIssueList(issues)}`,
            { task: this.name(), name },
          );
        }
        values[name] = declaration.required ? parsed.data : some(parsed.data);
      } else {
        values[name] = declaration.required ? raw.value : some(raw.value);
      }
    }

    return this.buildFrozenCallableRecord(values);
  }

  private buildFrozenCallableRecord(
    values: Record<string, unknown>,
  ): Record<string, unknown> & (() => Record<string, unknown>) {
    const snapshot = Object.freeze({ ...values });
    const accessor = (): Record<string, unknown> => Object.freeze({ ...snapshot });
    for (const [key, value] of Object.entries(snapshot)) {
      Object.defineProperty(accessor, key, {
        value,
        enumerable: true,
        writable: false,
        configurable: false,
      });
    }
    return Object.freeze(accessor) as unknown as Record<string, unknown> & (() => Record<string, unknown>);
  }
}
