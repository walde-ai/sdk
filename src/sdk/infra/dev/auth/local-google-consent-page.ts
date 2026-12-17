function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface LocalGoogleConsentPageInput {
  /** The pool the sign-in is for. */
  readonly poolName: string;
  /** The path the form posts back to (the pool's local authorize endpoint). */
  readonly actionPath: string;
  /** The authorize request's parameters, carried through the form unchanged. */
  readonly authorizeParams: Readonly<Record<string, string>>;
}

/**
 * The page the local authorize endpoint of `walde dev` renders in place of
 * Google's sign-in: it states that it simulates Google, asks for the email and
 * name Google would report, and lets the developer mark the email unverified
 * or cancel, so every branch of the link decision can be tried locally.
 */
export class LocalGoogleConsentPage {
  render(input: LocalGoogleConsentPageInput): string {
    const hidden = Object.entries(input.authorizeParams)
      .map(
        ([name, value]) =>
          `      <input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}">`,
      )
      .join('\n');
    const pool = escapeHtml(input.poolName);
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Simulated Google sign-in · walde dev</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #f4f4f5; margin: 0; padding: 48px 16px; color: #18181b; }
    main { max-width: 420px; margin: 0 auto; background: #fff; border-radius: 12px; padding: 32px; box-shadow: 0 1px 3px rgba(0,0,0,.12); }
    h1 { font-size: 20px; margin: 0 0 8px; }
    p { font-size: 14px; line-height: 1.5; color: #52525b; }
    label { display: block; font-size: 14px; margin: 16px 0 4px; }
    input[type=email], input[type=text] { width: 100%; box-sizing: border-box; padding: 8px 10px; font-size: 14px; border: 1px solid #d4d4d8; border-radius: 6px; }
    .check { display: flex; gap: 8px; align-items: center; margin-top: 16px; }
    .check label { margin: 0; }
    .actions { display: flex; gap: 12px; margin-top: 24px; }
    button { padding: 8px 16px; font-size: 14px; border-radius: 6px; border: 1px solid #d4d4d8; background: #fff; cursor: pointer; }
    button[value=continue] { background: #18181b; color: #fff; border-color: #18181b; }
  </style>
</head>
<body>
  <main>
    <h1>Simulated Google sign-in</h1>
    <p>This page simulates Google for <code>walde dev</code>: no request reaches Google. Enter the account Google would report, and the local user pool <strong>${pool}</strong> links it as the deployed pool would.</p>
    <form method="post" action="${escapeHtml(input.actionPath)}">
${hidden}
      <label for="walde-email">Email</label>
      <input id="walde-email" type="email" name="email" required autocomplete="off">
      <label for="walde-name">Name</label>
      <input id="walde-name" type="text" name="name" autocomplete="off">
      <div class="check">
        <input id="walde-email-verified" type="checkbox" name="email_verified" value="true" checked>
        <label for="walde-email-verified">Google verified this email</label>
      </div>
      <div class="actions">
        <button type="submit" name="action" value="continue">Continue</button>
        <button type="submit" name="action" value="cancel" formnovalidate>Cancel</button>
      </div>
    </form>
  </main>
</body>
</html>
`;
  }
}
