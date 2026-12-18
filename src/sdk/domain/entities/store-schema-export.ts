import type { StoreDefinition } from './store-definition';

export interface StoreSchemaManifest {
  readonly currentVersion: string;
  readonly versionCount: number;
  readonly jsonSchema: Readonly<Record<string, unknown>>;
}

export interface ExportedStoreSchema {
  readonly schema: StoreSchemaManifest;
  readonly exportComplete: boolean;
}

interface StandardJsonSchemaConverter {
  readonly output?: (options: {
    readonly target: string;
    readonly libraryOptions?: Record<string, unknown>;
  }) => unknown;
}

interface SchemaWithStandardJsonSchema {
  readonly '~standard'?: {
    readonly jsonSchema?: StandardJsonSchemaConverter;
  };
}

const DRAFT_2020_12 = 'draft-2020-12';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toPlainJsonObject(value: unknown): Record<string, unknown> | null {
  if (!isPlainObject(value)) {
    return null;
  }
  const serialized = JSON.stringify(value);
  if (typeof serialized !== 'string') {
    return null;
  }
  const parsed: unknown = JSON.parse(serialized);
  if (!isPlainObject(parsed)) {
    return null;
  }
  return parsed;
}

function emptySchemaManifest(): StoreSchemaManifest {
  return Object.freeze({
    currentVersion: '',
    versionCount: 0,
    jsonSchema: Object.freeze({}),
  });
}

/**
 * Export the current version of a store's schema as JSON Schema draft 2020-12
 * through the Standard JSON Schema interface exposed on the schema object.
 *
 * First asks for a strict export that fails on anything JSON Schema cannot
 * express; when that fails, exports again with unrepresentable parts left open
 * and marks `exportComplete` false. A schema object that does not expose the
 * interface exports an empty schema and is marked incomplete. A store whose
 * schema is `ANY` returns the empty schema marked complete.
 */
export function exportStoreSchema(definition: Pick<StoreDefinition, 'schemaVersions'>): ExportedStoreSchema {
  const versions = definition.schemaVersions;
  if (versions === null) {
    return Object.freeze({
      schema: emptySchemaManifest(),
      exportComplete: true,
    });
  }

  const current = versions[0];
  const currentVersion = current.schemaVersion;
  const versionCount = versions.length;
  const standard = (current.schema as unknown as SchemaWithStandardJsonSchema)['~standard'];
  const outputConverter = standard?.jsonSchema?.output;

  if (typeof outputConverter !== 'function') {
    return Object.freeze({
      schema: Object.freeze({
        currentVersion,
        versionCount,
        jsonSchema: Object.freeze({}),
      }),
      exportComplete: false,
    });
  }

  try {
    const strictResult = outputConverter({
      target: DRAFT_2020_12,
      libraryOptions: { unrepresentable: 'throw' },
    });
    const plain = toPlainJsonObject(strictResult);
    if (plain !== null) {
      return Object.freeze({
        schema: Object.freeze({
          currentVersion,
          versionCount,
          jsonSchema: Object.freeze(plain),
        }),
        exportComplete: true,
      });
    }
  } catch {
    // Fall through to open export.
  }

  try {
    const openResult = outputConverter({
      target: DRAFT_2020_12,
      libraryOptions: { unrepresentable: 'any' },
    });
    const plain = toPlainJsonObject(openResult);
    if (plain !== null) {
      return Object.freeze({
        schema: Object.freeze({
          currentVersion,
          versionCount,
          jsonSchema: Object.freeze(plain),
        }),
        exportComplete: false,
      });
    }
  } catch {
    // Fall through to empty schema.
  }

  return Object.freeze({
    schema: Object.freeze({
      currentVersion,
      versionCount,
      jsonSchema: Object.freeze({}),
    }),
    exportComplete: false,
  });
}
