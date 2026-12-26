import { isWaldeAgentClass } from './agent';
import type { AgentProfileDefinition } from './agent-definition';
import { MAX_AGENT_GOAL_LENGTH } from './agent-limits';
import { isWaldeAgentProfileClass } from './agent-profile';
import { type WaldeAgentStep, type WaldeAgentStepClass, isWaldeAgentStepClass } from './agent-step';
import type { AgentStepDefinition } from './agent-step-definition';
import { MAX_AGENT_STEP_NAME_LENGTH } from './agent-task-name';
import { cloudFileError, readClassOfFile } from './cloud-class-file';
import { cloudSourcePathOf } from './cloud-source-path';
import { readConnectorList } from './connector-list-reader';
import type { JsonSchemaDocument } from './json-schema/export-json-schema';
import { objectShapeOfDocument } from './json-schema/json-schema-part';
import { readModelSchema, readOpenSchema } from './model-schema-reader';
import { assertNoteField } from './note-recipient-reader';
import { isRawRequestSchema } from './raw-request';
import { RESOURCE_NAME_PATTERN } from './resource-names';
import type { NamedToolClass } from './skill-definition-reader';
import { isNoInputSchema } from './task-input';
import { readToolList } from './tool-list-reader';

/** What an agent step is read from beside its class. */
export interface AgentStepSources {
  readonly filePath: string;
  /** The tools of the project, which name the ones a step lists. */
  readonly projectTools: readonly NamedToolClass[];
  /** The profiles of the project, which name the one a step runs. */
  readonly projectProfiles: readonly Pick<AgentProfileDefinition, 'name' | 'profileClass' | 'agent'>[];
}

/** The step a refusal names. */
interface StepSubject {
  readonly name: string;
  readonly sources: AgentStepSources;
}

/** The name of a step's file. It is shorter than another file's, because the name of the step's task contains it. */
function nameOfStepFile(filePath: string): string {
  const fileName = cloudSourcePathOf(filePath).split('/').pop() ?? '';
  const name = fileName.replace(/\.ts$/, '');
  if (!RESOURCE_NAME_PATTERN.test(name) || name.length > MAX_AGENT_STEP_NAME_LENGTH) {
    throw cloudFileError(filePath, `an agent step's name has 1 to ${MAX_AGENT_STEP_NAME_LENGTH} lowercase letters, digits or inner dashes.`);
  }
  return name;
}

function readProfile(step: WaldeAgentStep<unknown, unknown>, { name, sources }: StepSubject): Pick<AgentStepDefinition, 'profile' | 'agent'> {
  const declared: unknown = step.agent;
  if (!isWaldeAgentProfileClass(declared)) {
    const hint = isWaldeAgentClass(declared) ? ` "${declared.name}" is an agent; name one of its profiles.` : '';
    throw cloudFileError(sources.filePath, `"agent" of step "${name}" must be a class that extends WaldeAgentProfile.${hint}`);
  }
  const profile = sources.projectProfiles.find((candidate) => candidate.profileClass === declared);
  if (profile === undefined) {
    throw cloudFileError(sources.filePath, `"agent" of step "${name}" is the class "${declared.name}", which no file of dev/cloud/src/agents exports.`);
  }
  return { profile: profile.name, agent: profile.agent };
}

function readGoal(step: WaldeAgentStep<unknown, unknown>, { name, sources }: StepSubject): string {
  const goal: unknown = step.goal;
  if (typeof goal !== 'string' || goal.trim() === '' || goal.length > MAX_AGENT_GOAL_LENGTH) {
    throw cloudFileError(sources.filePath, `"goal" of step "${name}" must have 1 to ${MAX_AGENT_GOAL_LENGTH} characters.`);
  }
  return goal;
}

/** The helper of `WaldeInput` a schema comes from, whose values are no objects; null for every other schema. */
function helperOf(schema: unknown): string | null {
  if (isNoInputSchema(schema)) {
    return 'WaldeInput.none()';
  }
  return isRawRequestSchema(schema) ? 'WaldeInput.rawRequest()' : null;
}

/**
 * A schema of a step on its input side. A workflow maps the fields of the
 * state onto those of the step, so the schema names them, and still does once
 * a transform has made its value.
 */
function readObjectSchema(
  member: 'inputSchema' | 'outputSchema',
  schema: unknown,
  { subject: { name, sources: { filePath } }, read }: { readonly subject: StepSubject; readonly read: typeof readModelSchema },
): JsonSchemaDocument {
  const subject = `"${member}" of step "${name}"`;
  const helper = helperOf(schema);
  if (helper !== null) {
    throw cloudFileError(filePath, `${subject} is ${helper}. An agent step needs an object: use z.object({...}).`);
  }
  const document = read(schema, { filePath, subject, side: 'input', isObject: true });
  if (objectShapeOfDocument(document) === null) {
    throw cloudFileError(filePath, `${subject} must be a z.object({...}), which names its fields.`);
  }
  // What the model is given is the input side, so this side may be incomplete, as a transform of a field makes it.
  if (objectShapeOfDocument(readOpenSchema(schema, { filePath, subject, side: 'output', isObject: false })) === null) {
    throw cloudFileError(filePath, `${subject} must be a z.object({...}) also once it has parsed a value. Transform its fields, not the object.`);
  }
  return document;
}

/**
 * `AgentStepDefinitionReader` turns an agent step into data, as
 * `AgentProfileDefinitionReader` does for profiles. Both methods throw
 * `WaldeConfigurationError` on the first broken rule, with a message that
 * starts with the file. That a tool of the step is not one of the agent's too
 * is `composeAgent`'s rule, and `resolveRunConnectors`'s for the tools of
 * connectors.
 */
export class AgentStepDefinitionReader {
  fromModule(moduleNamespace: object, sources: AgentStepSources): AgentStepDefinition {
    nameOfStepFile(sources.filePath);
    const stepClass = readClassOfFile({
      moduleNamespace,
      filePath: sources.filePath,
      baseClassName: 'WaldeAgentStep',
      isClass: isWaldeAgentStepClass,
    });
    return this.fromClass(stepClass, sources);
  }

  fromClass(stepClass: WaldeAgentStepClass, sources: AgentStepSources): AgentStepDefinition {
    const { filePath, projectTools } = sources;
    const name = nameOfStepFile(filePath);
    const step = this.instantiate(stepClass, name, filePath);
    const subject: StepSubject = { name, sources };
    const definition = Object.freeze({
      name,
      stepClass,
      ...readProfile(step, subject),
      goal: readGoal(step, subject),
      ...readToolList(step.tools, { filePath, owner: `step "${name}"`, projectTools }),
      connectors: readConnectorList(step.connectors, { filePath, owner: `step "${name}"` }),
      inputJsonSchema: readObjectSchema('inputSchema', step.inputSchema, { subject, read: readOpenSchema }),
      outputJsonSchema: readObjectSchema('outputSchema', step.outputSchema, { subject, read: readModelSchema }),
    });
    definition.notes.forEach((recipient) => assertNoteField(recipient, { name, filePath, inputJsonSchema: definition.inputJsonSchema }));
    return definition;
  }

  private instantiate(stepClass: WaldeAgentStepClass, name: string, filePath: string): WaldeAgentStep<unknown, unknown> {
    try {
      return new stepClass();
    } catch (error) {
      throw cloudFileError(filePath, `step "${name}" cannot be created: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
