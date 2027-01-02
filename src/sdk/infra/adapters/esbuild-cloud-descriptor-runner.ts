import { promises as fs, readFileSync } from 'fs';
import { createRequire } from 'module';
import path from 'path';

import { WaldeConfigurationError, WaldeSystemError } from '@/sdk/domain/errors';
import { FILE_NOT_LOADED } from '@/sdk/domain/entities/cloud-class-file';
import { cloudSourcePathOf } from '@/sdk/domain/entities/cloud-source-path';
import { kebabToPascal } from '@/sdk/domain/entities/store-definition-reader';
import { WORKFLOW_DEFINITION_API_VERSION } from '@/sdk/domain/entities/workflow/compiled-workflow';
import { versionsFileOfWorkflow } from '@/sdk/domain/entities/workflow/workflow-versions-file';
import { findCloudPackageDirectory } from '@/sdk/infra/adapters/cloud-package-directory';
import { runNodeChild, type NodeChildOutcome } from '@/sdk/infra/adapters/run-node-child';
import type {
  CloudDescriptorRunInput,
  CloudDescriptorRunOutput,
  CloudTaskSourceFile,
  ICloudDescriptorRunner,
  UnreadCloudDirectory,
} from '@/sdk/domain/ports/out/cloud-descriptor-runner';

/**
 * How long the push waits for the project's modules to answer. The push
 * gives the child process sixty seconds: a module that hangs or waits at
 * import must fail the push instead of blocking it.
 */
export const CLOUD_DESCRIPTOR_TIMEOUT_MS = 60_000;

const TEMP_DIRECTORY_PREFIX = 'walde-cloud-descriptor-';

export interface EsbuildCloudDescriptorRunnerParams {
  /** How long the child process may run before the push kills it. */
  timeoutMs: number;
  /** The Node binary the child runs with: the one executing the push. */
  nodeExecutablePath: string;
  /** The directory each run creates its own temporary directory under; it must exist. */
  temporaryRootDirectory: string;
}

function quote(value: string): string {
  return JSON.stringify(value);
}

/** What a failure adds when the project's SDK is older than this CLI. */
const OLDER_SDK_ADVICE = ' The @walde.ai/sdk installed in dev/cloud is older than this CLI. If the file uses something newer, update @walde.ai/sdk in the project and push it again.';

/** The expression that loads a module, whose error names the file when it throws. */
function loadOf(filePath: string): string {
  return `load(${quote(cloudSourcePathOf(filePath))}, () => require(${quote(filePath)}))`;
}

/**
 * The generated entry. Every store, user pool and preset file is imported as
 * a module namespace and every task file by the name of its class, and each
 * is loaded on its own so a module that fails to load is reported against
 * its file instead of taking the whole descriptor down. The SDK calls are
 * the validators the push and the run time share. Presets load after the
 * user pool files and before the default pool resolves, so a preset's pool
 * counts toward the project's pools and its API can name it in `auth`; a
 * class a preset lists that a file already declared is counted once, by
 * identity, and keeps that file. Each store, user pool and task name belongs
 * to one file. The descriptor is written to the output file the child
 * receives, and nothing else is printed.
 */
