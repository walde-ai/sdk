import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { WaldeStore } from '@/sdk/domain/entities/store';
import { WaldeStoreVersion } from '@/sdk/domain/entities/store-version';
import { readStoreModule } from '@/sdk/domain/interactors/cloud/read-store-module';

describe('readStoreModule', () => {
  it('returns the ANY schema and exportComplete true for a store without versions', () => {
    class NotesStore extends WaldeStore {}

    const descriptor = readStoreModule({ NotesStore }, '/project/src/stores/notes.ts');

    expect(descriptor).toEqual({
      name: 'notes',
      partitionKey: 'id',
      sortKey: '',
      indexes: [],
      terminationProtection: true,
      schema: {
        currentVersion: '',
        versionCount: 0,
        jsonSchema: {},
      },
      exportComplete: true,
    });
    expect('read' in descriptor).toBe(false);
    expect('write' in descriptor).toBe(false);
  });

  it('includes the exported schema and exportComplete flag for a versioned store', () => {
    class Lead20261205 extends WaldeStoreVersion {
      static readonly schemaVersion = '2026-12-05';
      static readonly schema = z.strictObject({
        email: z.string().email(),
        firstName: z.string(),
      });
    }

    class LeadsStore extends WaldeStore {
      static readonly partitionKey = 'email';
      static readonly schema = WaldeStore.versions(Lead20261205);
    }

    const descriptor = readStoreModule({ LeadsStore, Lead20261205 }, '/project/src/stores/leads.ts');

    expect(descriptor.name).toBe('leads');
    expect(descriptor.partitionKey).toBe('email');
    expect(descriptor.exportComplete).toBe(true);
    expect(descriptor.schema.currentVersion).toBe('2026-12-05');
    expect(descriptor.schema.versionCount).toBe(1);
    expect(descriptor.schema.jsonSchema).toMatchObject({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      additionalProperties: false,
    });
  });

  it('marks exportComplete false when the current version schema cannot be fully exported', () => {
    class LeadWithTransform extends WaldeStoreVersion {
      static readonly schemaVersion = '2026-12-05';
      static readonly schema = z.strictObject({
        email: z.string().transform((value): string => value.trim()),
      });
    }

    class LeadsStore extends WaldeStore {
      static readonly partitionKey = 'email';
      static readonly schema = WaldeStore.versions(LeadWithTransform);
    }

    const descriptor = readStoreModule({ LeadsStore }, '/project/src/stores/leads.ts');

    expect(descriptor.exportComplete).toBe(false);
    expect(descriptor.schema.currentVersion).toBe('2026-12-05');
    expect(descriptor.schema.versionCount).toBe(1);
    expect(descriptor.schema.jsonSchema).toMatchObject({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: { email: {} },
    });
  });
});
