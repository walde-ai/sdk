import { describe, expect, it } from 'vitest';

import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { WaldeCaseCategories } from '../case-categories';
import { CaseCategoriesDefinitionReader } from '../case-categories-definition-reader';

const DIRECTORY = '/home/anna/shop/dev/cloud/src/cases';
const FILE = `${DIRECTORY}/categories.ts`;
const REFUSED = 'The case categories file "dev/cloud/src/cases/categories.ts"';
const PATHS = ['orders', 'orders/new', 'orders/new/out-of-stock', 'complaints'];
const NAME = 'x'.repeat(60);

/** A class with the paths given, whatever they are. */
function classWith(paths: unknown): typeof WaldeCaseCategories {
  return class RequestCategories extends WaldeCaseCategories {
    readonly paths = paths as readonly string[];
  };
}

function read(load: () => object, filePath: string = FILE): readonly string[] {
  return new CaseCategoriesDefinitionReader().fromModule(load, filePath).paths;
}

function readPaths(paths: unknown): readonly string[] {
  return read(() => ({ RequestCategories: classWith(paths) }));
}

describe('CaseCategoriesDefinitionReader', () => {
  it('answers the paths in the order the class declares them', () => {
    expect(readPaths(PATHS)).toEqual(PATHS);
  });

  it('answers the class of the file beside its paths', () => {
    const RequestCategories = classWith(PATHS);
    expect(new CaseCategoriesDefinitionReader().fromModule(() => ({ RequestCategories }), FILE)).toEqual({ categoriesClass: RequestCategories, paths: PATHS });
  });

  it('accepts a class of any name, beside other exports and under two names', () => {
    const Categories = classWith(['orders']);
    expect(read(() => ({ Categories, Again: Categories, ORDERS: 'orders', WaldeCaseCategories }))).toEqual(['orders']);
  });

  it('accepts a path of 200 characters, one of many names, and 500 paths', () => {
    const longest = `${NAME}/${NAME}/${NAME}/${'y'.repeat(17)}`;
    const deep = Array.from({ length: 100 }, () => 'a').join('/');
    const paths = [longest, deep, ...Array.from({ length: 498 }, (_, index) => `orders/${index}`)];

    expect(longest).toHaveLength(200);
    expect(readPaths(paths)).toEqual(paths);
  });

  it('refuses another file of the directory without loading it', () => {
    const load = (): object => {
      throw new Error('The module ran.');
    };
    expect(() => read(load, `${DIRECTORY}/category.ts`)).toThrow(
      new WaldeConfigurationError('The file "dev/cloud/src/cases/category.ts" is not read; dev/cloud/src/cases holds only categories.ts.'),
    );
  });

  it('refuses a file without exactly one class exported by name', () => {
    const problem = (count: number): string => `${REFUSED} must export by name exactly one class that extends WaldeCaseCategories; found ${count}.`;
    class Impostor {
      readonly paths = PATHS;
    }

    expect(() => read(() => ({ Impostor, PATHS }))).toThrow(problem(0));
    expect(() => read(() => ({ default: classWith(PATHS) }))).toThrow(problem(0));
    expect(() => read(() => ({ First: classWith(['orders']), Second: classWith(['orders']) }))).toThrow(problem(2));
  });

  it('refuses a file that throws when it loads, when the class is created, or when its paths are read', () => {
    class Throwing extends WaldeCaseCategories {
      readonly paths = PATHS;
      constructor() {
        super();
        throw new Error('No list yet.');
      }
    }
    class ThrowingPaths extends WaldeCaseCategories {
      get paths(): readonly string[] {
        throw new Error('No list yet');
      }
    }
    const problem = `${REFUSED} could not be read: No list yet.`;

    expect(() => read(() => { throw new Error('No list yet.'); })).toThrow(new WaldeConfigurationError(problem));
    expect(() => read(() => ({ Throwing }))).toThrow(new WaldeConfigurationError(problem));
    expect(() => read(() => ({ ThrowingPaths }))).toThrow(new WaldeConfigurationError(problem));
    expect(() => read(() => { throw 'a text'; })).toThrow(`${REFUSED} could not be read: a text.`);
  });

  it.each([
    ['no paths', undefined, 'declares paths that are not a list of strings.'],
    ['one path as a text', 'orders', 'declares paths that are not a list of strings.'],
    ['a path that is no text', ['orders', 7], 'declares paths that are not a list of strings.'],
    ['an empty list', [], 'declares no path; add one, or remove the file.'],
    [
      'a path with a capital letter',
      ['orders', 'orders/New'],
      'declares the invalid path "orders/New"; a path is names separated by "/", each 1 to 60 lowercase letters, digits or dashes that never start or end with a dash.',
    ],
    [
      'a path of 201 characters',
      ['orders', `${NAME}/${NAME}/${NAME}/${'y'.repeat(18)}`],
      `declares a path of 201 characters, exceeding the limit of 200: "${NAME}/${NAME}/${NAME}/${'y'.repeat(18)}".`,
    ],
    ['a repeated path', ['orders', 'complaints', 'orders'], 'declares the path "orders" more than once.'],
    ['501 paths', Array.from({ length: 501 }, (_, index) => `orders/${index}`), 'declares 501 paths, exceeding the limit of 500.'],
  ])('refuses %s', (_case, paths, problem) => {
    expect(() => readPaths(paths)).toThrow(new WaldeConfigurationError(`${REFUSED} ${problem}`));
  });

  it.each(['', '/orders', 'orders/', 'orders//new', '-orders', 'orders-', 'orders/-new', 'order_new', 'orders new', 'orders#new', 'orders\n', `${NAME}x`])(
    'refuses the path %j as invalid',
    (path) => {
      expect(() => readPaths(['orders', path])).toThrow(`${REFUSED} declares the invalid path "${path}"; a path is names`);
    },
  );

  it('stops at the first problem, in the order of the rules and not of the list', () => {
    const tooLong = `${NAME}/${NAME}/${NAME}/${NAME}`;
    const many = Array.from({ length: 501 }, (_, index) => `orders/${index}`);

    expect(() => readPaths([tooLong, 'orders', 'orders', 'Orders'])).toThrow('declares the invalid path "Orders"');
    expect(() => readPaths(['orders', 'orders', tooLong])).toThrow('declares a path of 243 characters');
    expect(() => readPaths([...many, 'orders/0'])).toThrow('declares the path "orders/0" more than once.');
  });
});
