import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { getActiveToolContextProvider } from '@/sdk/domain/ports/out/tool-context-provider';

import { createHandlerCloud } from './grant/handler-cloud-binding';
import type { WaldeGrantedCloud } from './grant/walde-cloud-types';
import type { WaldeAnyGrant } from './grant/walde-grant';
import { WaldeGrantSet } from './grant/walde-grant-set';
import type { WaldeModelCapability } from './model-capability';
import type { WaldeInputSchema } from './task-input';
import type { WaldeToolContext } from './tool-context';

const EMPTY_PERMISSIONS: readonly never[] = Object.freeze([]);
const NO_NEEDS: readonly never[] = Object.freeze([]);
const OPTIONAL_TOOL = 'optional-tool';

/**
 * The abstract base class of a tool: a function an agent can call. It says
 * what it does, what it takes, what it returns, and which data of the site it
 * may touch. The runtime checks what the model sends before `handler` runs,
 * and what `handler` returns before the model sees it.
 *
 * A tool is one file of `dev/cloud/src/tools`, and the model sees it under
 * the file's name with underscores. It has no trigger and no environment, so
 * it is not a `WaldeTask`: it runs inside the task of the agent that calls
 * it, and reads no variable and no secret.
 *
 * The class is browser-safe, as `WaldeTask` is.
 */
export abstract class WaldeTool<TInput, TOutput> {
  /** What the tool does and when to call it, 1 to 4,000 characters. The model reads it. */
  abstract readonly description: string;

  /** The schema of the input, a JSON object. The model reads its JSON Schema, field descriptions included. */
  abstract readonly inputSchema: WaldeInputSchema<TInput>;

  /** The schema of the value the model receives, any JSON value. */
  abstract readonly outputSchema: WaldeInputSchema<TOutput>;

  /** The resource grants the handler uses, as on a task. Defaults to none. */
  readonly permissions: readonly WaldeAnyGrant[] = EMPTY_PERMISSIONS;

  /**
   * What the model must be able to perceive to use the tool:
   * `[WaldeModel.IMAGES]`. Defaults to nothing, which is right for a tool that
   * reads a picture itself, because its answer is text for any model. A need is
   * for a tool whose answer helps only a model that sees, such as the id of a
   * photo that the agent opens next.
   */
  readonly needs: readonly WaldeModelCapability[] = NO_NEEDS;

  /**
   * The tool as an agent lists it that can do without it: on a model that
   * lacks what the tool needs, the agent runs without the tool. A tool listed
   * by its class is required, and such a push is refused.
   */
  static optional(this: WaldeToolClass): WaldeOptionalTool {
    return Object.freeze({ kind: OPTIONAL_TOOL, toolClass: this });
  }

  /** Runs once per call, with the input `inputSchema` parsed. */
  abstract handler(input: TInput): Promise<TOutput>;

  /** The cloud client of this tool, typed from its own `permissions` as `WaldeTask.cloud()` is from a task's. */
  cloud<TGrants extends readonly WaldeAnyGrant[]>(
    this: { readonly permissions: TGrants },
  ): WaldeGrantedCloud<TGrants[number]> {
    const grantSet = WaldeGrantSet.fromPermissions(this.permissions, this.constructor.name);
    return createHandlerCloud(grantSet) as unknown as WaldeGrantedCloud<TGrants[number]>;
  }

  /** The logger, the stop signal, and the run of the call in progress. Reading it outside a call throws. */
  protected get context(): WaldeToolContext {
    const current = getActiveToolContextProvider().current();
    if (current === undefined) {
      throw new WaldeConfigurationError(
        `Tool ${this.constructor.name} read this.context outside of a run. The context exists only while the tool runtime runs handler(input).`,
        { tool: this.constructor.name },
      );
    }
    return current;
  }
}

/** A tool of any input and output, as code that handles every tool accepts it. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type WaldeAnyTool = WaldeTool<any, any>;

/** The class of a concrete tool, which the platform creates without arguments. */
export type WaldeToolClass = new () => WaldeAnyTool;

/** A tool that an agent can do without, as `<Tool>.optional()` answers it. */
export type WaldeOptionalTool = { readonly kind: typeof OPTIONAL_TOOL; readonly toolClass: WaldeToolClass };

export function isWaldeOptionalTool(value: unknown): value is WaldeOptionalTool {
  return typeof value === 'object' && value !== null
    && (value as { readonly kind?: unknown }).kind === OPTIONAL_TOOL
    && isWaldeToolClass((value as { readonly toolClass?: unknown }).toolClass);
}

/** Whether a value is a class that extends `WaldeTool`. */
export function isWaldeToolClass(value: unknown): value is WaldeToolClass {
  return typeof value === 'function'
    && (value as { prototype?: unknown }).prototype instanceof WaldeTool;
}
