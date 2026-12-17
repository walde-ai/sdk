import { describe, expect, it } from 'vitest';

import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { WaldeApi } from '../api';
import { WaldePreset } from '../preset';
import {
  PresetDefinitionReader,
  collectProjectUserPools,
  presetApiClass,
  readPresetModule,
} from '../preset-definition-reader';
import { WaldeStore } from '../store';
import { WaldeInput } from '../task-input';
import { WaldeUserPool } from '../user-pool';

class SubscribersStore extends WaldeStore {}
class SubscribersUserPool extends WaldeUserPool {}

class SubscribeApi extends WaldeApi<undefined, void> {
  readonly inputSchema = WaldeInput.none();
  async handler(): Promise<void> {}
}

class UnsubscribeApi extends WaldeApi<undefined, void> {
  readonly inputSchema = WaldeInput.none();
  async handler(): Promise<void> {}
}

class Newsletter extends WaldePreset {
  static readonly stores = [SubscribersStore];
  static readonly userPools = [SubscribersUserPool];
  static readonly apis = { unsubscribe: UnsubscribeApi, subscribe: SubscribeApi };
}

const FILE = '/project/dev/cloud/src/presets/newsletter.ts';

describe('PresetDefinitionReader', () => {
  const reader = new PresetDefinitionReader();

  it('reads the preset name from the file and its stores, pools, and APIs', () => {
    const definition = reader.fromModule({ Newsletter, HELPER: 1 }, FILE);
    expect(definition.name).toBe('newsletter');
    expect(definition.exportName).toBe('Newsletter');
    expect(definition.presetClass).toBe(Newsletter);
    expect(definition.stores).toEqual([SubscribersStore]);
    expect(definition.userPools).toEqual([SubscribersUserPool]);
    expect(definition.apis.map((api) => [api.key, api.name, api.apiClass])).toEqual([
      ['subscribe', 'newsletter-subscribe', SubscribeApi],
      ['unsubscribe', 'newsletter-unsubscribe', UnsubscribeApi],
    ]);
  });

  it('reads static getters as it reads properties', () => {
    class Getters extends WaldePreset {
      static get stores(): readonly (typeof WaldeStore)[] {
        return [];
      }
      static get userPools(): readonly (typeof WaldeUserPool)[] {
        return [SubscribersUserPool];
      }
      static get apis(): Record<string, typeof SubscribeApi> {
        return { subscribe: SubscribeApi };
      }
    }
    const definition = readPresetModule({ Getters }, '/project/dev/cloud/src/presets/getters.ts');
    expect(definition.userPools).toEqual([SubscribersUserPool]);
    expect(definition.apis[0].name).toBe('getters-subscribe');
  });

  it('refuses a file name that breaks the name rule', () => {
    expect(() => reader.fromModule({ Newsletter }, '/project/dev/cloud/src/presets/News_Letter.ts')).toThrow(
      /preset name rule/,
    );
  });

  it('refuses a default export, no preset class, and two preset classes (rule 1)', () => {
    expect(() => reader.fromModule({ default: Newsletter }, FILE)).toThrow(/rule 1.*default export/);
    expect(() => reader.fromModule({ HELPER: 1 }, FILE)).toThrow(/rule 1/);
    class Other extends WaldePreset {
      static readonly stores = [];
      static readonly userPools = [];
      static readonly apis = {};
    }
    expect(() => reader.fromModule({ Newsletter, Other }, FILE)).toThrow(/rule 1.*2 classes/);
  });

  it('refuses stores, userPools, and apis of the wrong shape (rules 2 to 4)', () => {
    class BadStores extends WaldePreset {
      static readonly stores = [SubscribersUserPool];
      static readonly userPools = [];
      static readonly apis = {};
    }
    expect(() => reader.fromModule({ BadStores }, FILE)).toThrow(/rule 2/);

    class BadPools extends WaldePreset {
      static readonly stores = [];
      static readonly userPools = 'users';
      static readonly apis = {};
    }
    expect(() => reader.fromModule({ BadPools }, FILE)).toThrow(/rule 3/);

    class BadApiKey extends WaldePreset {
      static readonly stores = [];
      static readonly userPools = [];
      static readonly apis = { Subscribe: SubscribeApi };
    }
    expect(() => reader.fromModule({ BadApiKey }, FILE)).toThrow(/rule 4/);

    class BadApiValue extends WaldePreset {
      static readonly stores = [];
      static readonly userPools = [];
      static readonly apis = { subscribe: SubscribersStore };
    }
    expect(() => reader.fromModule({ BadApiValue }, FILE)).toThrow(/rule 4/);
  });

  it('names the preset file when computing a member throws', () => {
    class Throwing extends WaldePreset {
      static readonly stores = [];
      static get userPools(): never {
        throw new Error('boom');
      }
      static readonly apis = {};
    }
    expect(() => reader.fromModule({ Throwing }, FILE)).toThrow(WaldeConfigurationError);
    expect(() => reader.fromModule({ Throwing }, FILE)).toThrow(`Preset file "${FILE}": boom`);
  });
});

describe('presetApiClass', () => {
  it('finds the API class by the preset name and the key', () => {
    expect(presetApiClass({ Newsletter }, 'newsletter', 'subscribe')).toBe(SubscribeApi);
  });

  it('refuses a key the preset does not contribute', () => {
    expect(() => presetApiClass({ Newsletter }, 'newsletter', 'missing')).toThrow(/no API under the key "missing"/);
  });
});

describe('collectProjectUserPools', () => {
  it('lists the pool files first, then each preset pool, every class once', () => {
    class AdminsUserPool extends WaldeUserPool {}
    expect(collectProjectUserPools([AdminsUserPool, SubscribersUserPool], [{ Newsletter }])).toEqual([
      AdminsUserPool,
      SubscribersUserPool,
    ]);
  });
});