function buildEntrySource(input: {
  sdkEntryPath: string;
  outputPath: string;
  storeFilePaths: readonly string[];
  chartFilePaths: readonly string[];
  ledgerFilePaths: readonly string[];
  fileFilePaths: readonly string[];
  toolFilePaths: readonly string[];
  skillFilePaths: readonly string[];
  connectorFilePaths: readonly string[];
  agentFilePaths: readonly string[];
  stepFilePaths: readonly string[];
  agentStepInput: CloudDescriptorRunInput['agentStepInput'];
  feedFilePaths: readonly string[];
  caseCategoriesFilePaths: readonly string[];
  whatsappTemplateFilePaths: readonly string[];
  workflowFilePaths: readonly string[];
  workflowVersionsFilePaths: readonly string[];
  userPoolFilePaths: readonly string[];
  presetFilePaths: readonly string[];
  taskFilePaths: readonly CloudTaskSourceFile[];
}): string {
  const loaders: string[] = [];
  const lines: string[] = [
    `const sdk = require(${quote(input.sdkEntryPath)});`,
    "const fs = require('node:fs');",
    'const output = { stores: [], charts: [], ledgers: [], files: [], tools: [], skills: [], connectors: [], agents: [], agentProfiles: [], agentSteps: [], feeds: [], workflows: [], caseCategories: [], whatsappTemplates: [], userPools: [], tasks: [], taskFiles: {}, userPoolFiles: {}, storeFiles: {}, presetApis: [], presetUserPools: [], failures: [] };',
    'const loadedChartClasses = [];',
    'const loadedTools = [];',
    'const loadedSkills = [];',
    'const readConnectors = [];',
    'const agentModules = [];',
    'const stepModules = [];',
    'const loadedSteps = [];',
    'const loadedTasks = [];',
    'let caseCategories = null;',
    'const loadedUserPoolDefs = [];',
    'const seenStoreClasses = new Set();',
    'const seenUserPoolClasses = new Set();',
    'const loadedPresets = [];',
    'let resolvedAuthPools = null;',
    // An SDK that lacks a reader predates this CLI, so its own refusal of something newer does not say what to do.
    // The readers of the steps and the workflows are older than the callback steps, the loops, the waits and two of the triggers, so those are asked for too.
    "const knowsLoops = typeof sdk.WaldeStep?.forEach === 'function';",
    `const isOlderSdk = !knowsLoops || typeof sdk.WaldeTrigger?.whatsapp !== 'function' || typeof sdk.WaldeTrigger.conversation !== 'function' || typeof sdk.WaldeStep.wait !== 'function' || ${JSON.stringify([...Object.values(DIRECTORY_READERS), 'WaldeCallbackStep'])}.some((name) => typeof sdk[name] !== 'function');`,
    `const tooOldToRead = (file) => 'The @walde.ai/sdk installed in dev/cloud is too old to read "' + file + '". Update the package and push again.';`,
    'function report(file, error) {',
    '  const message = error instanceof Error ? error.message : String(error);',
    // A function this program calls and the project's older SDK does not have, such as `claimCloudName` in 0.5.0.
    "  const missing = /^sdk\\d*\\.(\\w+) is not a function$/.exec(message);",
    '  if ((missing !== null && sdk[missing[1]] === undefined) || message === tooOldToRead(file)) {',
    '    output.failures.push({ file, message: tooOldToRead(file) });',
    '    return;',
    '  }',
    `  output.failures.push({ file, message: isOlderSdk ? message.replace(/([^.!?])$/, '$1.') + ${quote(OLDER_SDK_ADVICE)} : message });`,
    '}',
    'function load(source, loadModule) {',
    '  try {',
    '    return loadModule();',
    '  } catch (error) {',
    `    throw new Error(source + ${quote(`: ${FILE_NOT_LOADED}: `)} + (error instanceof Error ? error.message : String(error)));`,
    '  }',
    '}',
  ];

  input.storeFilePaths.forEach((filePath, index): void => {
    const loader = `loadStore${index}`;
    loaders.push(loader);
    lines.push(
      `function ${loader}() {`,
      '  try {',
      `    const namespace = require(${quote(filePath)});`,
      `    const { descriptor, storeClass } = sdk.readStoreModuleWithClass(namespace, ${quote(filePath)});`,
      `    sdk.claimCloudName(output.storeFiles, 'store', descriptor.name, ${quote(filePath)});`,
      '    seenStoreClasses.add(storeClass);',
      '    output.stores.push(descriptor);',
      '  } catch (error) {',
      `    report(${quote(filePath)}, error);`,
      '  }',
      '}',
    );
  });

  input.chartFilePaths.forEach((filePath, index): void => {
    const loader = `loadChart${index}`;
    loaders.push(loader);
    lines.push(
      `function ${loader}() {`,
      '  try {',
      `    const namespace = require(${quote(filePath)});`,
      `    output.charts.push(sdk.readChartModule(namespace, ${quote(filePath)}));`,
      "    loadedChartClasses.push(...Object.values(namespace).filter((value) => typeof value === 'function' && value.prototype instanceof sdk.WaldeChartOfAccounts));",
      '  } catch (error) {',
      `    report(${quote(filePath)}, error);`,
      '  }',
      '}',
    );
  });

  // Ledgers load after charts: a ledger's chart must be one of the chart
  // classes the project's chart files exported, compared by identity.
  input.ledgerFilePaths.forEach((filePath, index): void => {
    const loader = `loadLedger${index}`;
    loaders.push(loader);
    lines.push(
      `function ${loader}() {`,
      '  try {',
      `    const namespace = require(${quote(filePath)});`,
      `    output.ledgers.push(sdk.readLedgerModule(namespace, ${quote(filePath)}, loadedChartClasses));`,
      '  } catch (error) {',
      `    report(${quote(filePath)}, error);`,
      '  }',
      '}',
    );
  });

  input.fileFilePaths.forEach((filePath, index): void => {
    const loader = `loadFiles${index}`;
    loaders.push(loader);
    lines.push(
      `function ${loader}() {`,
      '  try {',
      `    const namespace = require(${quote(filePath)});`,
      `    output.files.push(sdk.readFilesModule(namespace, ${quote(filePath)}));`,
      '  } catch (error) {',
      `    report(${quote(filePath)}, error);`,
      '  }',
      '}',
    );
  });

  input.toolFilePaths.forEach((filePath, index): void => {
    const loader = `loadTool${index}`;
    loaders.push(loader);
    lines.push(
      `function ${loader}() {`,
      '  try {',
      `    const namespace = ${loadOf(filePath)};`,
      `    const descriptor = sdk.readToolsModule(namespace, ${quote(filePath)});`,
      '    loadedTools.push({ toolClass: namespace[descriptor.className], toolName: descriptor.toolName });',
      '    output.tools.push(descriptor);',
      '  } catch (error) {',
      `    report(${quote(filePath)}, error);`,
      '  }',
      '}',
    );
  });

  // Skills load after tools: a skill's tools are named by the files of the
  // tool classes it lists, compared by identity.
  input.skillFilePaths.forEach((filePath, index): void => {
    const loader = `loadSkill${index}`;
    loaders.push(loader);
    lines.push(
      `function ${loader}() {`,
      '  try {',
      `    const namespace = ${loadOf(filePath)};`,
      `    const descriptor = sdk.readSkillsModule(namespace, ${quote(filePath)}, loadedTools);`,
      '    loadedSkills.push({ skillClass: namespace[descriptor.className], name: descriptor.name });',
      '    output.skills.push(descriptor);',
      '  } catch (error) {',
      `    report(${quote(filePath)}, error);`,
      '  }',
      '}',
    );
  });

  // Connectors are read before the agents, which name their classes. Their
  // tasks claim their names last: see below. The first SDK with connectors
  // answers `false` for a flag it does not know, whatever the tool declares.
  if (input.connectorFilePaths.length > 0) {
    lines.push(
      'function assertFlagsRead(connectorClass, descriptor) {',
      '  const { tools } = new connectorClass();',
      "  if (descriptor.tools.some((tool) => ['oncePerStep', 'readOnly'].some((flag) => tools[tool.key][flag] && tool[flag] !== true))) {",
      '    throw new Error(tooOldToRead(descriptor.filePath));',
      '  }',
      '}',
    );
  }
  input.connectorFilePaths.forEach((filePath, index): void => {
    const loader = `readConnector${index}`;
    loaders.push(loader);
    lines.push(
      `function ${loader}() {`,
      '  try {',
      `    const namespace = require(${quote(filePath)});`,
      `    const descriptor = sdk.readConnectorModule(namespace, ${quote(filePath)}, new sdk.FileSkillDocumentReader());`,
      '    assertFlagsRead(namespace[descriptor.className], descriptor);',
      '    readConnectors.push({ descriptor, connectorClass: namespace[descriptor.className] });',
      '  } catch (error) {',
      `    report(${quote(filePath)}, error);`,
      '  }',
      '}',
    );
  });
  const projectConnectors = 'readConnectors.map(({ descriptor, connectorClass }) => ({ connectorClass, name: descriptor.name, tools: descriptor.tools.map((tool) => tool.key) }))';

  // Agents load after skills, whose classes they name. The directory is read
  // whole, because a profile names an agent of another file. The reader is
  // called only for a project with agents: an older SDK does not have it.
  input.agentFilePaths.forEach((filePath, index): void => {
    const loader = `loadAgent${index}`;
    loaders.push(loader);
    lines.push(
      `function ${loader}() {`,
      '  try {',
      `    agentModules.push({ moduleNamespace: ${loadOf(filePath)}, filePath: ${quote(filePath)} });`,
      '  } catch (error) {',
      `    report(${quote(filePath)}, error);`,
      '  }',
      '}',
    );
  });
  if (input.agentFilePaths.length > 0) {
    loaders.push('readAgents');
    lines.push(
      'function readAgents() {',
      '  try {',
      `    const projectConnectors = ${projectConnectors};`,
      '    const read = sdk.readAgentsModule({ files: agentModules, projectTools: loadedTools, projectSkills: loadedSkills, projectConnectors, pushesNotes: true, pushesModelNeeds: true, pushesVoices: true, report });',
      '    output.agents.push(...read.agents);',
      '    output.agentProfiles.push(...read.profiles);',
      '  } catch (error) {',
      `    report(${quote(path.dirname(input.agentFilePaths[0]))}, error);`,
      '  }',
      '}',
    );
  }

  // Steps load after agents, whose profiles they name; the reader is called
  // only for a project with steps, as that of the agents is.
  input.stepFilePaths.forEach((filePath, index): void => {
    const loader = `loadStep${index}`;
    loaders.push(loader);
    lines.push(
      `function ${loader}() {`,
      '  try {',
      `    stepModules.push({ moduleNamespace: ${loadOf(filePath)}, filePath: ${quote(filePath)} });`,
      '  } catch (error) {',
      `    report(${quote(filePath)}, error);`,
      '  }',
      '}',
    );
  });
  if (input.stepFilePaths.length > 0) {
    loaders.push('readSteps');
    // As JSON inside a string: a key such as `__proto__` means another thing in the source of a program.
    const agentStepInput = input.agentStepInput === undefined ? 'undefined' : `JSON.parse(${quote(JSON.stringify(input.agentStepInput))})`;
    lines.push(
      'function readSteps() {',
      '  try {',
      `    const projectConnectors = ${projectConnectors};`,
      `    const read = sdk.readStepsModule({ files: stepModules, agentFiles: agentModules, projectTools: loadedTools, projectSkills: loadedSkills, projectConnectors, pushesNotes: true, pushesModelNeeds: true, pushesVoices: true, carriesConversations: true, report, agentStepInput: ${agentStepInput} });`,
      '    output.agentSteps.push(...read.agentSteps);',
      '    loadedSteps.push(...read.classes);',
      // An older SDK of the project has no such steps and answers no list of them.
      '    for (const { task, filePath } of [...(read.callbackSteps ?? []), ...(read.humanSteps ?? [])]) {',
      '      try {',
      "        sdk.claimCloudName(output.taskFiles, 'task', task.name, filePath);",
      '        output.tasks.push(task);',
      '      } catch (error) {',
      '        report(filePath, error);',
      '      }',
      '    }',
      '  } catch (error) {',
      `    report(${quote(path.dirname(input.stepFilePaths[0]))}, error);`,
      '  }',
      '}',
    );
  }

  input.userPoolFilePaths.forEach((filePath, index): void => {
    const loader = `loadUserPool${index}`;
    loaders.push(loader);
    lines.push(
      `function ${loader}() {`,
      '  try {',
      `    const namespace = require(${quote(filePath)});`,
      `    const definition = new sdk.UserPoolDefinitionReader().fromModule(namespace, ${quote(filePath)});`,
      `    const descriptor = sdk.readUserPoolModule(namespace, ${quote(filePath)});`,
      `    sdk.claimCloudName(output.userPoolFiles, 'user pool', descriptor.name, ${quote(filePath)});`,
      '    seenUserPoolClasses.add(definition.poolClass);',
      '    loadedUserPoolDefs.push(definition);',
      '    output.userPools.push(descriptor);',
      '  } catch (error) {',
      `    report(${quote(filePath)}, error);`,
      '  }',
      '}',
    );
  });

  input.presetFilePaths.forEach((filePath, index): void => {
    const loader = `loadPreset${index}`;
    const file = quote(filePath);
    loaders.push(loader);
    lines.push(
      `function ${loader}() {`,
      '  try {',
      `    const namespace = require(${file});`,
      `    const preset = sdk.readPresetModule(namespace, ${file});`,
      '    const auth = preset.presetClass.prototype instanceof sdk.WaldeAuthPreset;',
      '    preset.stores.forEach((storeClass) => {',
      '      if (seenStoreClasses.has(storeClass)) {',
      '        return;',
      '      }',
      `      const descriptor = sdk.readPresetStore(storeClass, ${file});`,
      `      sdk.claimCloudName(output.storeFiles, 'store', descriptor.name, ${file});`,
      '      seenStoreClasses.add(storeClass);',
      '      output.stores.push(descriptor);',
      '    });',
      '    preset.userPools.forEach((poolClass, poolIndex) => {',
      '      if (seenUserPoolClasses.has(poolClass)) {',
      '        return;',
      '      }',
      `      const definition = sdk.readPresetUserPool(poolClass, ${file});`,
      `      sdk.claimCloudName(output.userPoolFiles, 'user pool', definition.name, ${file});`,
      '      seenUserPoolClasses.add(poolClass);',
      '      loadedUserPoolDefs.push(definition);',
      '      output.userPools.push(sdk.userPoolDescriptorOf(definition));',
      `      output.presetUserPools.push({ pool: definition.name, preset: preset.name, presetClassName: preset.exportName, filePath: ${file}, auth, index: poolIndex });`,
      '    });',
      `    loadedPresets.push({ file: ${file}, preset });`,
      '  } catch (error) {',
      `    report(${file}, error);`,
      '  }',
      '}',
    );
  });

  // The default pool rule resolves once every pool is loaded; an API's
  // `auth` is read against the resolved pools.
  loaders.push('resolveAuthPools');
  lines.push(
    'function resolveAuthPools() {',
    '  if (output.failures.length > 0) {',
    '    return;',
    '  }',
    '  try {',
    '    const defaultPoolName = sdk.resolveDefaultUserPool(loadedUserPoolDefs.map((def) => ({',
    '      name: def.name,',
    '      declaredDefault: def.default,',
    '      filePath: output.userPoolFiles[def.name],',
    '    })));',
    '    resolvedAuthPools = loadedUserPoolDefs.map((def) => ({',
    '      name: def.name,',
    '      poolClass: def.poolClass,',
    '      groups: def.groups,',
    '      default: defaultPoolName !== null && def.name === defaultPoolName,',
    '    }));',
    '  } catch {',
    '    resolvedAuthPools = null;',
    '  }',
    '}',
  );

  // A feed's rule names pools too, so feeds load after the pools resolve.
  input.feedFilePaths.forEach((filePath, index): void => {
    const loader = `loadFeed${index}`;
    loaders.push(loader);
    lines.push(
      `function ${loader}() {`,
      '  try {',
      `    const namespace = require(${quote(filePath)});`,
      `    output.feeds.push(sdk.readFeedsModule(namespace, ${quote(filePath)}, resolvedAuthPools));`,
      '  } catch (error) {',
      `    report(${quote(filePath)}, error);`,
      '  }',
      '}',
    );
  });

  input.taskFilePaths.forEach((taskFile, index): void => {
    const loader = `loadTask${index}`;
    const filePath = taskFile.filePath;
    const name = path.parse(filePath).name;
    const className = kebabToPascal(name);
    const missing = `The file does not export a class named "${className}", the PascalCase form of its name.`;
    loaders.push(loader);
    lines.push(
      `function ${loader}() {`,
      '  try {',
      `    const namespace = require(${quote(filePath)});`,
      `    const TaskClass = namespace[${quote(className)}];`,
      "    if (typeof TaskClass !== 'function') {",
      `      throw new Error(${quote(missing)});`,
      '    }',
      `    const instance = new TaskClass();`,
      `    const descriptor = sdk.readTaskDescriptor(instance, { filePath: ${quote(filePath)}, sourceKind: ${quote(taskFile.sourceKind)}, authPools: resolvedAuthPools });`,
      `    sdk.claimCloudName(output.taskFiles, 'task', ${quote(name)}, ${quote(filePath)});`,
      '    output.tasks.push(descriptor);',
      `    loadedTasks.push({ taskClass: TaskClass, name: ${quote(name)} });`,
      '  } catch (error) {',
      `    report(${quote(filePath)}, error);`,
      '  }',
      '}',
    );
  });

  // A preset's APIs are tasks named `<preset>-<key>`, read from the preset
  // file with the reader the task files use.
  loaders.push('loadPresetApis');
  lines.push(
    'function loadPresetApis() {',
    '  for (const { file, preset } of loadedPresets) {',
    '    for (const api of preset.apis) {',
    '      try {',
    '        const instance = new api.apiClass();',
    "        const descriptor = sdk.readTaskDescriptor(instance, { filePath: file, name: api.name, sourceKind: 'tasks', authPools: resolvedAuthPools });",
    "        sdk.claimCloudName(output.taskFiles, 'task', api.name, file);",
    '        output.tasks.push(descriptor);',
    '        output.presetApis.push({ name: api.name, preset: preset.name, key: api.key, presetClassName: preset.exportName, filePath: file });',
    '      } catch (error) {',
    '        report(file, error);',
    '      }',
    '    }',
    '  }',
    '}',
  );

  input.caseCategoriesFilePaths.forEach((filePath, index): void => {
    const loader = `loadCaseCategories${index}`;
    loaders.push(loader);
    lines.push(
      `function ${loader}() {`,
      '  try {',
      `    caseCategories = sdk.readCaseCategoriesModule(() => require(${quote(filePath)}), ${quote(filePath)});`,
      '    output.caseCategories = caseCategories.paths;',
      '  } catch (error) {',
      `    report(${quote(filePath)}, error);`,
      '  }',
      '}',
    );
  });

  input.whatsappTemplateFilePaths.forEach((filePath, index): void => {
    const loader = `loadWhatsAppTemplate${index}`;
    loaders.push(loader);
    lines.push(
      `function ${loader}() {`,
      '  try {',
      `    output.whatsappTemplates.push(sdk.readWhatsAppTemplateModule(() => require(${quote(filePath)}), ${quote(filePath)}));`,
      '  } catch (error) {',
      `    report(${quote(filePath)}, error);`,
      '  }',
      '}',
    );
  });

  // Workflows load after tasks and steps: the class of a step is one the
  // project's task or step files exported, compared by identity, and so is the
  // class of the case categories. The reader is the project's and may be older
  // or newer than this entry, so it is told which definitions this CLI writes.
  const compilingCliOf = (loadVersions: string): string => `{ projectSteps: loadedSteps, definitionVersion: ${quote(WORKFLOW_DEFINITION_API_VERSION)}, loadVersions: ${loadVersions} }`;
  if (input.workflowFilePaths.length > 0) {
    // A step is known by its brand, whichever copy of the SDK built it. A reader from before the loops takes
    // one of a newer copy for a step that runs once, and says nothing.
    lines.push(
      'function assertNoLoopLost(namespace, filePath) {',
      '  if (knowsLoops) {',
      '    return;',
      '  }',
      '  for (const workflowClass of Object.values(namespace)) {',
      "    if (typeof workflowClass === 'function' && Object.values(new workflowClass().steps ?? {}).some((step) => (step?.loop ?? null) !== null)) {",
      '      throw new Error(tooOldToRead(filePath));',
      '    }',
      '  }',
      '}',
    );
  }
  input.workflowFilePaths.forEach((filePath, index): void => {
    const versionsFilePath = versionsFileOfWorkflow(filePath);
    const compilingCli = compilingCliOf(input.workflowVersionsFilePaths.includes(versionsFilePath) ? `() => require(${quote(versionsFilePath)})` : '() => ({})');
    const loader = `loadWorkflow${index}`;
    loaders.push(loader);
    lines.push(
      `function ${loader}() {`,
      '  try {',
      `    const workflow = sdk.readWorkflowModule(() => require(${quote(filePath)}), ${quote(filePath)}, loadedTasks, caseCategories, ${compilingCli});`,
      `    assertNoLoopLost(require(${quote(filePath)}), ${quote(filePath)});`,
      '    output.workflows.push(workflow);',
      '  } catch (error) {',
      `    report(${quote(filePath)}, error);`,
      '  }',
      '}',
    );
  });

  // A connector's tools are tasks named `<connector>-<tool>`. They claim their
  // names last, so that a clash is reported against the connector.
  if (input.connectorFilePaths.length > 0) {
    loaders.push('addConnectors');
    lines.push(
      'function addConnectors() {',
      '  for (const { descriptor } of readConnectors) {',
      '    try {',
      '      for (const task of sdk.connectorTaskDescriptorsOf(descriptor)) {',
      "        sdk.claimCloudName(output.taskFiles, 'task', task.name, descriptor.filePath);",
      '        output.tasks.push(task);',
      '      }',
      '      output.connectors.push(descriptor);',
      '    } catch (error) {',
      '      report(descriptor.filePath, error);',
      '    }',
      '  }',
      '}',
    );
  }

  for (const loader of loaders) {
    lines.push(`${loader}();`);
  }
  lines.push(`fs.writeFileSync(${quote(input.outputPath)}, JSON.stringify(output), 'utf8');`);
  // A module may leave a timer or a connection open; the descriptor is
  // complete, so the child leaves instead of waiting for it.
  lines.push('process.exit(0);');
  return `${lines.join('\n')}\n`;
}

