import type { CloudDeployWorkflowTriggerSummaryRow } from '@/sdk/domain/entities/cloud-deploy-result';
import { describeSchedule } from '@/sdk/domain/entities/schedule';

import type { CompiledWorkflow } from './compiled-workflow';

/** The triggers of one workflow as a push and `walde dev` print them: the schedules, the events, the commands and the conversation, each by id. */
export function workflowTriggerRowsOf({ name, triggers }: CompiledWorkflow): readonly CloudDeployWorkflowTriggerSummaryRow[] {
  const schedules = triggers.filter((trigger) => trigger.kind === 'schedule');
  const events = triggers.filter((trigger) => trigger.kind === 'event');
  const commands = triggers.filter((trigger) => trigger.kind === 'whatsapp');
  const conversations = triggers.filter((trigger) => trigger.kind === 'conversation');
  return [
    ...schedules.map(({ id, kind, schedule }) => Object.freeze({ workflowName: name, triggerId: id, kind, description: describeSchedule(schedule) })),
    ...events.map(({ id, kind, name: event }) => Object.freeze({ workflowName: name, triggerId: id, kind, description: event })),
    ...commands.map(({ id, kind }) => Object.freeze({ workflowName: name, triggerId: id, kind, description: `/${id}` })),
    ...conversations.map(({ id, kind, title }) => Object.freeze({ workflowName: name, triggerId: id, kind, description: title })),
  ];
}
