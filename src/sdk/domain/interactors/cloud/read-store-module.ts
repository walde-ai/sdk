import type { CloudStoreDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import { StoreDefinitionReader } from '@/sdk/domain/entities/store-definition-reader';
import { exportStoreSchema } from '@/sdk/domain/entities/store-schema-export';

/**
 * Validate a store module and return its definition as plain data: the
 * store's name, the settings the platform provisions from, the exported
 * current schema, and whether the export was complete. The push's generated
 * descriptor entry calls this for every store file inside the child process,
 * so the push and the run time validate the same rules in the same code.
 * Throws `WaldeConfigurationError` naming the file when the module breaks a
 * rule of a store file.
 */
export function readStoreModule(moduleNamespace: object, filePath: string): CloudStoreDescriptor {
  const definition = new StoreDefinitionReader().fromModule(moduleNamespace, filePath);
  const exported = exportStoreSchema(definition);
  return Object.freeze({
    name: definition.name,
    partitionKey: definition.partitionKey,
    terminationProtection: definition.terminationProtection,
    schema: exported.schema,
    exportComplete: exported.exportComplete,
  });
}
