import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { WaldeApi } from './api';
import {
  WALDE_PRESET_CHECK,
  WaldePreset,
  type WaldePresetApiClass,
  type WaldePresetClass,
} from './preset';
import { RESOURCE_NAME_PATTERN } from './resource-names';
import { WaldeStore, type WaldeStoreClass } from './store';
import { WaldeUserPool, type WaldeUserPoolClass } from './user-pool';

const PRESET_FILE_EXTENSION = '.ts';

/**
 * The rules the push enforces on a preset file, in the words its refusal
 * messages quote.
 */
const PRESET_FILE_RULES: Readonly<Record<number, string>> = Object.freeze({
  1: 'export exactly one class that extends WaldePreset, by name and never as the default export (the file may also export constants and types)',
  2: 'declare stores as an array of classes that extend WaldeStore',
  3: 'declare userPools as an array of classes that extend WaldeUserPool',
  4: 'declare apis as a plain object whose keys are API keys (lowercase letters, digits or dashes, so that "<preset>-<key>" is one to sixty of them and never starts or ends with a dash) and whose values are classes that extend WaldeApi',
});

/** One API a preset contributes, deployed as the task `<preset>-<key>`. */
export interface PresetApiDefinition {
  /** The key the preset's `apis` member maps the API under. */
  readonly key: string;
  /** The task name the API is deployed under: `<preset>-<key>`. */
  readonly name: string;
  readonly apiClass: WaldePresetApiClass;
}

export interface PresetDefinitionParams {
  readonly presetClass: WaldePresetClass;
  /** The name the file exports the class under. */
  readonly exportName: string;
  readonly name: string;
  readonly filePath: string;
  readonly stores: readonly WaldeStoreClass[];
  readonly userPools: readonly WaldeUserPoolClass[];
  readonly apis: readonly PresetApiDefinition[];
}

/**
 * `PresetDefinition`, what a preset file resolves to: the preset's name (its
 * file name), the class, and the store classes, pool classes, and APIs it
 * contributes. The push turns each contribution into an ordinary store, user
 * pool, or task; nothing of the preset itself reaches the platform.
 */
export class PresetDefinition {
  public readonly presetClass: WaldePresetClass;
  public readonly exportName: string;
  public readonly name: string;
  public readonly filePath: string;
  public readonly stores: readonly WaldeStoreClass[];
  public readonly userPools: readonly WaldeUserPoolClass[];
  public readonly apis: readonly PresetApiDefinition[];

  constructor(params: PresetDefinitionParams) {
    this.presetClass = params.presetClass;
    this.exportName = params.exportName;
    this.name = params.name;
    this.filePath = params.filePath;
    this.stores = Object.freeze([...params.stores]);
    this.userPools = Object.freeze([...params.userPools]);
    this.apis = Object.freeze(params.apis.map((api) => Object.freeze({ ...api })));
  }
}

type ReportViolation = (rule: number, detail: string) => WaldeConfigurationError;

/** Whether a value is a class that extends `WaldePreset`. */
export function isWaldePresetClass(value: unknown): value is WaldePresetClass & typeof WaldePreset {
  return (
    typeof value === 'function' &&
    value !== WaldePreset &&
    (value as { prototype?: unknown }).prototype instanceof WaldePreset
  );
}

