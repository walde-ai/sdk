/**
 * The page's location: reads the current URL and navigates away from it.
 * `currentUrl()` answers `null` outside a browser.
 */
export interface IBrowserNavigator {
  currentUrl(): string | null;
  navigate(url: string): void;
}
