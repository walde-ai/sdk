import type { CloudFilesDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import { FilesDefinitionReader } from '@/sdk/domain/entities/files-definition-reader';

/**
 * Validate a file store module and return its definition as plain data:
 * the store's name and its four settings. The push's generated descriptor
 * entry calls this for every file of the files directory inside the child
 * process, as it calls `readChartModule` for charts.
 */
export function readFilesModule(moduleNamespace: object, filePath: string): CloudFilesDescriptor {
  const definition = new FilesDefinitionReader().fromModule(moduleNamespace, filePath);
  return Object.freeze({
    name: definition.name,
    access: definition.access,
    accept: Object.freeze([...definition.accept]),
    maxSizeBytes: definition.maxSizeBytes,
    terminationProtection: definition.terminationProtection,
  });
}
