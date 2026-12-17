import type { IBrowserNavigator } from '@/sdk/domain/ports/out/browser-navigator';

/** The slice of `window.location` the navigator uses. */
export interface BrowserLocation {
  readonly href: string;
  assign(url: string): void;
}

function resolveWindowLocation(): BrowserLocation | null {
  if (typeof window === 'undefined' || window === null || window.location === undefined) {
    return null;
  }
  return window.location;
}

/**
 * `IBrowserNavigator` over `window.location`. Reads the location on every
 * call, so it follows client-side route changes; outside a browser it has no
 * current URL and never navigates.
 */
export class WindowBrowserNavigator implements IBrowserNavigator {
  constructor(private readonly locate: () => BrowserLocation | null = resolveWindowLocation) {}

  currentUrl(): string | null {
    return this.locate()?.href ?? null;
  }

  navigate(url: string): void {
    this.locate()?.assign(url);
  }
}
