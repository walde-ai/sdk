import type { CloudStoreDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import { StoreDefinitionReader } from '@/sdk/domain/entities/store-definition-reader';
import { exportStoreSchema } from '@/sdk/domain/entities/store-schema-export';
import type { StoreDefinition } from '@/sdk/domain/entities/store-definition';
import { WaldeConfigurationError } from '@/sdk/domain/errors';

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
  return storeDescriptorOf(new StoreDefinitionReader().fromModule(moduleNamespace, filePath));
}

/**
 * `readStoreModule` with the store's class beside its descriptor, so the
 * descriptor entry counts a class a preset lists again once, by identity.
 */
export function readStoreModuleWithClass(
  moduleNamespace: object,
  filePath: string,
): { readonly descriptor: CloudStoreDescriptor; readonly storeClass: unknown } {
  const definition = new StoreDefinitionReader().fromModule(moduleNamespace, filePath);
  return { descriptor: storeDescriptorOf(definition), storeClass: definition.storeClass };
}

/** A store definition as the descriptor carries it. */
export function storeDescriptorOf(definition: StoreDefinition): CloudStoreDescriptor {
  const exported = exportStoreSchema(definition);
  return Object.freeze({
    name: definition.name,
    partitionKey: definition.partitionKey,
    sortKey: definition.sortKey ?? '',
    indexes: Object.freeze(definition.indexes.map((index) => Object.freeze({
      name: index.name,
      partitionKey: index.partitionKey,
      sortKey: index.sortKey ?? '',
    }))),
    terminationProtection: definition.terminationProtection,
    schema: exported.schema,
    exportComplete: exported.exportComplete,
  });
}

/**
 * Validate a store class a preset contributes and return it as the
 * descriptor carries it, with its class. The store is named from its class,
 * and a broken rule is refused naming the preset file.
 */
export function readPresetStore(storeClass: unknown, presetFilePath: string): CloudStoreDescriptor {
  let definition: StoreDefinition;
  try {
    definition = new StoreDefinitionReader().fromClass(storeClass);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new WaldeConfigurationError(`Preset file "${presetFilePath}": ${message}`, { filePath: presetFilePath });
  }
  return storeDescriptorOf(definition);
}
