import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { WaldeStore } from '@/sdk/domain/entities/store';
import { StoreDefinitionReader } from '@/sdk/domain/entities/store-definition-reader';
import { exportStoreSchema } from '@/sdk/domain/entities/store-schema-export';
import { WaldeStoreVersion } from '@/sdk/domain/entities/store-version';

describe('exportStoreSchema', () => {
  it('returns the ANY schema and exportComplete true for a store without versions', () => {
    class NotesStore extends WaldeStore {}
    const definition = new StoreDefinitionReader().fromClass(NotesStore);

    const exported = exportStoreSchema(definition);

    expect(exported).toEqual({
      schema: {
        currentVersion: '',
        versionCount: 0,
        jsonSchema: {},
      },
      exportComplete: true,
    });
  });

  it('exports a strict zod 4 object as a complete draft 2020-12 JSON Schema', () => {
    class Lead20261205 extends WaldeStoreVersion {
      static readonly schemaVersion = '2026-12-05';
      static readonly schema = z.strictObject({
        email: z.string().email(),
        firstName: z.string(),
        lastName: z.string(),
        subscribedAt: z.string(),
      });
    }

    class Lead20261101 extends WaldeStoreVersion {
      static readonly schemaVersion = '2026-11-01';
      static readonly schema = z.strictObject({
        email: z.string().email(),
        name: z.string(),
      });

      static upgrade(doc: { email: string; name: string }): {
        email: string;
        firstName: string;
        lastName: string;
        subscribedAt: string;
      } {
        return { email: doc.email, firstName: doc.name, lastName: '', subscribedAt: '' };
      }
    }

    class LeadsStore extends WaldeStore {
      static readonly partitionKey = 'email';
      static readonly schema = WaldeStore.versions(Lead20261205, Lead20261101);
    }

    const definition = new StoreDefinitionReader().fromClass(LeadsStore);
    const exported = exportStoreSchema(definition);

    expect(exported.exportComplete).toBe(true);
    expect(exported.schema.currentVersion).toBe('2026-12-05');
    expect(exported.schema.versionCount).toBe(2);
    expect(exported.schema.jsonSchema).toMatchObject({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      additionalProperties: false,
      required: ['email', 'firstName', 'lastName', 'subscribedAt'],
      properties: {
        email: { type: 'string' },
        firstName: { type: 'string' },
        lastName: { type: 'string' },
        subscribedAt: { type: 'string' },
      },
    });
    expect('~standard' in exported.schema.jsonSchema).toBe(false);
  });

  it('exports a schema with a transform as open and incomplete', () => {
    class TransformedLead extends WaldeStoreVersion {
      static readonly schemaVersion = '2026-12-05';
      static readonly schema = z.strictObject({
        email: z.string().transform((value): string => value.toLowerCase()),
        firstName: z.string(),
      });
    }

    class LeadsStore extends WaldeStore {
      static readonly partitionKey = 'email';
      static readonly schema = WaldeStore.versions(TransformedLead);
    }

    const definition = new StoreDefinitionReader().fromClass(LeadsStore);
    const exported = exportStoreSchema(definition);

    expect(exported.exportComplete).toBe(false);
    expect(exported.schema.currentVersion).toBe('2026-12-05');
    expect(exported.schema.versionCount).toBe(1);
    expect(exported.schema.jsonSchema).toMatchObject({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      additionalProperties: false,
      properties: {
        email: {},
        firstName: { type: 'string' },
      },
    });
  });

  it('exports an empty schema and marks export incomplete when the schema lacks Standard JSON Schema', () => {
    class LegacyVersion extends WaldeStoreVersion {
      static readonly schemaVersion = '2026-12-05';
      static readonly schema = {
        safeParse: (input: unknown): { success: true; data: unknown } => ({ success: true, data: input }),
      };
    }

    class LegacyStore extends WaldeStore {
      static readonly schema = WaldeStore.versions(LegacyVersion);
    }

    const definition = new StoreDefinitionReader().fromClass(LegacyStore);
    const exported = exportStoreSchema(definition);

    expect(exported).toEqual({
      schema: {
        currentVersion: '2026-12-05',
        versionCount: 1,
        jsonSchema: {},
      },
      exportComplete: false,
    });
  });
});
