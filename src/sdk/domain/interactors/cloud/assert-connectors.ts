import { connectorToolLabelOf } from '@/sdk/domain/entities/connector-naming';
import type { CloudApiEnvironmentDeclaration } from '@/sdk/domain/entities/environment';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { CloudConnectorDescriptor, CloudTaskDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';

export interface AssertConnectorsInput {
  readonly connectors: readonly CloudConnectorDescriptor[];
  /** Every task of the push, the connectors' own included. */
  readonly tasks: readonly CloudTaskDescriptor[];
  /** The user pools, each with the entries its identity providers name. */
  readonly userPools: ReadonlyArray<{ readonly name: string; readonly environment: readonly CloudApiEnvironmentDeclaration[] }>;
  readonly skillNames: readonly string[];
}

function refusal(message: string, details: Record<string, unknown>): WaldeConfigurationError {
  return new WaldeConfigurationError(`The cloud code cannot be pushed. ${message}`, details);
}

/** A secret of a connector is declared by nothing else: every other declarer could read the key. */
function assertSecretsBelongToOne(connector: CloudConnectorDescriptor, input: AssertConnectorsInput): void {
  const others = [
    ...input.tasks
      .filter((task) => task.kind !== 'connector-tool')
      .map((task) => ({ label: `the task "${task.name}"`, environment: task.environment ?? [] })),
    ...input.connectors
      .filter((other) => other.name !== connector.name)
      .map((other) => ({ label: `the connector "${other.name}"`, environment: other.environment })),
    ...input.userPools.map((pool) => ({ label: `the user pool "${pool.name}"`, environment: pool.environment })),
  ];
  for (const { name } of connector.environment.filter((entry) => entry.kind === 'secret')) {
    const other = others.find((declarer) => declarer.environment.some((entry) => entry.name === name));
    if (other !== undefined) {
      throw refusal(
        `The secret ${name} belongs to the connector "${connector.name}" and is also declared by ${other.label}. Declare a second secret with its own key.`,
        { connector: connector.name, name },
      );
    }
  }
}

/** Tools share a Lambda only with tools of the same connector: anything beside them could read the connector's secrets. */
function assertSharedRuntimes(connector: CloudConnectorDescriptor, input: AssertConnectorsInput): void {
  const own = new Set(connector.tools.map((tool) => tool.taskName));
  for (const tool of connector.tools) {
    const { runtime } = tool;
    if (runtime.kind !== 'grouped' && runtime.kind !== 'pooled') {
      continue;
    }
    const other = input.tasks.find((task) => !own.has(task.name) && task.runtime.kind !== 'dedicated' && task.runtime.kind !== 'job' && task.runtime.name === runtime.name);
    if (other !== undefined) {
      throw refusal(
        `The runtime "${runtime.name}" is shared by the connector tool ${connectorToolLabelOf(connector.name, tool.key)} and by "${other.name}". A connector's tools share a Lambda only with each other.`,
        { runtime: runtime.name, connector: connector.name, tool: tool.key },
      );
    }
  }
}

/**
 * The rules of connectors that need the whole project: who else declares
 * their secrets, what shares their Lambdas, and which skill has their name.
 * Throws `WaldeConfigurationError` on the first broken one.
 */
export function assertConnectors(input: AssertConnectorsInput): void {
  for (const connector of input.connectors) {
    assertSecretsBelongToOne(connector, input);
    assertSharedRuntimes(connector, input);
    if (input.skillNames.includes(connector.name)) {
      throw refusal(`The connector and the skill "${connector.name}" have the same name. An agent loads both by name.`, { connector: connector.name });
    }
  }
}
