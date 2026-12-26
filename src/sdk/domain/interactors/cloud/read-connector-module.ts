import { ConnectorDefinitionReader } from '@/sdk/domain/entities/connector-definition-reader';
import type { ConnectorToolDefinition } from '@/sdk/domain/entities/connector-definition';
import { MAX_CONNECTOR_TOOL_TIMEOUT_SECONDS, connectorToolLabelOf } from '@/sdk/domain/entities/connector-naming';
import { PUBLIC_CLOUD_API_AUTH_RULE } from '@/sdk/domain/entities/cloud-api-auth-rule';
import { skillDocumentPathOf } from '@/sdk/domain/entities/skill-document';
import { RUNTIME_BRAND } from '@/sdk/domain/entities/task-runtime-declaration';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { CloudConnectorDescriptor, CloudTaskDescriptor, CloudTaskRuntimeDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import type { ISkillDocumentReader } from '@/sdk/domain/ports/out/skill-document-reader';
import { readTaskRuntime } from './read-task-runtime';

/** The kinds of runtime that are a Lambda; every other kind a factory creates is a container. */
const LAMBDA_RUNTIME_KINDS: readonly unknown[] = ['dedicated', 'grouped', 'pooled'] satisfies CloudTaskRuntimeDescriptor['kind'][];

function readRuntime(connector: string, tool: ConnectorToolDefinition, filePath: string): CloudTaskRuntimeDescriptor {
  const label = connectorToolLabelOf(connector, tool.key);
  const declared = tool.runtime as { readonly [RUNTIME_BRAND]?: unknown; readonly kind?: unknown } | undefined;
  if (declared?.[RUNTIME_BRAND] === true && !LAMBDA_RUNTIME_KINDS.includes(declared.kind)) {
    throw new WaldeConfigurationError(
      `The tool ${label} names a container runtime. A connector's tool runs on a Lambda only.`,
      { connector, tool: tool.key },
    );
  }
  const runtime = readTaskRuntime({ instance: { runtime: tool.runtime }, filePath, triggerKinds: [] });
  if (runtime.timeoutSeconds > MAX_CONNECTOR_TOOL_TIMEOUT_SECONDS) {
    throw new WaldeConfigurationError(
      `The tool ${label} allows ${runtime.timeoutSeconds} seconds. A connector's tool runs for at most ${MAX_CONNECTOR_TOOL_TIMEOUT_SECONDS}.`,
      { connector, tool: tool.key },
    );
  }
  return runtime;
}

/**
 * The connector of a file as plain data, with its `SKILL.md`, which the
 * reader given reads. The push's generated descriptor entry calls it inside
 * the child process, which writes what it answers as JSON.
 */
export function readConnectorModule(moduleNamespace: object, filePath: string, documentReader: ISkillDocumentReader): CloudConnectorDescriptor {
  const document = documentReader.read(skillDocumentPathOf(filePath));
  const { connectorClass, tools, ...definition } = new ConnectorDefinitionReader().fromModule(moduleNamespace, { filePath, document });
  return Object.freeze({
    ...definition,
    filePath,
    className: connectorClass.name,
    tools: Object.freeze(tools.map((tool) => Object.freeze({ ...tool, runtime: readRuntime(definition.name, tool, filePath) }))),
  });
}

/** The tasks a connector deploys as, one per tool: without triggers and permissions, with the connector's environment. */
export function connectorTaskDescriptorsOf(connector: CloudConnectorDescriptor): CloudTaskDescriptor[] {
  return connector.tools.map((tool) => ({
    name: tool.taskName,
    kind: 'connector-tool',
    triggers: [],
    permissions: [],
    auth: PUBLIC_CLOUD_API_AUTH_RULE,
    environment: connector.environment,
    runtime: tool.runtime,
  }));
}
