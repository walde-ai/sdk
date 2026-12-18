import type { CloudChartDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import { ChartDefinitionReader } from '@/sdk/domain/entities/chart-definition-reader';
import { exportStoreSchema } from '@/sdk/domain/entities/store-schema-export';

/**
 * Validate a chart module and return its definition as plain data: the
 * chart's name, its termination protection, and the current version of its
 * properties exported to JSON Schema (`version` `''`, `jsonSchema` `{}` and
 * `complete` true for `ANY`). The push's generated descriptor entry calls
 * this for every chart file inside the child process.
 */
export function readChartModule(moduleNamespace: object, filePath: string): CloudChartDescriptor {
  const definition = new ChartDefinitionReader().fromModule(moduleNamespace, filePath);
  const exported = exportStoreSchema(definition);
  return Object.freeze({
    name: definition.name,
    terminationProtection: definition.terminationProtection,
    properties: Object.freeze({
      version: exported.schema.currentVersion,
      jsonSchema: exported.schema.jsonSchema,
      complete: exported.exportComplete,
    }),
  });
}