/**
 * The cloud package: the nearest ancestor of the stores directory that
 * holds a `package.json`. It is the working directory the descriptor bundle
 * is built in, so the project's modules resolve their dependencies the way
 * their own build does.
 */
function requireCloudPackageDirectory(storesDirectoryPath: string): string {
  const directory = findCloudPackageDirectory(storesDirectoryPath);
  if (directory === null) {
    throw new WaldeConfigurationError(
      `No package.json was found in ${storesDirectoryPath} or in any of its ancestors. The stores directory must live inside the cloud package.`,
      { storesDirectoryPath },
    );
  }
  return directory;
}

function resolveSdkEntryPath(cloudPackageDirectory: string): string {
  try {
    return createRequire(path.join(cloudPackageDirectory, 'package.json')).resolve('@walde.ai/sdk/node');
  } catch {
    throw new WaldeConfigurationError(
      `Cannot resolve @walde.ai/sdk/node from ${cloudPackageDirectory}. ` +
      'Run the cloud package dependency install (for example `npm install` in dev/cloud) before pushing cloud code.',
      { cloudPackageDirectory },
    );
  }
}

/**
 * The SDK function that reads each directory a project may have used for its
 * own helpers before the SDK gave it a meaning. The project's installed SDK
 * may be older than the function.
 */
