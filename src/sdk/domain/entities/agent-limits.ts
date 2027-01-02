/**
 * The limits of the texts a profile and an agent step carry. `packages/api`
 * mirrors this module, and a parity test holds the two together, so the module imports nothing.
 */

/** The most characters of a chat's name. */
export const MAX_CHAT_NAME_LENGTH = 40;

/** The most characters of a chat's description. */
export const MAX_CHAT_DESCRIPTION_LENGTH = 200;

/** The most characters of the name under which the users of a user pool know the business. */
export const MAX_BUSINESS_NAME_LENGTH = 60;

/** The most characters of a model's name. */
export const MAX_AGENT_MODEL_LENGTH = 100;

/** The most characters of an agent step's goal. */
export const MAX_AGENT_GOAL_LENGTH = 20_000;

/** The most characters of an agent step's input as JSON without white space, before its schema reads it and after. A run with a longer one fails with `agent/input-too-large`. */
export const MAX_AGENT_STEP_INPUT_LENGTH = 200_000;
