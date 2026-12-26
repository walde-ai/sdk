import type { TaskCase } from '@/sdk/domain/entities/task-case';
import type { CaseCategoryIn, WaldeCaseCategory } from '../case-categories-registry';
import { WaldeCaseCategories } from '../case-categories';

class OrderCategories extends WaldeCaseCategories {
  readonly paths = ['orders/new', 'orders/new/out-of-stock', 'refunds'] as const;
}
/** What `dev/cloud/src/cases/categories.ts` exports, with something beside its class. */
const exported = { OrderCategories, version: 1 };

declare module '../case-categories-registry' {
  interface WaldeCaseCategoriesRegistry {
    categories: typeof exported;
  }
}

type Same<Left, Right> = [Left] extends [Right] ? ([Right] extends [Left] ? true : false) : false;

const paths: Same<WaldeCaseCategory, 'orders/new' | 'orders/new/out-of-stock' | 'refunds'> = true;

class LooseCategories extends WaldeCaseCategories {
  readonly paths = ['orders/new'];
}
const loose: Same<CaseCategoryIn<{ categories: { LooseCategories: typeof LooseCategories } }>, string> = true;
const none: Same<CaseCategoryIn<Record<never, never>>, string> = true;
const unfinished: Same<CaseCategoryIn<{ categories: { version: number } }>, string> = true;

function step(taskCase: TaskCase): void {
  taskCase.setCategory('orders/new/out-of-stock');
  // @ts-expect-error -- the project declares no such category.
  taskCase.setCategory('orders/out-of-stock');
  taskCase.comment('No stock', { kind: 'problem' });
  // @ts-expect-error -- a comment is a note, a decision or a problem.
  taskCase.comment('No stock', { kind: 'warning' });
  // @ts-expect-error -- the id comes with a promise.
  const id: string = taskCase.attachFile({ name: 'a.txt', contentType: 'text/plain', body: 'one' });
  void id;
}

void [paths, loose, none, unfinished, step];