export const DIRECTORY_READERS: Readonly<Record<UnreadCloudDirectory, string>> = Object.freeze({
  tools: 'readToolsModule',
  skills: 'readSkillsModule',
  feeds: 'readFeedsModule',
  agents: 'readAgentsModule',
  steps: 'readStepsModule',
  connectors: 'readConnectorModule',
  workflows: 'readWorkflowModule',
  cases: 'readCaseCategoriesModule',
  templates: 'readWhatsAppTemplateModule',
});

/**
 * How a file of a directory shows that it declares something for Walde, and
 * how a refusal names it. A manifest without these resources asks the
 * platform to remove those of the site, so a directory that declares one is
 * refused instead of left out. Tools and skills are in no manifest.
 */
const DIRECTORY_DECLARATIONS: Partial<Record<UnreadCloudDirectory, readonly { readonly names: RegExp; readonly declares: string; readonly kind: string }[]>> = Object.freeze({
  feeds: [{ names: /\bWaldeFeed\b/, declares: 'a feed', kind: 'feeds' }],
  agents: [{ names: /\bWaldeAgent(Profile)?\b/, declares: 'an agent', kind: 'agents' }],
  steps: [
    { names: /\bWaldeAgentStep\b/, declares: 'an agent step', kind: 'agent steps' },
    { names: /\bWaldeCallbackStep\b/, declares: 'a callback step', kind: 'callback steps' },
  ],
  connectors: [{ names: /\bWaldeConnector\b/, declares: 'a connector', kind: 'connectors' }],
  workflows: [{ names: /\bWaldeWorkflow\b/, declares: 'a workflow', kind: 'workflows' }],
  cases: [{ names: /\bWaldeCaseCategories\b/, declares: 'case categories', kind: 'case categories' }],
  templates: [{ names: /\bWaldeWhatsAppTemplate\b/, declares: 'a WhatsApp template', kind: 'WhatsApp templates' }],
});

