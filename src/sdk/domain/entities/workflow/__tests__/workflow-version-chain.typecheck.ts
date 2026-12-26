/**
 * Compile-time pins of the version classes of a workflow, checked by
 * `npm run test:types` and never executed.
 */
import { z } from 'zod';

import type { WaldeTransition } from '../walde-transition';
import { WaldeWorkflow } from '../walde-workflow';
import { WaldeWorkflowVersion, type WaldeWorkflowVersionState } from '../walde-workflow-version';

const StateV3Schema = z.object({ message: z.string(), unavailable: z.array(z.string()), pickupAt: z.string().default('17:00') });
type StateV3 = z.infer<typeof StateV3Schema>;
const StateV2Schema = z.object({ message: z.string(), unavailable: z.array(z.string()) });
type StateV2 = z.infer<typeof StateV2Schema>;
const StateV1Schema = z.object({ message: z.string() });
type StateV1 = z.infer<typeof StateV1Schema>;

class FlowV3 extends WaldeWorkflowVersion {
  static readonly version = '2026-12-21';
  static readonly stateSchema = StateV3Schema;
}

class FlowV2 extends WaldeWorkflowVersion {
  static readonly version = '2026-12-10';
  static readonly stateSchema = StateV2Schema;
  static readonly renamedSteps = { notifyOwner: 'escalateFailure' };
  static upgrade(state: StateV2): StateV3 {
    return { ...state, pickupAt: '18:00' };
  }
}

class FlowV1 extends WaldeWorkflowVersion {
  static readonly version = '2026-12-01';
  static readonly stateSchema = StateV1Schema;
  static upgrade(state: StateV1): StateV2 {
    return { ...state, unavailable: [] };
  }
}

class WithoutUpgrade extends WaldeWorkflowVersion {
  static readonly version = '2026-11-01';
  static readonly stateSchema = StateV1Schema;
}

class WithoutResult extends WaldeWorkflowVersion {
  static readonly version = '2026-10-01';
  static readonly stateSchema = StateV1Schema;
  static upgrade(state: StateV1): { readonly text: string } {
    return { text: state.message };
  }
}

class WithPromise extends WaldeWorkflowVersion {
  static readonly version = '2026-09-01';
  static readonly stateSchema = StateV1Schema;
  static async upgrade(state: StateV1): Promise<StateV2> {
    return { ...state, unavailable: [] };
  }
}

// --- A workflow declares its chain in place of the state schema ----------------

class HandleRequestWorkflow extends WaldeWorkflow<StateV3> {
  static readonly versions = WaldeWorkflow.versions(FlowV3, FlowV2, FlowV1);
  static readonly upgradePolicy = WaldeWorkflow.UPGRADE_BY_NAME;

  readonly steps = {};

  transitions(): readonly WaldeTransition<StateV3>[] {
    return [];
  }
}

const chain = WaldeWorkflow.versions(FlowV3, FlowV2, FlowV1);
const newest: typeof FlowV3 = chain[0];
const oldest: typeof FlowV1 = HandleRequestWorkflow.versions[2];
const single: typeof FlowV3 = WaldeWorkflow.versions(FlowV3)[0];
const state: WaldeWorkflowVersionState<typeof FlowV3> = { message: 'Two boxes', unavailable: [], pickupAt: '17:00' };

// --- What no chain can be ------------------------------------------------------

// @ts-expect-error an older class has an upgrade
const missingUpgrade = WaldeWorkflow.versions(FlowV3, WithoutUpgrade);
// @ts-expect-error an upgrade returns the state of the class above
const wrongResult = WaldeWorkflow.versions(FlowV3, WithoutResult);
// @ts-expect-error an upgrade returns the state and no promise
const promised = WaldeWorkflow.versions(FlowV3, FlowV2, WithPromise);
// @ts-expect-error the classes are in order, the newest first
const wrongOrder = WaldeWorkflow.versions(FlowV1, FlowV2);
// @ts-expect-error a version class has a state schema
const wrongClass = WaldeWorkflow.versions(class Other {});

export const pins = [HandleRequestWorkflow, newest, oldest, single, state, missingUpgrade, wrongResult, promised, wrongOrder, wrongClass];
