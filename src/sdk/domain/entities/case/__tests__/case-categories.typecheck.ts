import { WaldeCaseCategories } from '@/node';
import { WaldeCaseCategories as BrowserCaseCategories } from '@/browser';

/**
 * What a class of case categories compiles with, and what it must not. This
 * file is type-checked (`npm run test:types`) and never executed.
 */

class RequestCategories extends WaldeCaseCategories {
  readonly paths = ['orders', 'orders/new'] as const;
}

// The declared paths keep their names in the type.
const first: 'orders' = new RequestCategories().paths[0];
const listed: readonly string[] = new RequestCategories().paths;

class PlainList extends WaldeCaseCategories {
  readonly paths = ['orders', 'orders/new'];
}

class FromTheBrowserEntry extends BrowserCaseCategories {
  readonly paths = ['orders'] as const;
}

// @ts-expect-error a class of categories declares its paths
class WithoutPaths extends WaldeCaseCategories {}

class WithNumbers extends WaldeCaseCategories {
  // @ts-expect-error a path is a text
  readonly paths = [1, 2];
}

// @ts-expect-error the base class declares no list of its own
new WaldeCaseCategories();

export { first, listed, PlainList, FromTheBrowserEntry, WithoutPaths, WithNumbers };