/** The files of each directory an older project SDK may have no reader for. */
function filesByDirectory(input: CloudDescriptorRunInput): Readonly<Record<UnreadCloudDirectory, readonly string[]>> {
  return {
    tools: input.toolFilePaths ?? [],
    skills: input.skillFilePaths ?? [],
    feeds: input.feedFilePaths ?? [],
    agents: input.agentFilePaths ?? [],
    steps: input.stepFilePaths ?? [],
    connectors: input.connectorFilePaths ?? [],
    workflows: [...(input.workflowFilePaths ?? []), ...(input.workflowVersionsFilePaths ?? [])],
    cases: input.caseCategoriesFilePaths ?? [],
    templates: input.whatsappTemplateFilePaths ?? [],
  };
}

/** The program that writes which of the readers the project's SDK exports. */
function buildReaderProbeSource(sdkEntryPath: string, outputPath: string): string {
  return [
    `const sdk = require(${quote(sdkEntryPath)});`,
    `const exported = ${JSON.stringify(Object.values(DIRECTORY_READERS))}.filter((name) => typeof sdk[name] === 'function');`,
    `require('node:fs').writeFileSync(${quote(outputPath)}, JSON.stringify(exported), 'utf8');`,
    'process.exit(0);',
    '',
  ].join('\n');
}

