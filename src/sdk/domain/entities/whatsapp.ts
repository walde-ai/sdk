/**
 * Where a connected number stands. `registering` until Meta accepted it,
 * `pin-required` when Meta wants the PIN the number already has, `active`
 * when it works, `access-lost` when Meta took Walde's access away, `disabled`
 * when Meta disabled the account, `suspended` when Walde stopped it.
 */
export type WhatsAppNumberState = 'registering' | 'pin-required' | 'active' | 'access-lost' | 'disabled' | 'suspended';

/** What stops messages of a number that is otherwise connected. */
export type WhatsAppNumberProblem = 'payment-missing' | 'name-declined' | 'restricted';

/** Meta's rating of what a number sends. */
export type WhatsAppNumberQuality = 'high' | 'medium' | 'low' | 'unknown';

/** A WhatsApp number the tenant connected. */
export interface WhatsAppNumber {
  /** The id Meta gives the number. */
  readonly id: string;
  /** The WhatsApp Business account at Meta that holds the number. */
  readonly messagingAccountId: string;
  /** E.164, with the plus sign. */
  readonly phoneNumber: string;
  readonly displayName: string;
  readonly state: WhatsAppNumberState;
  readonly problems: readonly WhatsAppNumberProblem[];
  readonly quality: WhatsAppNumberQuality;
  /** ISO instant. */
  readonly connectedAt: string;
  /** The one stage that uses the number, or `null`. */
  readonly usedBy: { readonly projectId: string; readonly stage: string; readonly identifier: string } | null;
}

/** A stage with the numbers it uses, `default` first. */
export interface WhatsAppStage {
  readonly stage: string;
  /** The tasks subscribed to the messages of the stage's numbers. */
  readonly receivers: readonly string[];
  readonly numbers: readonly { readonly identifier: string; readonly number: WhatsAppNumber }[];
}

/**
 * What Meta said about the text of a template: `submitting` until Meta has it,
 * `in-review` until Meta decides, `paused` and `disabled` when Meta stopped a
 * text that customers reported.
 */
export type WhatsAppTemplateStatus = 'submitting' | 'in-review' | 'approved' | 'rejected' | 'paused' | 'disabled';

/** A text of a template of the stage's code, as the account of one number has it. */
export interface WhatsAppTemplateReview {
  readonly name: string;
  /** Meta's code of the language. */
  readonly language: string;
  readonly category: string;
  /** The text in the code. */
  readonly body: string;
  readonly status: WhatsAppTemplateStatus;
  /** Why the text is not sent, in a sentence; empty when nothing keeps it. */
  readonly rejectionReason: string;
  /** The earlier text that is sent while `body` is not approved; empty when there is none. */
  readonly approvedBody: string;
}

/** What Meta's signup window needs, and what a message costs. */
export interface WhatsAppSignup {
  readonly appId: string;
  readonly configurationId: string;
  readonly graphVersion: string;
  readonly messagePrice: { readonly eurPerMessage: number; readonly includedPerMonth: number };
}

/** What Meta's signup window answers. The code lives five minutes. */
export interface WhatsAppConnectInput {
  readonly code: string;
  readonly messagingAccountId: string;
  readonly phoneNumberId: string;
}

export interface WhatsAppUseInput {
  readonly numberId: string;
  /** The name code picks the number by; code that names none uses `default`. */
  readonly identifier: string;
  /** Takes the number from the stage that uses it; `false` refuses such a number. */
  readonly move: boolean;
}
