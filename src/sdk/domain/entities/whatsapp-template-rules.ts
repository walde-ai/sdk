/**
 * The rules of a WhatsApp template that the compiler cannot see. The API
 * applies its own copy, `whatsapp-template-rules.ts` in `packages/api`, and a
 * parity test runs both on the same templates by evaluating this file on its
 * own, so the module imports nothing.
 */

/** What a template is for, in Meta's words. */
export const WHATSAPP_TEMPLATE_CATEGORIES = ['UTILITY', 'MARKETING'] as const;
export type WhatsAppTemplateCategory = (typeof WHATSAPP_TEMPLATE_CATEGORIES)[number];

/** The most characters that Meta accepts in the text of a template. */
export const WHATSAPP_TEMPLATE_BODY_MAX_LENGTH = 1024;

/** The name of a variable: a letter, then letters, digits, or underscores, at most 60 characters. */
export const WHATSAPP_TEMPLATE_VARIABLE_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,59}$/;

/** The codes of https://developers.facebook.com/docs/whatsapp/business-management-api/message-templates/supported-languages. */
export const WHATSAPP_TEMPLATE_LANGUAGES: readonly string[] = Object.freeze([
  'af', 'sq', 'ar', 'ar_EG', 'ar_AE', 'ar_LB', 'ar_MA', 'ar_QA', 'az', 'be_BY', 'bn', 'bn_IN', 'bg', 'ca', 'zh_CN', 'zh_HK', 'zh_TW', 'hr', 'cs', 'da',
  'prs_AF', 'nl', 'nl_BE', 'en', 'en_GB', 'en_US', 'en_AE', 'en_AU', 'en_CA', 'en_GH', 'en_IE', 'en_IN', 'en_JM', 'en_MY', 'en_NZ', 'en_QA', 'en_SG',
  'en_UG', 'en_ZA', 'et', 'fil', 'fi', 'fr', 'fr_BE', 'fr_CA', 'fr_CH', 'fr_CI', 'fr_MA', 'ka', 'de', 'de_AT', 'de_CH', 'el', 'gu', 'ha', 'he', 'hi',
  'hu', 'id', 'ga', 'it', 'ja', 'kn', 'kk', 'rw_RW', 'ko', 'ky_KG', 'lo', 'lv', 'lt', 'mk', 'ms', 'ml', 'mr', 'nb', 'ps_AF', 'fa', 'pl', 'pt_BR', 'pt_PT',
  'pa', 'ro', 'ru', 'sr', 'si_LK', 'sk', 'sl', 'es', 'es_AR', 'es_CL', 'es_CO', 'es_CR', 'es_DO', 'es_EC', 'es_HN', 'es_MX', 'es_PA', 'es_PE', 'es_ES',
  'es_UY', 'sw', 'sv', 'ta', 'te', 'th', 'tr', 'uk', 'ur', 'uz', 'vi', 'zu',
]);

export interface WhatsAppTemplateVariable {
  readonly name: string;
  /** What Meta's reviewers read in place of the variable. */
  readonly example: string;
}

export interface WhatsAppTemplateBody {
  /** One of `WHATSAPP_TEMPLATE_LANGUAGES`. */
  readonly language: string;
  /** The text, with each variable as `{{name}}`. */
  readonly body: string;
}

/** What a template says, without its name. */
export interface WhatsAppTemplateContent {
  readonly category: string;
  /** In the order of the class, in which Meta numbers them. */
  readonly variables: readonly WhatsAppTemplateVariable[];
  readonly bodies: readonly WhatsAppTemplateBody[];
}

const PLACEHOLDER = /\{\{([^{}]*)\}\}/g;

function repeatedOf(values: readonly string[]): string | undefined {
  return values.find((value, index) => values.indexOf(value) !== index);
}

function problemOfVariables(variables: readonly WhatsAppTemplateVariable[]): string | null {
  for (const { name, example } of variables) {
    if (!WHATSAPP_TEMPLATE_VARIABLE_PATTERN.test(name)) {
      return `has the variable "${name}"; a name starts with a letter and has at most 60 letters, digits, or underscores`;
    }
    if (example.trim() === '' || /[\r\n\t]/.test(example) || example.length > WHATSAPP_TEMPLATE_BODY_MAX_LENGTH) {
      return `needs an example for the variable "${name}": one line of 1 to ${WHATSAPP_TEMPLATE_BODY_MAX_LENGTH} characters, which Meta's reviewers read`;
    }
  }
  const repeated = repeatedOf(variables.map(({ name }) => name));
  return repeated === undefined ? null : `has the variable "${repeated}" twice`;
}

function problemOfBody({ language, body }: WhatsAppTemplateBody, variableNames: readonly string[]): string | null {
  if (!WHATSAPP_TEMPLATE_LANGUAGES.includes(language)) {
    return `has a text in the language "${language}", which is not one of Meta's codes, such as "it", "en_US", or "pt_BR"`;
  }
  const subject = `has a text in "${language}" that`;
  if (body.trim() === '') {
    return `${subject} is empty`;
  }
  if (body.length > WHATSAPP_TEMPLATE_BODY_MAX_LENGTH) {
    return `${subject} has ${body.length} characters; Meta accepts at most ${WHATSAPP_TEMPLATE_BODY_MAX_LENGTH}`;
  }
  const used = [...body.matchAll(PLACEHOLDER)].map(([, name]) => name);
  const undeclared = used.find((name) => !variableNames.includes(name));
  if (undeclared !== undefined) {
    return `${subject} uses {{${undeclared}}}, which is not one of its variables`;
  }
  if (/\{\{|\}\}/.test(body.replace(PLACEHOLDER, ''))) {
    return `${subject} has braces that enclose no variable; a variable is written {{name}}`;
  }
  const unused = variableNames.find((name) => !used.includes(name));
  if (unused !== undefined) {
    return `${subject} does not use the variable "${unused}"; every text uses all of them`;
  }
  if (/^\{\{|\}\}$/.test(body.trim())) {
    return `${subject} starts or ends with a variable, which Meta refuses`;
  }
  return null;
}

/** What is wrong with a template, in words that follow its name, or null. */
export function problemOfWhatsAppTemplate({ category, variables, bodies }: WhatsAppTemplateContent): string | null {
  if (!WHATSAPP_TEMPLATE_CATEGORIES.some((known) => known === category)) {
    return `has the category "${category}"; it must be ${WHATSAPP_TEMPLATE_CATEGORIES.join(' or ')}`;
  }
  const ofVariables = problemOfVariables(variables);
  if (ofVariables !== null) {
    return ofVariables;
  }
  if (bodies.length === 0) {
    return 'has no text; it needs one in at least one language';
  }
  const repeated = repeatedOf(bodies.map(({ language }) => language));
  if (repeated !== undefined) {
    return `has two texts in the language "${repeated}"`;
  }
  const variableNames = variables.map(({ name }) => name);
  for (const body of bodies) {
    const problem = problemOfBody(body, variableNames);
    if (problem !== null) {
      return problem;
    }
  }
  return null;
}