/** Throws unless the child finished in time and exited with status 0. */
function assertChildSucceeded(outcome: NodeChildOutcome, timeoutMs: number): void {
  if (outcome.timedOut) {
    throw new WaldeConfigurationError(
      `The cloud code did not finish within ${timeoutMs / 1000} seconds while Walde read its store, user pool and task declarations, so the push stopped it. ` +
      'A module that hangs or waits when it loads blocks every push; move that work inside the handler.',
      { timeoutMs },
    );
  }
  if (outcome.exitCode !== 0) {
    const reason = outcome.exitCode === null ? `was terminated by ${String(outcome.signal)}` : `exited with status ${outcome.exitCode}`;
    const tail = outcome.stderrTail === '' ? [] : outcome.stderrTail.split('\n');
    const report = tail.length === 0
      ? ''
      : ` Last ${tail.length} line${tail.length === 1 ? '' : 's'} of its error output:\n${tail.join('\n')}`;
    throw new WaldeConfigurationError(
      `The cloud code ${reason} before Walde finished reading its store, user pool and task declarations.${report}`,
      { exitCode: outcome.exitCode, signal: outcome.signal },
    );
  }
}

function parseOutput(outputPath: string, storesDirectoryPath: string): CloudDescriptorRunOutput {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(outputPath, 'utf8'));
  } catch {
    throw new WaldeSystemError(
      'The cloud code exited without writing the descriptor, so its store, user pool and task declarations could not be read.',
      undefined,
      { storesDirectoryPath },
    );
  }

  const candidate = parsed as Partial<CloudDescriptorRunOutput>;
  if (!Array.isArray(candidate.stores) || !Array.isArray(candidate.userPools) || !Array.isArray(candidate.tasks)
    || candidate.taskFiles === null || typeof candidate.taskFiles !== 'object'
    || candidate.userPoolFiles === null || typeof candidate.userPoolFiles !== 'object'
    || !Array.isArray(candidate.failures)) {
    throw new WaldeSystemError('The descriptor the cloud code wrote is not shaped as a descriptor', undefined, {
      storesDirectoryPath,
    });
  }
  return {
    stores: candidate.stores,
    charts: Array.isArray(candidate.charts) ? candidate.charts : [],
    ledgers: Array.isArray(candidate.ledgers) ? candidate.ledgers : [],
    files: Array.isArray(candidate.files) ? candidate.files : [],
    tools: Array.isArray(candidate.tools) ? candidate.tools : [],
    skills: Array.isArray(candidate.skills) ? candidate.skills : [],
    connectors: Array.isArray(candidate.connectors) ? candidate.connectors : [],
    // An SDK older than `connectors` refuses a class that declares them, so an absent list is an empty one. So it is with a note.
    agents: Array.isArray(candidate.agents) ? candidate.agents.map((agent) => ({ ...agent, connectors: agent.connectors ?? [], note: agent.note ?? null })) : [],
    agentProfiles: Array.isArray(candidate.agentProfiles) ? candidate.agentProfiles : [],
    agentSteps: Array.isArray(candidate.agentSteps) ? candidate.agentSteps.map((step) => ({ ...step, connectors: step.connectors ?? [], note: step.note ?? null })) : [],
    feeds: Array.isArray(candidate.feeds) ? candidate.feeds : [],
    workflows: Array.isArray(candidate.workflows) ? candidate.workflows : [],
    caseCategories: Array.isArray(candidate.caseCategories) ? candidate.caseCategories : [],
    whatsappTemplates: Array.isArray(candidate.whatsappTemplates) ? candidate.whatsappTemplates : [],
    userPools: candidate.userPools,
    tasks: candidate.tasks,
    taskFiles: candidate.taskFiles as Record<string, string>,
    userPoolFiles: candidate.userPoolFiles as Record<string, string>,
    storeFiles: (candidate.storeFiles ?? {}) as Record<string, string>,
    presetApis: Array.isArray(candidate.presetApis) ? candidate.presetApis : [],
    presetUserPools: Array.isArray(candidate.presetUserPools) ? candidate.presetUserPools : [],
    failures: candidate.failures,
  };
}

