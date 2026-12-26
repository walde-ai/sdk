import path from 'path';

import type { BundleAgentInput, BundleAgentStep } from '@/sdk/domain/ports/out/bundle-builder';

/** One class an agent's entry imports, as the generated source names it. */
interface ImportedClass {
  readonly reference: string;
  readonly statement: string;
}

const quote = (value: string): string => JSON.stringify(value);

function importOf(file: { readonly className: string; readonly filePath: string }, reference: string): ImportedClass {
  const importPath = path.resolve(file.filePath).split(path.sep).join(path.posix.sep);
  return { reference, statement: `import { ${file.className} as ${reference} } from ${quote(importPath)};` };
}

/** The imports of the tools of a step alone, and the list that holds them. */
function stepToolsSourceOf({ tools }: BundleAgentStep): { imports: string[]; list: string } {
  const toolImports = tools.map((tool, index) => importOf(tool, `_stepTool${index}`));
  return {
    imports: toolImports.map(({ statement }) => statement),
    list: `[${tools.map(({ fileName }, index) => `{ fileName: ${quote(fileName)}, toolClass: ${toolImports[index].reference} }`).join(', ')}]`,
  };
}

/** The import of an agent step with its tools, and the member of `createAgentBundle` that holds them. */
function stepSourceOf(step: BundleAgentStep): { imports: string[]; members: string[] } {
  const stepImport = importOf(step, '_step');
  const { imports, list } = stepToolsSourceOf(step);
  return {
    imports: [stepImport.statement, ...imports],
    members: [`  step: { name: ${quote(step.name)}, stepClass: ${stepImport.reference}, tools: ${list} },`],
  };
}

/** The imports of an agent with its tools and its skills, and the members of `createAgentBundle` that hold them. */
function agentSourceOf({ agent, tools, skills }: Pick<BundleAgentInput, 'agent' | 'tools' | 'skills'>): { imports: string[]; members: string[] } {
  const agentImport = importOf(agent, '_agent');
  const toolImports = tools.map((tool, index) => importOf(tool, `_tool${index}`));
  const skillImports = skills.map((skill, index) => importOf(skill, `_skill${index}`));
  return {
    imports: [agentImport, ...toolImports, ...skillImports].map(({ statement }) => statement),
    members: [
      `  agent: { name: ${quote(agent.name)}, agentClass: ${agentImport.reference} },`,
      '  tools: [',
      ...tools.map(({ fileName }, index) => `    { fileName: ${quote(fileName)}, toolClass: ${toolImports[index].reference} },`),
      '  ],',
      '  skills: [',
      ...skills.map(({ name, description, text }, index) =>
        `    { name: ${quote(name)}, description: ${quote(description)}, text: ${quote(text)}, skillClass: ${skillImports[index].reference} },`),
      '  ],',
    ],
  };
}

/**
 * The source of the entry of an agent's task. It exports `agentBundle`, the
 * `AgentBundleV1` the host in Walde's container image runs. No module can
 * import a `SKILL.md`, so its text is a literal of the entry.
 */
export function buildAgentEntrySource(input: { readonly agent: BundleAgentInput; readonly sdkNodeModulePath: string }): string {
  const { taskName, profile, step } = input.agent;
  const { imports, members } = agentSourceOf(input.agent);
  const profileImport = importOf(profile, '_profile');
  const stepSource = step === undefined ? { imports: [], members: [] } : stepSourceOf(step);
  return [
    ...imports,
    profileImport.statement,
    ...stepSource.imports,
    `import { createAgentBundle } from ${quote(input.sdkNodeModulePath)};`,
    'export const agentBundle = createAgentBundle({',
    `  taskName: ${quote(taskName)},`,
    ...members,
    `  profile: { name: ${quote(profile.name)}, profileClass: ${profileImport.reference} },`,
    ...stepSource.members,
    '});',
    '',
  ].join('\n');
}

/**
 * The source whose bundle is the definition of an agent: everything a run of
 * it executes, and nothing of a profile, so that two profiles of one agent
 * agree on its version. The tools of connectors it allows are in it as the
 * push resolved them: the class of a connector may decide them in its own
 * `use()`, whose code no bundle of an agent has. Only the hash of the bundle
 * is kept.
 */
export function buildAgentDefinitionEntrySource(input: { readonly agent: BundleAgentInput; readonly sdkNodeModulePath: string }): string {
  const { imports, members } = agentSourceOf(input.agent);
  const { connectors } = input.agent.agent;
  return [
    ...imports,
    `import { createAgentBundle } from ${quote(input.sdkNodeModulePath)};`,
    'export const agentDefinition = {',
    '  createAgentBundle,',
    ...members,
    ...(connectors.length > 0 ? [`  connectors: ${JSON.stringify(connectors)},`] : []),
    '};',
    '',
  ].join('\n');
}

/**
 * The source whose bundle is the definition of an agent step: its goal, its
 * two schemas as JSON Schema, the code of its own tools, the tools of
 * connectors it allows itself, and who receives its own notes. The step's class
 * is no part of it, because the class imports the profile and the agent,
 * whose versions count for themselves. Only the hash of the bundle is kept.
 */
export function buildStepDefinitionEntrySource(input: { readonly step: BundleAgentStep; readonly sdkNodeModulePath: string }): string {
  const { name, goal, inputJsonSchema, outputJsonSchema, connectors, noteRecipient } = input.step;
  const { imports, list } = stepToolsSourceOf(input.step);
  return [
    ...imports,
    `import { createAgentBundle } from ${quote(input.sdkNodeModulePath)};`,
    'export const stepDefinition = {',
    '  createAgentBundle,',
    `  ...${JSON.stringify({ name, goal, inputJsonSchema, outputJsonSchema, ...(connectors.length > 0 ? { connectors } : {}), ...(noteRecipient === null ? {} : { noteRecipient }) })},`,
    `  tools: ${list},`,
    '};',
    '',
  ].join('\n');
}
