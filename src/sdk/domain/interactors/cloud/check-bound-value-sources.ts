import type { AgentProfileDefinition } from '@/sdk/domain/entities/agent-definition';
import { stepTaskNameOf } from '@/sdk/domain/entities/agent-task-name';
import { cloudFileError } from '@/sdk/domain/entities/cloud-class-file';
import { connectorToolLabelOf } from '@/sdk/domain/entities/connector-naming';
import type { ConnectorEntry } from '@/sdk/domain/entities/connector-use';
import { type BoundOperand, boundOperandsOf } from '@/sdk/domain/entities/declared-limit-rules';
import { findAgentWriters } from '@/sdk/domain/entities/find-agent-writers';
import type { CompiledWorkflow } from '@/sdk/domain/entities/workflow/compiled-workflow';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { CloudAgentDescriptor, CloudAgentProfileDescriptor, CloudAgentStepDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';

export interface BoundValueSources {
  readonly steps: readonly Pick<CloudAgentStepDescriptor, 'name' | 'connectors'>[];
  readonly workflows: readonly CompiledWorkflow[];
}

/**
 * Refuses a bound value that a model could have chosen: only the whole project
 * shows where the value comes from. The values of a chat come from the code that
 * starts it, which no push can see, so the platform checks them at that moment.
 */
export function checkBoundValueSources({ steps, workflows }: BoundValueSources): void {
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

export interface BoundValueChats {
  readonly agents: readonly Pick<CloudAgentDescriptor, 'name' | 'connectors'>[];
  readonly profiles: readonly Pick<CloudAgentProfileDescriptor, 'name' | 'agent' | 'chat'>[];
}

/**
 * Warns about each chat that needs bound values. Only code can start it, so
 * people no longer find the agent, which nothing else tells after a push.
 */
export function warnAboutBoundValueChats({ agents, profiles }: BoundValueChats): readonly string[] {
  return profiles.flatMap(({ name: profile, agent, chat }) => {
    const [value] = chat === null ? [] : boundValuesOf(agents.filter(({ name }) => name === agent).flatMap(({ connectors }) => connectors));
    return value === undefined ? [] : [
      `The hub, WhatsApp and Telegram do not offer the chat of the profile "${profile}": ${subjectOf(value).replace(/^The/, 'the')} takes the bound value "${value.operand.name}", `
      + 'which only code can give when it starts the chat. A conversation that began without the value cannot start another run. '
      + 'To let people open the chat, write the value into the limit, or allow the tool in a step.',
    ];
  });
}

/** Refuses the profile of a user pool whose agent needs a bound value: the message of a pool user starts the chat, and brings none. */
export function checkBoundValueOfPools({ name, chat }: Pick<AgentProfileDefinition, 'name' | 'chat'>, { filePath, connectors }: { readonly filePath: string; readonly connectors: readonly ConnectorEntry[] }): void {
  const [value] = chat?.userPools === undefined ? [] : boundValuesOf(connectors);
  if (value !== undefined) {
    throw cloudFileError(filePath, `profile "${name}" cannot answer the users of a user pool. ${subjectOf(value)} takes the bound value "${value.operand.name}", which only code can give when it starts the chat.`);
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