/**
 * `EsbuildCloudDescriptorRunner` evaluates the project's store and task
 * modules once and reports what they declare. It owns the generated
 * entry, the esbuild call, the child process and its timeout.
 *
 * The evaluation runs where user code already runs — the CLI on a
 * developer's machine, the tenant's deploy task, the Coder's container — so
 * it adds no principal and no credential. What changes is when top-level
 * code runs, so it is isolated: the bundle runs in a child process started
 * with the executing Node binary, the child receives the path of an output
 * file, and the parent waits a bounded time. A timeout kills the child and
 * fails the push; a non-zero exit fails it with the tail of the child's
 * standard error; what the child prints is ignored.
 */
export class EsbuildCloudDescriptorRunner implements ICloudDescriptorRunner {
  constructor(private readonly params: EsbuildCloudDescriptorRunnerParams) {}

  async run(input: CloudDescriptorRunInput): Promise<CloudDescriptorRunOutput> {
    const cloudPackageDirectory = requireCloudPackageDirectory(input.storesDirectoryPath);
    const sdkEntryPath = resolveSdkEntryPath(cloudPackageDirectory);
    const tempDirectory = await fs.mkdtemp(path.join(this.params.temporaryRootDirectory, TEMP_DIRECTORY_PREFIX));
    try {
      const entryPath = path.join(tempDirectory, 'walde-cloud-descriptor.entry.js');
      const bundlePath = path.join(tempDirectory, 'walde-cloud-descriptor.bundle.js');
      const outputPath = path.join(tempDirectory, 'walde-cloud-descriptor.output.json');
      const unreadDirectories = await this.findUnreadDirectories(input, { sdkEntryPath, cloudPackageDirectory, tempDirectory });
      await fs.writeFile(entryPath, buildEntrySource({
        sdkEntryPath,
        outputPath,
        storeFilePaths: input.storeFilePaths,
        chartFilePaths: input.chartFilePaths ?? [],
        ledgerFilePaths: input.ledgerFilePaths ?? [],
        fileFilePaths: input.fileFilePaths ?? [],
        toolFilePaths: unreadDirectories.includes('tools') ? [] : input.toolFilePaths ?? [],
        skillFilePaths: unreadDirectories.includes('skills') ? [] : input.skillFilePaths ?? [],
        connectorFilePaths: unreadDirectories.includes('connectors') ? [] : input.connectorFilePaths ?? [],
        agentFilePaths: unreadDirectories.includes('agents') ? [] : input.agentFilePaths ?? [],
        stepFilePaths: unreadDirectories.includes('steps') ? [] : input.stepFilePaths ?? [],
        agentStepInput: input.agentStepInput,
        feedFilePaths: unreadDirectories.includes('feeds') ? [] : input.feedFilePaths ?? [],
        caseCategoriesFilePaths: unreadDirectories.includes('cases') ? [] : input.caseCategoriesFilePaths ?? [],
        whatsappTemplateFilePaths: unreadDirectories.includes('templates') ? [] : input.whatsappTemplateFilePaths ?? [],
        workflowFilePaths: unreadDirectories.includes('workflows') ? [] : input.workflowFilePaths ?? [],
        workflowVersionsFilePaths: unreadDirectories.includes('workflows') ? [] : input.workflowVersionsFilePaths ?? [],
        userPoolFilePaths: input.userPoolFilePaths,
        presetFilePaths: input.presetFilePaths ?? [],
        taskFilePaths: input.taskFilePaths,
      }), 'utf8');

      const { build } = await import('esbuild');
      try {
        await build({
          entryPoints: [entryPath],
          absWorkingDir: cloudPackageDirectory,
          bundle: true,
          platform: 'node',
          format: 'cjs',
          target: 'node22',
          outfile: bundlePath,
          external: ['esbuild'],
          // Two files may declare one class name, a tool and a task of one
          // operation for example; the readers compare the name as written.
          keepNames: true,
        });
      } catch (error) {
        throw new WaldeConfigurationError(
          `The cloud code could not be compiled to read its store, user pool and task declarations. ${error instanceof Error ? error.message : String(error)}`,
          { cause: error },
        );
      }

      const outcome = await runNodeChild({
        nodeExecutablePath: this.params.nodeExecutablePath,
        args: [bundlePath, outputPath],
        cwd: cloudPackageDirectory,
        env: process.env,
        timeoutMs: this.params.timeoutMs,
      });

      assertChildSucceeded(outcome, this.params.timeoutMs);

      return { ...parseOutput(outputPath, input.storesDirectoryPath), unreadDirectories };
    } finally {
      await fs.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  /**
   * The directories the project has and its SDK exports no reader for. They
   * are left out before the bundle is built: until the project updates its
   * SDK their files are its own, and one that does not compile into the
   * bundle must not fail the push. A project without them runs no probe.
   */
  private async findUnreadDirectories(
    input: CloudDescriptorRunInput,
    paths: { sdkEntryPath: string; cloudPackageDirectory: string; tempDirectory: string },
  ): Promise<UnreadCloudDirectory[]> {
    const files = filesByDirectory(input);
    const present = (Object.keys(DIRECTORY_READERS) as UnreadCloudDirectory[])
      .filter((directory) => files[directory].length > 0 || (directory === 'skills' && (input.skillFolders ?? []).length > 0));
    if (present.length === 0) {
      return [];
    }
    const probePath = path.join(paths.tempDirectory, 'walde-sdk-readers.js');
    const outputPath = path.join(paths.tempDirectory, 'walde-sdk-readers.output.json');
    await fs.writeFile(probePath, buildReaderProbeSource(paths.sdkEntryPath, outputPath), 'utf8');
    const outcome = await runNodeChild({
      nodeExecutablePath: this.params.nodeExecutablePath,
      args: [probePath, outputPath],
      cwd: paths.cloudPackageDirectory,
      env: process.env,
      timeoutMs: this.params.timeoutMs,
    });
    assertChildSucceeded(outcome, this.params.timeoutMs);
    const exported = JSON.parse(await fs.readFile(outputPath, 'utf8')) as string[];
    const unread = present.filter((directory) => !exported.includes(DIRECTORY_READERS[directory]));
    for (const directory of unread) {
      await this.assertNothingDeclared(directory, files[directory]);
    }
    return unread;
  }

  /** Refuses a directory left unread when a file of it declares a resource of the manifest. */
  private async assertNothingDeclared(directory: UnreadCloudDirectory, filePaths: readonly string[]): Promise<void> {
    const declarations = DIRECTORY_DECLARATIONS[directory];
    if (declarations === undefined) {
      return;
    }
    for (const filePath of filePaths) {
      const source = await fs.readFile(filePath, 'utf8');
      const declaration = declarations.find(({ names }) => names.test(source));
      if (declaration !== undefined) {
        throw new WaldeConfigurationError(
          `The file "${filePath}" declares ${declaration.declares}, and the @walde.ai/sdk installed in dev/cloud does not support ${declaration.kind}. Update the package and push again.`,
          { file: filePath },
        );
      }
    }
  }
}
