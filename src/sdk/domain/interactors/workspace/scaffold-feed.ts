import * as path from 'path';

import { Result, err, ok } from '@/std';
import { FEED_NAME_PATTERN } from '@/sdk/domain/entities/feed-definition-reader';
import { kebabToPascal, pascalToKebab } from '@/sdk/domain/entities/resource-names';
import type { IScaffoldingRepo } from '@/sdk/domain/ports/out/scaffolding-repo';
import { directSourceFiles } from './direct-source-files';
import { ensureZodDependency } from './ensure-zod-dependency';
import { writeFeedsRegistries } from './render-feeds-registries';
import { FEEDS_RELATIVE_PATH } from './sync-feeds-registries';

const USER_POOLS_RELATIVE_PATH = 'dev/cloud/src/user-pools';
const PASCAL_NAME_PATTERN = /^[A-Z][A-Za-z0-9]*$/;
const PARAMETER_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9]*$/;

/** Who may listen to a scaffolded feed: everyone, or the signed-in users of one pool of the project. */
export type ScaffoldFeedAudience = { readonly kind: 'public' } | { readonly kind: 'pool'; readonly name: string };

export interface ScaffoldFeedParams {
  /** The feed's PascalCase class name (`OrderStatus`). */
  readonly name: string;
  /** Absolute path to the project root (the folder containing walde.json). */
  readonly targetPath: string;
  readonly audience: ScaffoldFeedAudience;
  /** The names of the feed's parameters, each a text; empty for a feed without parameters. */
  readonly params: readonly string[];
}

/** What the scaffold wrote: the file, relative to the project root, and the class it exports. */
export interface ScaffoldedFeed {
  readonly fileName: string;
  readonly className: string;
}

/** The feed's name for a class name, or the refusal of a name the push would refuse. */
function deriveName(className: string): Result<string, string> {
  const kebab = PASCAL_NAME_PATTERN.test(className) ? pascalToKebab(className) : '';
  if (!FEED_NAME_PATTERN.test(kebab)) {
    return err(`walde feed create requires --name to be the feed's PascalCase name of at most 50 characters (OrderStatus); received "${className}".`);
  }
  return ok(kebab);
}

function refusedParameter(params: readonly string[]): string | null {
  const invalid = params.find((param) => !PARAMETER_NAME_PATTERN.test(param));
  if (invalid !== undefined) {
    return `A parameter name starts with a letter and continues with letters and digits; received "${invalid}".`;
  }
  const repeated = params.find((param, index) => params.indexOf(param) !== index);
  return repeated === undefined ? null : `The parameter "${repeated}" is given twice.`;
}

function buildFeedFileContent(className: string, audience: ScaffoldFeedAudience, params: readonly string[]): string {
  const hasParams = params.length > 0;
  // The push requires the class of a pool file to be named after the file.
  const poolClass = audience.kind === 'pool' ? `${kebabToPascal(audience.name)}UserPool` : null;
  return [
    `import { WaldeAuth, WaldeFeed${hasParams ? '' : ', WaldeInput'} } from '@walde.ai/sdk';`,
    "import { z } from 'zod';",
    ...(audience.kind === 'pool' ? [`import { ${poolClass} } from '../user-pools/${audience.name}';`] : []),
    '',
    `export class ${className} extends WaldeFeed {`,
    `  readonly params = ${hasParams ? `z.object({ ${params.map((param) => `${param}: z.string()`).join(', ')} })` : 'WaldeInput.none()'};`,
    '  // TODO: declare what a message carries.',
    '  readonly message = z.strictObject({});',
    `  readonly auth = ${poolClass === null ? 'WaldeAuth.public()' : `WaldeAuth.pool(${poolClass})`};`,
    // The push requires a check of a private feed with parameters. The
    // method takes no argument yet, because the UI project compiles this
    // class for its types and refuses an unused parameter.
    ...(poolClass !== null && hasParams
      ? [
          '',
          '  // TODO: return true when this user may listen with these parameters:',
          '  // async authorize({ user, params }: WaldeFeedSubscriber<this>): Promise<boolean>',
          '  async authorize(): Promise<boolean> {',
          '    return false;',
          '  }',
        ]
      : []),
    '}',
    '',
  ].join('\n');
}

/**
 * `ScaffoldFeed` writes `dev/cloud/src/feeds/<kebab>.ts` for the audience
 * and the parameters it is given, and refreshes the two registries the
 * frontend's `walde.feed('<name>')` is typed from. It adds `zod` to the
 * cloud package when it is missing. It refuses a name or a parameter the
 * push would refuse, a pool the project does not declare, and an existing
 * file, and writes nothing then.
 */
export class ScaffoldFeed {
  constructor(private readonly scaffoldingRepo: IScaffoldingRepo) {}

  async execute(params: ScaffoldFeedParams): Promise<Result<ScaffoldedFeed, string>> {
    const derived = deriveName(params.name);
    if (derived.isErr()) {
      return err(derived.unwrapErr());
    }
    const refused = refusedParameter(params.params);
    if (refused !== null) {
      return err(refused);
    }
    const kebab = derived.unwrap();
    const fileName = `${FEEDS_RELATIVE_PATH}/${kebab}.ts`;
    const filePath = path.join(params.targetPath, fileName);
    try {
      const refusedPool = params.audience.kind === 'pool' ? await this.refusedPool(params.targetPath, params.audience.name) : null;
      if (refusedPool !== null) {
        return err(refusedPool);
      }
      if (await this.scaffoldingRepo.fileExists(filePath)) {
        return err(`${fileName} already exists.`);
      }
      const ensured = await ensureZodDependency(this.scaffoldingRepo, params.targetPath);
      if (ensured.isErr()) {
        return err(ensured.unwrapErr());
      }
      await this.scaffoldingRepo.createDirectory(path.dirname(filePath));
      await this.scaffoldingRepo.writeFile(filePath, buildFeedFileContent(params.name, params.audience, params.params));

      const feeds = (await this.namesUnder(params.targetPath, FEEDS_RELATIVE_PATH)).filter((name) => FEED_NAME_PATTERN.test(name));
      await writeFeedsRegistries({
        scaffoldingRepo: this.scaffoldingRepo,
        targetPath: params.targetPath,
        feeds: feeds.map((name) => ({ name, className: kebabToPascal(name) })),
      });
      return ok({ fileName, className: params.name });
    } catch (error) {
      return err(error instanceof Error ? error.message : 'Failed to scaffold the feed');
    }
  }

  private async refusedPool(targetPath: string, pool: string): Promise<string | null> {
    const pools = await this.namesUnder(targetPath, USER_POOLS_RELATIVE_PATH);
    if (pools.includes(pool)) {
      return null;
    }
    return `This project declares no user pool named '${pool}'. ${pools.length > 0 ? `Pools: ${pools.join(', ')}.` : 'It declares none.'}`;
  }

  /** The names of the source files directly under a directory of the project, sorted. */
  private async namesUnder(targetPath: string, relativePath: string): Promise<string[]> {
    const directory = path.join(targetPath, relativePath);
    return directSourceFiles(directory, await this.scaffoldingRepo.listFiles(directory)).map((file) => path.basename(file, '.ts'));
  }
}