function isSubclassOf(value: unknown, base: abstract new (...args: never[]) => unknown): boolean {
  return (
    typeof value === 'function' &&
    value !== base &&
    (value as { prototype?: unknown }).prototype instanceof base
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function describeValue(value: unknown): string {
  if (typeof value === 'function') {
    return `the class or function "${value.name || '(anonymous)'}"`;
  }
  if (value === null) {
    return 'null';
  }
  if (value === undefined) {
    return 'undefined';
  }
  return Array.isArray(value) ? 'an array' : typeof value;
}

function fileViolation(filePath: string): ReportViolation {
  return (rule, detail): WaldeConfigurationError =>
    new WaldeConfigurationError(
      `Preset file "${filePath}" breaks rule ${rule}: a preset file must ${PRESET_FILE_RULES[rule]}. ${detail}`,
      { filePath, rule },
    );
}

/**
 * The name of a preset: the stem of its file, with the rule every resource
 * name follows.
 */
export function presetNameFromFilePath(filePath: string): string {
  const fileName = filePath.split(/[\\/]/).pop() ?? '';
  const stem = fileName.endsWith(PRESET_FILE_EXTENSION)
    ? fileName.slice(0, -PRESET_FILE_EXTENSION.length)
    : '';
  if (!RESOURCE_NAME_PATTERN.test(stem)) {
    throw new WaldeConfigurationError(
      `Preset file "${filePath}" breaks the preset name rule: a preset is named by its file, "<name>.ts", where <name> is one to sixty lowercase letters, digits or dashes and never starts or ends with a dash.`,
      { filePath },
    );
  }
  return stem;
}

/**
 * A failure while a preset computes its members (a native preset building
 * its pool, for example), restated so it names the preset file.
 */
function namingFile(filePath: string, error: unknown): WaldeConfigurationError {
  const message = error instanceof Error ? error.message : String(error);
  return new WaldeConfigurationError(`Preset file "${filePath}": ${message}`, { filePath, cause: error });
}

function findPresetClass(moduleNamespace: object, report: ReportViolation): WaldePresetClass {
  const defaultExport = (moduleNamespace as { default?: unknown }).default;
  if (isWaldePresetClass(defaultExport)) {
    throw report(1, `The preset class "${defaultExport.name}" is the default export; export it by name instead.`);
  }
  const presetClasses = Object.values(moduleNamespace as Record<string, unknown>).filter(isWaldePresetClass);
  if (presetClasses.length === 0) {
    throw report(1, 'The file exports no class that extends WaldePreset.');
  }
  if (presetClasses.length > 1) {
    throw report(
      1,
      `The file exports ${presetClasses.length} classes that extend WaldePreset (${presetClasses.map((presetClass): string => `"${presetClass.name}"`).join(', ')}); export exactly one.`,
    );
  }
  return presetClasses[0];
}

function readMember(presetClass: WaldePresetClass, member: 'stores' | 'userPools' | 'apis', filePath: string): unknown {
  try {
    return (presetClass as unknown as Record<string, unknown>)[member];
  } catch (error) {
    throw namingFile(filePath, error);
  }
}

function readClassList<T>(
  raw: unknown,
  member: 'stores' | 'userPools',
  rule: number,
  base: abstract new (...args: never[]) => unknown,
  report: ReportViolation,
): readonly T[] {
  if (!Array.isArray(raw)) {
    throw report(rule, `${member} is ${describeValue(raw)}.`);
  }
  raw.forEach((entry: unknown, index: number): void => {
    if (!isSubclassOf(entry, base)) {
      throw report(rule, `${member}[${index}] is ${describeValue(entry)}.`);
    }
  });
  return raw as readonly T[];
}

function readApis(raw: unknown, presetName: string, report: ReportViolation): readonly PresetApiDefinition[] {
  if (!isPlainObject(raw)) {
    throw report(4, `apis is ${describeValue(raw)}.`);
  }
  const apis: PresetApiDefinition[] = [];
  for (const [key, apiClass] of Object.entries(raw)) {
    const name = `${presetName}-${key}`;
    if (!RESOURCE_NAME_PATTERN.test(key) || !RESOURCE_NAME_PATTERN.test(name)) {
      throw report(4, `The API key "${key}" makes the task name "${name}", which breaks the rule.`);
    }
    if (!isSubclassOf(apiClass, WaldeApi)) {
      throw report(4, `apis.${key} is ${describeValue(apiClass)}.`);
    }
    apis.push({ key, name, apiClass: apiClass as WaldePresetApiClass });
  }
  return apis.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
}

/**
 * `PresetDefinitionReader` is the single place that turns a preset file into
 * data. It follows `UserPoolDefinitionReader`: a broken rule throws
 * `WaldeConfigurationError` naming the file and the rule.
 */
export class PresetDefinitionReader {
  fromModule(moduleNamespace: object, filePath: string): PresetDefinition {
    const presetName = presetNameFromFilePath(filePath);
    const report = fileViolation(filePath);
    const presetClass = findPresetClass(moduleNamespace, report);

    // A native preset refuses an invalid combination of its own settings
    // before any member is computed from them.
    const check = (presetClass as unknown as Record<symbol, unknown>)[WALDE_PRESET_CHECK];
    if (typeof check === 'function') {
      try {
        (check as (name: string) => void).call(presetClass, presetName);
      } catch (error) {
        throw namingFile(filePath, error);
      }
    }

    const stores = readClassList<WaldeStoreClass>(readMember(presetClass, 'stores', filePath), 'stores', 2, WaldeStore, report);
    const userPools = readClassList<WaldeUserPoolClass>(
      readMember(presetClass, 'userPools', filePath),
      'userPools',
      3,
      WaldeUserPool,
      report,
    );
    const apis = readApis(readMember(presetClass, 'apis', filePath), presetName, report);

    const exportName = Object.keys(moduleNamespace).find(
      (key) => key !== 'default' && (moduleNamespace as Record<string, unknown>)[key] === presetClass,
    ) ?? presetClass.name;

    return new PresetDefinition({ presetClass, exportName, name: presetName, filePath, stores, userPools, apis });
  }
}

/**
 * Read a preset module: the push's generated descriptor entry and
 * `walde dev` call it for every `.ts` file directly under
 * `dev/cloud/src/presets/`.
 */
export function readPresetModule(moduleNamespace: object, filePath: string): PresetDefinition {
  return new PresetDefinitionReader().fromModule(moduleNamespace, filePath);
}

/**
 * The class of one API a preset contributes, read from the preset module the
 * way the push read it. A task bundle of a preset API calls it at cold start
 * to find the class it wraps; it names the preset by its name, never by a
 * path, so a bundle's bytes do not depend on where it was built.
 */
export function presetApiClass(moduleNamespace: object, presetName: string, key: string): WaldePresetApiClass {
  const presetClass = findPresetClass(moduleNamespace, fileViolation(`${presetName}${PRESET_FILE_EXTENSION}`));
  const apis = (presetClass as unknown as Record<string, unknown>).apis;
  const apiClass = isPlainObject(apis) ? apis[key] : undefined;
  if (!isSubclassOf(apiClass, WaldeApi)) {
    throw new WaldeConfigurationError(
      `The preset "${presetName}" contributes no API under the key "${key}".`,
      { presetName, key },
    );
  }
  return apiClass as WaldePresetApiClass;
}

/**
 * The project's user pool classes: those of the user-pools directory, then
 * each preset's, every class counted once by identity, so a pool a preset
 * hands over from the user-pools directory is the same pool.
 */
export function collectProjectUserPools(
  userPoolClasses: readonly WaldeUserPoolClass[],
  presetModules: readonly object[],
): readonly WaldeUserPoolClass[] {
  const seen = new Set<WaldeUserPoolClass>();
  const pools: WaldeUserPoolClass[] = [];
  const add = (poolClass: WaldeUserPoolClass): void => {
    if (!seen.has(poolClass)) {
      seen.add(poolClass);
      pools.push(poolClass);
    }
  };
  userPoolClasses.forEach(add);
  for (const moduleNamespace of presetModules) {
    const presetClass = Object.values(moduleNamespace as Record<string, unknown>).find(isWaldePresetClass);
    const declared = presetClass === undefined ? undefined : (presetClass as unknown as Record<string, unknown>).userPools;
    if (Array.isArray(declared)) {
      declared.filter((entry): entry is WaldeUserPoolClass => isSubclassOf(entry, WaldeUserPool)).forEach(add);
    }
  }
  return Object.freeze(pools);
}
