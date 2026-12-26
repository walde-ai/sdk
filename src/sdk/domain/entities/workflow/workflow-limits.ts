/**
 * The limits and patterns of a workflow definition. The API keeps its own
 * copy (`packages/api/src/domain/entities/workflow/workflow-limits.ts`), and
 * a test of the API runs that copy against this file, so this module imports
 * nothing.
 */

/** The most workflows one site has. */
export const MAX_WORKFLOWS_PER_SITE = 50;

/** The most steps one workflow has. */
export const MAX_WORKFLOW_STEPS = 100;

/** The most transitions one workflow has, a row that leaves several steps counted once for each of them. */
export const MAX_WORKFLOW_TRANSITIONS = 200;

/** The most version classes one workflow has. */
export const MAX_WORKFLOW_VERSION_CLASSES = 50;

/** The most characters (UTF-16 code units) the name of a version class has. */
export const MAX_WORKFLOW_VERSION_NAME_CHARS = 64;

/** The most triggers one workflow has. */
export const MAX_TRIGGERS_PER_WORKFLOW = 10;

/** The most characters (UTF-16 code units) of the title and of the description that a conversation trigger has. */
export const MAX_CONVERSATION_TITLE_CHARS = 40;
export const MAX_CONVERSATION_DESCRIPTION_CHARS = 300;

/** The most bytes the `input` of a conversation trigger takes, as JSON Schema in UTF-8. */
export const MAX_CONVERSATION_INPUT_BYTES = 16_384;

/** The most characters (UTF-16 code units) of the request that Walde's agent writes, and the most files that go with it. */
export const MAX_CONVERSATION_MESSAGE_CHARS = 300;
export const MAX_CONVERSATION_FILES = 10;

/** The most bytes one compiled definition takes, as JSON in UTF-8. */
export const MAX_WORKFLOW_DEFINITION_BYTES = 262_144;

/** The most objects and arrays inside each other in one compiled definition, itself included. */
export const MAX_WORKFLOW_DEFINITION_DEPTH = 100;

/** The most characters (UTF-16 code units) the reason of an escalation has. */
export const MAX_ESCALATION_REASON_CHARS = 500;

/** The most further attempts a step may ask for after its first. */
export const MAX_STEP_RETRIES = 10;

/** The longest delay before another attempt, and the longest that a step may ask for before the first of them. */
export const MAX_RETRY_DELAY_SECONDS = 900;

/** The longest timeout of a step: 365 days. */
export const MAX_STEP_TIMEOUT_SECONDS = 31_536_000;

/** The shortest and the longest timeout of a step that waits for a person, who talks with its agent or answers its question: a minute, and the 30 days that a conversation lasts at most. */
export const MIN_CONVERSATION_STEP_TIMEOUT_SECONDS = 60;
export const MAX_CONVERSATION_STEP_TIMEOUT_SECONDS = 2_592_000;

/** The longest wait of a step that waits for a duration or until a time: 365 days. */
export const MAX_WAIT_SECONDS = 31_536_000;

/** What ends a line, which a reason does not hold. */
export const LINE_BREAK_PATTERN = /[\r\n\u2028\u2029]/;

/** The key of a step: a letter, then up to 63 letters or digits. */
export const WORKFLOW_STEP_KEY_PATTERN = /^[A-Za-z][A-Za-z0-9]{0,63}$/;
