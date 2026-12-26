/** The largest JSON text of an output that travels inside the result of a step. The engine applies the same limit to an input. */
export const MAX_INLINE_STEP_PAYLOAD_BYTES = 65_536;

/** The largest JSON text of an output that a step may return. */
export const MAX_STEP_OUTPUT_BYTES = 1_048_576;

/** How many lists and objects an output may hold inside each other. The engine refuses one more. */
export const MAX_STEP_OUTPUT_DEPTH = 200;

/** The longest message of a failed step, in characters. */
export const MAX_STEP_ERROR_MESSAGE_CHARS = 2_000;
