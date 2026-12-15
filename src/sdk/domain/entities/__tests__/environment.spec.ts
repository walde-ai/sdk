import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { none, some } from '@/std';
import { WaldeApi } from '@/sdk/domain/entities/api';
import {
  WaldeEnv,
  readApiEnvironmentDeclarations,
  validateEnvironmentName,
} from '@/sdk/domain/entities/environment';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { LocalConfigurationSource } from '@/sdk/infra/adapters/local-configuration-source';
import { LambdaConfigurationSource } from '@/sdk/infra/adapters/lambda-configuration-source';
import { setDefaultWaldeConfigurationSource } from '@/sdk/make-walde-cloud';

describe('WaldeEnv and WaldeApi.environment', () => {
  afterEach(() => {
    setDefaultWaldeConfigurationSource(new LambdaConfigurationSource());
  });

  it('validates environment names and rejects reserved prefixes', () => {
    expect(validateEnvironmentName('API_BASE_URL')).toBeNull();
    expect(validateEnvironmentName('A1')).toBeNull();
    expect(validateEnvironmentName('A')).toMatch(/invalid/i);
    expect(validateEnvironmentName('api_base_url')).toMatch(/invalid/i);
    expect(validateEnvironmentName('1ABC')).toMatch(/invalid/i);
    expect(validateEnvironmentName('WALDE_FOO')).toMatch(/reserved/i);
    expect(validateEnvironmentName('AWS_REGION')).toMatch(/reserved/i);
    expect(validateEnvironmentName('LAMBDA_TASK_ROOT')).toMatch(/reserved/i);
  });

  it('extracts sorted declarations from a handler via readApiEnvironmentDeclarations', () => {
    class SampleHandler extends WaldeApi<undefined, void> {
      readonly inputSchema = z.undefined();
      readonly environment = {
        Z_SECRET: WaldeEnv.secret(),
        A_VAR: WaldeEnv.variable().optional(),
        M_NUM: WaldeEnv.variable({ schema: z.coerce.number() }),
      };
      async handler(): Promise<void> {}
    }

    expect(readApiEnvironmentDeclarations(new SampleHandler())).toEqual([
      { name: 'A_VAR', kind: 'variable', required: false },
      { name: 'M_NUM', kind: 'variable', required: true },
      { name: 'Z_SECRET', kind: 'secret', required: true },
    ]);
  });

  it('refuses invalid names and unbranded values in readApiEnvironmentDeclarations', () => {
    class BadNameHandler extends WaldeApi<undefined, void> {
      readonly inputSchema = z.undefined();
      readonly environment = {
        bad_name: WaldeEnv.variable(),
      } as never;
      async handler(): Promise<void> {}
    }

    class FakeEntryHandler extends WaldeApi<undefined, void> {
      readonly inputSchema = z.undefined();
      readonly environment = {
        API_KEY: { kind: 'secret', required: true },
      } as never;
      async handler(): Promise<void> {}
    }

    expect(() => readApiEnvironmentDeclarations(new BadNameHandler())).toThrow(WaldeConfigurationError);
    expect(() => readApiEnvironmentDeclarations(new FakeEntryHandler())).toThrow(WaldeConfigurationError);
  });

  it('exposes frozen callable this.env supporting both property reads and this.env() copies', async () => {
    setDefaultWaldeConfigurationSource(
      new LocalConfigurationSource({
        entries: new Map([
          ['SHIPPING_BASE_URL', 'https://ship.example.com'],
          ['SHIPPING_API_TOKEN', 'tok-secret-123'],
          ['MAX_RETRIES', '5'],
        ]),
        localFilePath: 'dev/cloud/.env.local',
      }),
    );

    class TrackOrder extends WaldeApi<undefined, unknown> {
      readonly inputSchema = z.undefined();
      readonly environment = {
        SHIPPING_BASE_URL: WaldeEnv.variable({ schema: z.string().url() }),
        SHIPPING_API_TOKEN: WaldeEnv.secret(),
        SHIPPING_REGION: WaldeEnv.variable().optional(),
        MAX_RETRIES: WaldeEnv.variable({ schema: z.coerce.number() }).optional(),
      };
      async handler(): Promise<unknown> {
        const record = this.env();
        return {
          propUrl: this.env.SHIPPING_BASE_URL,
          propToken: this.env.SHIPPING_API_TOKEN,
          propRegion: this.env.SHIPPING_REGION,
          propRetries: this.env.MAX_RETRIES,
          record,
        };
      }
    }

    const instance = new TrackOrder();
    // Before loadEnvironment, accessing this.env on a handler with a secret throws
    expect(() => instance.env).toThrow(WaldeConfigurationError);

    await instance.loadEnvironment();

    expect(instance.env.SHIPPING_BASE_URL).toBe('https://ship.example.com');
    expect(instance.env.SHIPPING_API_TOKEN).toBe('tok-secret-123');
    expect(instance.env.SHIPPING_REGION.isNone()).toBe(true);
    expect(instance.env.MAX_RETRIES.isSome()).toBe(true);
    expect(instance.env.MAX_RETRIES.isSome() ? instance.env.MAX_RETRIES.value : 0).toBe(5);

    // Frozen & enumerable properties
    expect(Object.isFrozen(instance.env)).toBe(true);
    expect(Object.keys(instance.env)).toEqual([
      'MAX_RETRIES',
      'SHIPPING_API_TOKEN',
      'SHIPPING_BASE_URL',
      'SHIPPING_REGION',
    ]);
    expect(() => {
      (instance.env as unknown as Record<string, unknown>).SHIPPING_BASE_URL = 'mutated';
    }).toThrow(TypeError);
    expect(instance.env.SHIPPING_BASE_URL).toBe('https://ship.example.com');

    // Calling this.env() returns a frozen copy
    const copy1 = instance.env();
    const copy2 = instance.env();
    expect(Object.isFrozen(copy1)).toBe(true);
    expect(copy1).not.toBe(copy2);
    expect(copy1).toEqual({
      SHIPPING_BASE_URL: 'https://ship.example.com',
      SHIPPING_API_TOKEN: 'tok-secret-123',
      SHIPPING_REGION: none(),
      MAX_RETRIES: some(5),
    });
  });

  it('returns a frozen empty object for a handler declaring no environment', async () => {
    class EmptyHandler extends WaldeApi<undefined, void> {
      readonly inputSchema = z.undefined();
      async handler(): Promise<void> {}
    }

    const instance = new EmptyHandler();
    await instance.loadEnvironment();
    const record = instance.env();
    expect(Object.isFrozen(record)).toBe(true);
    expect(record).toEqual({});
  });

  it('throws WaldeConfigurationError naming handler, entry, and where to set on missing required value', async () => {
    setDefaultWaldeConfigurationSource(
      new LambdaConfigurationSource({ envProvider: () => ({}) }),
    );

    class BillingApi extends WaldeApi<undefined, void> {
      readonly inputSchema = z.undefined();
      readonly environment = {
        PAYMENT_URL: WaldeEnv.variable(),
      };
      async handler(): Promise<void> {}
    }

    const instance = new BillingApi();
    await expect(instance.loadEnvironment()).rejects.toThrow(/BillingApi.*PAYMENT_URL.*walde env set PAYMENT_URL/);
  });

  it('throws WaldeConfigurationError with schema issues and never leaks the invalid value', async () => {
    const secretCanary = 'not-a-valid-url-canary-98765';
    setDefaultWaldeConfigurationSource(
      new LocalConfigurationSource({
        entries: new Map([['ENDPOINT_URL', secretCanary]]),
        localFilePath: 'dev/cloud/.env.local',
      }),
    );

    class SyncApi extends WaldeApi<undefined, void> {
      readonly inputSchema = z.undefined();
      readonly environment = {
        ENDPOINT_URL: WaldeEnv.variable({ schema: z.string().url() }),
      };
      async handler(): Promise<void> {}
    }

    const instance = new SyncApi();
    let caught: unknown;
    try {
      await instance.loadEnvironment();
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(WaldeConfigurationError);
    expect((caught as Error).message).toContain('SyncApi');
    expect((caught as Error).message).toContain('ENDPOINT_URL');
    expect((caught as Error).message).not.toContain(secretCanary);
  });
});
