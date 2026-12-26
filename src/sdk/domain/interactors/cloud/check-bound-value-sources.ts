import { stepTaskNameOf } from '@/sdk/domain/entities/agent-task-name';
import { connectorToolLabelOf } from '@/sdk/domain/entities/connector-naming';
import type { ConnectorEntry } from '@/sdk/domain/entities/connector-use';
import { type BoundOperand, boundOperandsOf } from '@/sdk/domain/entities/declared-limit-rules';
import { findAgentWriters } from '@/sdk/domain/entities/find-agent-writers';
import type { CompiledWorkflow } from '@/sdk/domain/entities/workflow/compiled-workflow';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { CloudAgentDescriptor, CloudAgentProfileDescriptor, CloudAgentStepDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';

export interface BoundValueSources {
  readonly agents: readonly Pick<CloudAgentDescriptor, 'name' | 'connectors'>[];
  readonly profiles: readonly Pick<CloudAgentProfileDescriptor, 'name' | 'agent' | 'chat'>[];
  readonly steps: readonly Pick<CloudAgentStepDescriptor, 'name' | 'connectors'>[];
  readonly workflows: readonly CompiledWorkflow[];
}

/**
 * Refuses a bound value that no run would receive, or that a model could have
 * chosen: only the whole project shows where the value comes from.
 */
export function checkBoundValueSources({ agents, profiles, steps, workflows }: BoundValueSources): void {
  for (const { name: profile, agent, chat } of profiles) {
    const [value] = chat === null ? [] : boundValuesOf(agents.filter(({ name }) => name === agent).flatMap(({ connectors }) => connectors));
    if (value !== undefined) {
      throw refusal(`${subjectOf(value)} takes the bound value "${value.operand.name}", and the profile "${profile}" offers a chat with the agent "${agent}". `
        + 'A chat cannot receive a bound value yet. Allow the tool in a step, or write the value into the limit.');
    }
  }
  for (const workflow of workflows) {
    for (const placed of workflow.steps) {
      const step = placed.kind === 'agent' ? steps.find(({ name }) => stepTaskNameOf(name) === placed.task.name) : undefined;
      for (const value of step === undefined ? [] : boundValuesOf(step.connectors)) {
        const { name, allowAgentValue } = value.operand;
        const { source: { list }, writers: [writer] } = findAgentWriters({ steps: workflow.steps, reader: placed, name });
        if (writer !== undefined && !allowAgentValue) {
          const taken = list === null ? `the value "${name}"` : `the value "${name}" of each item of "${list}"`;
          throw refusal(`${subjectOf(value)} takes ${taken}, which the agent step "${writer}" writes in the workflow "${workflow.name}". `
            + 'A model would choose its own limit. Let a code step or a person write the field. '
            + `If a model may choose it here, say so with WaldeParam.bound('${name}', { allowAgentValue: true }).`);
        }
      }
    }
  }
}

/** A bound value with the limit it is in. */
interface LimitedValue {
  readonly operand: BoundOperand;
  readonly parameter: string;
  readonly label: string;
}

function boundValuesOf(entries: readonly ConnectorEntry[]): readonly LimitedValue[] {
  return entries.flatMap(({ connector, tool, limits }) => limits.flatMap((limit) => (
    boundOperandsOf(limit).map((operand) => ({ operand, parameter: limit.parameter, label: connectorToolLabelOf(connector, tool) }))
  )));
}

function subjectOf({ parameter, label }: LimitedValue): string {
  return `The limit on "${parameter}" of ${label}`;
}

function refusal(message: string): WaldeConfigurationError {
  return new WaldeConfigurationError(`The cloud code cannot be pushed. ${message}`, {});
}
