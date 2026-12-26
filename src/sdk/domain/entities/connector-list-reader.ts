import { cloudFileError } from './cloud-class-file';
import { ConnectorUse } from './connector-use';

/** The member `connectors` as an agent or a step declares it. `owner` is the class as a refusal names it: `agent "support"`. */
export function readConnectorList(declared: unknown, { filePath, owner }: { readonly filePath: string; readonly owner: string }): readonly ConnectorUse[] {
  if (!Array.isArray(declared) || !declared.every((use) => use instanceof ConnectorUse)) {
    throw cloudFileError(filePath, `"connectors" of ${owner} must list uses of connectors, such as Stripe.use().allow('listPrices').`);
  }
  return Object.freeze([...declared]);
}
