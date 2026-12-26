import { realpathSync } from 'fs';
import path from 'path';

import type { Plugin } from 'esbuild';

import { kebabToPascal } from '@/sdk/domain/entities/resource-names';
import { WaldeConfigurationError } from '@/sdk/domain/errors';

const PLUGIN_NAME = 'walde-connector-stubs';

/** Marks, in a bundle, an export of a connector's file that the code of an agent uses and that is not there. */
const MISSING_EXPORT_MARK = 'walde-missing-connector-export';
const MISSING_EXPORT_PATTERN = new RegExp(`${MISSING_EXPORT_MARK}:([^:"]+):([^"]+)"`);

/** The registered symbol under which a stub leaves, on the global object, the first misuse of a connector, for the check before the upload. */
export const CONNECTOR_MISUSE_SYMBOL = 'walde.connector-misuse';

/** One connector file of the project, with the names it exports. */
export interface ConnectorStubFile {
  /** As an absolute path. */
  readonly filePath: string;
  readonly exportNames: readonly string[];
}

export interface ConnectorStubParams {
  readonly files: readonly ConnectorStubFile[];
  /** The module of the SDK that the bundles of the build import. */
  readonly sdkNodeModulePath: string;
}

function classNameOf(filePath: string): string {
  return kebabToPascal(path.parse(filePath).name);
}

/**
 * The source that stands for a connector's file in the bundle of an agent. The
 * agent's own file imports the class for `use()` alone, so the class has
 * nothing else: no tool, no handler and no name of a secret. A member that
 * only the real class or its instances have throws, because its value is not
 * there, and leaves a mark that no `catch` of the agent's code can hide. Every other export is a constant that esbuild drops unless the
 * agent's code uses it, and whose mark then refuses the bundle.
 */
function stubSourceOf({ filePath, exportNames }: ConnectorStubFile, sdkNodeModulePath: string): string {
  const { name } = path.parse(filePath);
  const className = classNameOf(filePath);
  const missing = exportNames.filter((exportName) => exportName !== className);
  return [
    `import { WaldeConnector } from ${JSON.stringify(sdkNodeModulePath)};`,
    'const guard = (isMissing) => ({',
    '  get(target, member, receiver) {',
    "    if (typeof member === 'string' && isMissing(target, member)) {",
    `      const message = 'The code of an agent reads "' + member + '" of the class ${className} of connectors/${name}.ts. An agent has only its use(). Move the value to a file under lib/.';`,
    `      globalThis[Symbol.for('${CONNECTOR_MISUSE_SYMBOL}')] ??= message;`,
    '      throw new Error(message);',
    '    }',
    '    return Reflect.get(target, member, receiver);',
    '  },',
    '});',
    "const instanceGuard = guard((target, member) => member === 'tools' || member === 'environment' || !(member in target));",
    `export const ${className} = new Proxy(class ${className} extends WaldeConnector {`,
    '  constructor() { super(); return new Proxy(this, instanceGuard); }',
    '}, guard((target, member) => !(member in target)));',
    'function missingExport(mark) { throw new Error(mark); }',
    ...missing.flatMap((exportName, index) => [
      `const missing${index} = /* @__PURE__ */ missingExport(${JSON.stringify(`${MISSING_EXPORT_MARK}:${name}:${exportName}`)});`,
      `export { missing${index} as ${JSON.stringify(exportName)} };`,
    ]),
    '',
  ].join('\n');
}

/** The plugin that serves the stub of each connector in place of its file, whichever module imports it. */
export function connectorStubPlugin({ files, sdkNodeModulePath }: ConnectorStubParams): Plugin {
  const byPath = new Map(files.map((file) => [realpathSync(file.filePath), file]));
  return {
    name: PLUGIN_NAME,
    setup(pluginBuild): void {
      pluginBuild.onLoad({ filter: /\.ts$/, namespace: 'file' }, ({ path: filePath }) => {
        const file = byPath.get(filePath);
        return file === undefined ? undefined : { contents: stubSourceOf(file, sdkNodeModulePath), loader: 'js', resolveDir: path.dirname(filePath) };
      });
    },
  };
}

/** The refusal for the bundle of an agent whose code uses more of a connector's file than its class, or null. */
export function connectorImportRefusalOf(bundle: Uint8Array, agentName: string): WaldeConfigurationError | null {
  const [, connector, exportName] = MISSING_EXPORT_PATTERN.exec(Buffer.from(bundle).toString('utf8')) ?? [];
  return connector === undefined || exportName === undefined
    ? null
    : new WaldeConfigurationError(
      `The cloud code cannot be pushed. The code of the agent "${agentName}" uses "${exportName}" of connectors/${connector}.ts. An agent can use only the class of a connector. Move "${exportName}" to a file under lib/, and import the class by its name: import { ${kebabToPascal(connector)} }. An "export * as", a destructured "import *", a require() and an import() use the whole file.`,
      { agent: agentName, connector, name: exportName },
    );
}
