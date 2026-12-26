import { WaldeConfigurationError } from '@/sdk/domain/errors';

import type { WaldeConnectorClass } from './connector';
import { assertEntriesSize, validateConnectorLimits } from './validate-connector-limits';
import { connectorToolLabelOf } from './connector-naming';
import type { ConnectorEntry, ConnectorUse } from './connector-use';

/** The most entries one run holds. The platform's manifest reader applies the same limit. */
export const MAX_RUN_CONNECTOR_ENTRIES = 100;

/** A connector of the project with the name its file gives it and the keys of its tools. */
export interface ProjectConnector {
  readonly connectorClass: WaldeConnectorClass;
  readonly name: string;
  readonly tools: readonly string[];
}

/** An agent or a step with the uses it declares. */
export interface ConnectorUser {
  readonly name: string;
  readonly connectors: readonly ConnectorUse[];
}

export interface RunConnectorsInput {
  readonly agent: ConnectorUser;
  /** The step the run works for; absent for a chat. */
  readonly step?: ConnectorUser;
  /** Undefined when an older CLI reads the project, which knows no uses and would push none of them. */
  readonly projectConnectors: readonly ProjectConnector[] | undefined;
}

function entriesOfUse(use: ConnectorUse, { user, projectConnectors }: { readonly user: string; readonly projectConnectors: readonly ProjectConnector[] }): readonly ConnectorEntry[] {
  const connector = projectConnectors.find(({ connectorClass }) => connectorClass === use.connectorClass);
  if (connector === undefined) {
    throw new WaldeConfigurationError(`The ${user} uses the class ${use.connectorClass.name}, which no file of connectors/ exports.`, { class: use.connectorClass.name });
  }
  const { name } = connector;
  if (use.options !== undefined) {
    throw new WaldeConfigurationError(`The connector "${name}" takes no options in use(). Read a setting from its environment.`, { connector: name });
  }
  if (use.allowed.length === 0) {
    throw new WaldeConfigurationError(`The ${user} uses the connector "${name}" and allows none of its tools. Add .allow('<tool>').`, { connector: name });
  }
  const unknown = use.allowed.find(({ tool }) => !connector.tools.includes(tool));
  if (unknown !== undefined) {
    throw new WaldeConfigurationError(`The ${user} allows "${unknown.tool}", which is not a tool of the connector "${name}".`, { connector: name, tool: unknown.tool });
  }
  return use.allowed.map(({ tool, limits }) => Object.freeze({ connector: name, tool, limits }));
}

/**
 * The tools of connectors that a run of an agent may call: what the agent
 * allows, then what the step it works for adds. A tool on both lists is
 * refused, so what an agent allows holds in every run and no step widens it.
 * Several entries for one tool stay apart, because they are alternatives.
 */
export function resolveRunConnectors({ agent, step, projectConnectors }: RunConnectorsInput): readonly ConnectorEntry[] {
  const entriesOf = ({ name, connectors }: ConnectorUser, kind: 'agent' | 'step'): readonly ConnectorEntry[] => {
    const user = `${kind} "${name}"`;
    if (projectConnectors === undefined && connectors.length > 0) {
      throw new WaldeConfigurationError(`The ${user} uses connectors, which this version of the Walde CLI does not know. Update the CLI.`, { [kind]: name });
    }
    return connectors.flatMap((use) => entriesOfUse(use, { user, projectConnectors: projectConnectors ?? [] }));
  };
  const ofAgent = entriesOf(agent, 'agent');
  const ofStep = step === undefined ? [] : entriesOf(step, 'step');
  const both = ofStep.find(({ connector, tool }) => ofAgent.some((entry) => entry.connector === connector && entry.tool === tool));
  if (step !== undefined && both !== undefined) {
    throw new WaldeConfigurationError(
      `The tool ${connectorToolLabelOf(both.connector, both.tool)} is allowed by the agent "${agent.name}" and by the step "${step.name}", which runs it. Keep one of the two.`,
      { agent: agent.name, step: step.name, connector: both.connector, tool: both.tool },
    );
  }
  const entries = [...ofAgent, ...ofStep];
  if (entries.length > MAX_RUN_CONNECTOR_ENTRIES) {
    const subject = step === undefined ? `The agent "${agent.name}" has ${entries.length} connector entries.` : `The step "${step.name}" has ${entries.length} connector entries, with those of its agent.`;
    throw new WaldeConfigurationError(`${subject} A run takes at most ${MAX_RUN_CONNECTOR_ENTRIES}.`, { count: entries.length });
  }
  // A tool is on one of the two lists alone, so each list has its own user.
  const connectors = projectConnectors ?? [];
  validateConnectorLimits({ user: `agent "${agent.name}"`, entries: ofAgent, connectors });
  if (step !== undefined) {
    validateConnectorLimits({ user: `step "${step.name}"`, entries: ofStep, connectors });
    assertEntriesSize(`step "${step.name}"`, entries);
  }
  return Object.freeze(entries);
}
