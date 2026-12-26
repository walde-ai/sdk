/**
 * The names a connector's tool gets from its connector and its key. The
 * platform computes them again when it reads the manifest
 * (`packages/api/src/domain/entities/connector/connector-tool-names.ts`), and
 * a parity test transpiles this file on its own, so it imports nothing.
 */

/** A tool's key: a lowercase letter, then letters and digits. */
export const CONNECTOR_TOOL_KEY_PATTERN = /^[a-z][A-Za-z0-9]*$/;

/** The most characters of the name a model reads. */
export const MAX_CONNECTOR_TOOL_NAME_LENGTH = 64;

/** The most characters of a task name. */
export const MAX_CONNECTOR_TASK_NAME_LENGTH = 60;

/**
 * The longest run of a connector's tool. The platform's caller has 900
 * seconds: up to 60 pass before the call starts, and the last 60 cover its
 * end and the record.
 */
export const MAX_CONNECTOR_TOOL_TIMEOUT_SECONDS = 780;

/** The name a model reads for a tool: `stripe__refundPayment`. */
export function connectorToolNameOf(connector: string, toolKey: string): string {
  return `${connector}__${toolKey}`;
}

/** The task a tool deploys as: `stripe-refund-payment`. */
export function connectorTaskNameOf(connector: string, toolKey: string): string {
  return `${connector}-${toolKey.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
}

/** How a message and a log line name a tool: `stripe.refundPayment`. */
export function connectorToolLabelOf(connector: string, toolKey: string): string {
  return `${connector}.${toolKey}`;
}
