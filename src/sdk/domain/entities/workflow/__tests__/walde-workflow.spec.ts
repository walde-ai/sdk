import { describe, expect, it } from 'vitest';

import type { WaldeTransition } from '../walde-transition';
import { WaldeWorkflow, isWaldeWorkflowClass } from '../walde-workflow';

class EmptyWorkflow extends WaldeWorkflow<object> {
  readonly steps = {};

  transitions(): readonly WaldeTransition<object>[] {
    return [];
  }
}

describe('WaldeWorkflow', () => {
  it('is pinned unless the workflow says otherwise, and has no state schema of its own', () => {
    expect(WaldeWorkflow.PINNED).toBe('PINNED');
    expect(WaldeWorkflow.UPGRADE_BY_NAME).toBe('UPGRADE_BY_NAME');
    expect(EmptyWorkflow.upgradePolicy).toBe('PINNED');
    expect(EmptyWorkflow.stateSchema).toBeUndefined();
  });

  it('is recognized by its class', () => {
    expect(isWaldeWorkflowClass(EmptyWorkflow)).toBe(true);
    expect(isWaldeWorkflowClass(WaldeWorkflow)).toBe(false);
    expect(isWaldeWorkflowClass(class Other {})).toBe(false);
    expect(isWaldeWorkflowClass(new EmptyWorkflow())).toBe(false);
    expect(isWaldeWorkflowClass(undefined)).toBe(false);
  });
});
