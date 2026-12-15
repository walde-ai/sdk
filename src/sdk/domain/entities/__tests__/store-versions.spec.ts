import { describe, expect, it } from 'vitest';

import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { WaldeStore } from '../store';
import { WaldeStoreVersion } from '../store-version';

/**
 * A structural stand-in for a zod schema: the shape the SDK reads, with no
 * zod in the SDK's own dependency tree. It accepts every input unchanged.
 */
function acceptingSchema(): { safeParse(input: unknown): { success: boolean; data?: unknown } } {
  return Object.freeze({
    safeParse: (input: unknown): { success: boolean; data?: unknown } => ({ success: true, data: input }),
  });
}

class Current extends WaldeStoreVersion {
  static readonly schemaVersion = '2026-12-05';
  static readonly schema = acceptingSchema();
}

class Previous extends WaldeStoreVersion {
  static readonly schemaVersion = '2026-11-01';
  static readonly schema = acceptingSchema();
  static upgrade(document: unknown): unknown {
    return document;
  }
}

class Oldest extends WaldeStoreVersion {
  static readonly schemaVersion = '2026-10-01';
  static readonly schema = acceptingSchema();
  static upgrade(document: unknown): unknown {
    return document;
  }
}

describe('WaldeStore.versions at run time', () => {
  it('returns the list it receives, latest first, frozen', () => {
    const versions = WaldeStore.versions(Current, Previous, Oldest);
    expect(versions).toEqual([Current, Previous, Oldest]);
    expect(Object.isFrozen(versions)).toBe(true);
    expect(versions[0]).toBe(Current);
  });

  it('accepts a single version, the current one', () => {
    const versions = WaldeStore.versions(Current);
    expect(versions).toEqual([Current]);
  });

  it('refuses an empty list', () => {
    const attempt = (): unknown => WaldeStore.versions();
    expect(attempt).toThrow(WaldeConfigurationError);
    expect(attempt).toThrow(/at least one version/);
  });

  it('refuses a duplicate schemaVersion', () => {
    class Twin extends WaldeStoreVersion {
      static readonly schemaVersion = '2026-12-05';
      static readonly schema = acceptingSchema();
      static upgrade(document: unknown): unknown {
        return document;
      }
    }
    const attempt = (): unknown => WaldeStore.versions(Current, Twin);
    expect(attempt).toThrow(/2026-12-05/);
    expect(attempt).toThrow(/unique/);
  });

  it('refuses a version without a usable schema', () => {
    class NoSchema extends WaldeStoreVersion {
      static readonly schemaVersion = '2026-11-01';
      static upgrade(document: unknown): unknown {
        return document;
      }
    }
    const attempt = (): unknown => WaldeStore.versions(Current, NoSchema);
    expect(attempt).toThrow(/safeParse/);
  });

  it('refuses an empty or oversized schemaVersion', () => {
    class Empty extends WaldeStoreVersion {
      static readonly schemaVersion = '';
      static readonly schema = acceptingSchema();
    }
    class Oversized extends WaldeStoreVersion {
      static readonly schemaVersion = 'x'.repeat(65);
      static readonly schema = acceptingSchema();
    }
    expect((): unknown => WaldeStore.versions(Empty)).toThrow(/schemaVersion/);
    expect((): unknown => WaldeStore.versions(Oversized)).toThrow(/schemaVersion/);
  });

  it('refuses an upgrade on the first class and accepts none on it', () => {
    class UpgradingCurrent extends WaldeStoreVersion {
      static readonly schemaVersion = '2026-12-05';
      static readonly schema = acceptingSchema();
      static upgrade(document: unknown): unknown {
        return document;
      }
    }
    expect((): unknown => WaldeStore.versions(UpgradingCurrent)).toThrow(/upgrade/);
    // The valid chain does not throw.
    expect(WaldeStore.versions(Current, Previous, Oldest).length).toBe(3);
  });

  it('refuses a missing upgrade on every class after the first', () => {
    class Bare extends WaldeStoreVersion {
      static readonly schemaVersion = '2026-10-01';
      static readonly schema = acceptingSchema();
    }
    expect((): unknown => WaldeStore.versions(Current, Bare)).toThrow(/upgrade/);
  });

  it('refuses a class that does not extend WaldeStoreVersion', () => {
    class Impostor {
      static readonly schemaVersion = '2026-11-01';
      static readonly schema = acceptingSchema();
      static upgrade(document: unknown): unknown {
        return document;
      }
    }
    const attempt = (): unknown => WaldeStore.versions(Current, Impostor as unknown as typeof Previous);
    expect(attempt).toThrow(/WaldeStoreVersion/);
  });

  it('refuses the base class itself as a version', () => {
    const attempt = (): unknown => WaldeStore.versions(WaldeStoreVersion);
    expect(attempt).toThrow(/WaldeStoreVersion/);
  });
});
