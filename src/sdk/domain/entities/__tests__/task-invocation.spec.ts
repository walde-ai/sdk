import { describe, expect, it } from 'vitest';

import { WaldeApi } from '../api';
import { WaldeInput } from '../task-input';
import { TRIGGER_BRAND, TRIGGER_PAYLOAD, WaldeTrigger } from '../task-trigger';

/**
 * The trigger sources a Task may be started by (spec
 * `issues/2026-12-15-scheduled-event-triggers`, part 1). Their shapes are
 * types, pinned in task-trigger.typecheck.ts; what runs is the descriptor
 * an `api` task seals, which must stay the HTTP request alone.
 */
describe('the trigger sources', () => {
  it('seals an API to the HTTP request: one http-api trigger, whose payload is never and which carries no input', () => {
    class Echo extends WaldeApi {
      readonly inputSchema = WaldeInput.none();

      async handler(): Promise<void> {}
    }
    const triggers = new Echo().triggers;

    expect(triggers).toHaveLength(1);
    expect(triggers[0].kind).toBe('http-api');
    expect((triggers[0] as unknown as Record<PropertyKey, unknown>)[TRIGGER_BRAND]).toBe(true);
    expect(TRIGGER_PAYLOAD in (triggers[0] as unknown as object)).toBe(false);
    expect('input' in (triggers[0] as unknown as object)).toBe(false);
  });

  it('hands back the same frozen descriptor shape on every API', () => {
    class A extends WaldeApi {
      readonly inputSchema = WaldeInput.none();
      async handler(): Promise<void> {}
    }
    class B extends WaldeApi {
      readonly inputSchema = WaldeInput.none();
      async handler(): Promise<void> {}
    }

    expect(new A().triggers).toEqual(new B().triggers);
    expect(new A().triggers[0]).toEqual(WaldeTrigger.httpApi());
  });
});
