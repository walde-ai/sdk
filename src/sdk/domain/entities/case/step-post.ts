/** A post of a step to its case, as the result of the attempt carries it. */
export type StepPost =
  | { readonly kind: 'comment'; readonly commentKind: 'note' | 'decision' | 'problem'; readonly text: string }
  | { readonly kind: 'title'; readonly title: string }
  | { readonly kind: 'category'; readonly category: string }
  | { readonly kind: 'tag'; readonly key: string; readonly value: string }
  /** A file that is uploaded already. */
  | { readonly kind: 'file'; readonly fileId: string; readonly name: string };

/** A post that breaks a rule. The attempt lists it for the developer of the step. */
export interface DroppedStepPost {
  readonly kind: StepPost['kind'];
  /** Such as `case/invalid-comment`. */
  readonly code: string;
  readonly message: string;
}

/** What one attempt posts, for its result. */
export interface CollectedCasePosts {
  readonly posts: readonly StepPost[];
  /** At most 20. The log of the task has every one. */
  readonly droppedPosts: readonly DroppedStepPost[];
}
