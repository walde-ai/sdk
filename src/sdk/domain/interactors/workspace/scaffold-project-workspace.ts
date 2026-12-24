import * as path from 'path';

import { IScaffoldingRepo } from '@/sdk/domain/ports/out/scaffolding-repo';
import { EnsureApiRegistry } from '@/sdk/domain/interactors/workspace/ensure-api-registry';
import { ZOD_VERSION_RANGE } from '@/sdk/domain/interactors/workspace/ensure-zod-dependency';
import { WALDE_SDK_VERSION } from '@/sdk/version';
import { Result, ok, err } from '@/std';

const CLOUD_TSCONFIG_CONTENT = JSON.stringify(
  {
    compilerOptions: {
      target: 'ES2020',
      module: 'CommonJS',
      lib: ['ES2020'],
      strict: true,
      skipLibCheck: true,
      noEmitOnError: true,
      outDir: 'dist',
    },
    include: ['./src/**/*.ts'],
  },
  null,
  2
);

const CLOUD_PACKAGE_JSON_CONTENT = JSON.stringify(
  {
    name: 'cloud',
    version: '0.1.0',
    private: true,
    // zod is here from the start, not added by the first `walde task create`:
    // `walde init` installs this package and writes its lockfile, and a later
    // edit to `dependencies` would leave that lockfile out of sync, which
    // makes the `npm ci` of `walde push` fail.
    // The SDK pins its own version, as dev/ui does: a stable CLI writes its
    // stable release, a dev CLI its dev prerelease, never a floating tag.
    dependencies: {
      '@walde.ai/sdk': WALDE_SDK_VERSION,
      zod: ZOD_VERSION_RANGE,
    },
    // Tasks run on the Node.js 22 Lambda runtime, so the type declarations
    // of its built-ins (`node:crypto`, `node:fs`, `Buffer`, `process`) match
    // that major. The cloud tsconfig sets no `types` array, so the compiler
    // includes them automatically.
    devDependencies: {
      '@types/node': '^22',
      tsx: '^4.20.3',
      typescript: '^5.0.0',
    },
  },
  null,
  2
);

function buildUiTsConfigContent(): string {
  return JSON.stringify(
    {
      compilerOptions: {
        target: 'ES2020',
        useDefineForClassFields: true,
        module: 'ESNext',
        lib: ['ES2020', 'DOM', 'DOM.Iterable'],
        skipLibCheck: true,
        moduleResolution: 'bundler',
        allowImportingTsExtensions: true,
        resolveJsonModule: true,
        isolatedModules: true,
        noEmit: true,
        jsx: 'preserve',
        strict: true,
        noUnusedLocals: true,
        noUnusedParameters: true,
        noFallthroughCasesInSwitch: true,
        typeRoots: ['./types', './node_modules/@types'],
        types: ['walde-cloud-api'],
      },
      include: ['./src/**/*.ts', './src/**/*.tsx', './src/**/*.vue'],
      references: [{ path: './tsconfig.node.json' }],
    },
    null,
    2
  );
}

function buildUiTsConfigNodeContent(): string {
  return JSON.stringify(
    {
      compilerOptions: {
        composite: true,
        module: 'ESNext',
        moduleResolution: 'bundler',
        allowSyntheticDefaultImports: true,
      },
      include: ['vite.config.ts'],
    },
    null,
    2
  );
}

function buildUiPackageJsonContent(): string {
  return JSON.stringify(
    {
      name: 'walde-project',
      version: '0.1.0',
      private: true,
      scripts: {
        dev: 'vite',
        build: 'vue-tsc && vite build',
      },
      dependencies: {
        vue: '3.5.34',
        'vue-router': '5.7.1',
        '@walde.ai/sdk': WALDE_SDK_VERSION,
        '@walde.ai/vue': WALDE_SDK_VERSION,
      },
      devDependencies: {
        vite: '8.0.12',
        '@vitejs/plugin-vue': '6.0.6',
        typescript: '6.0.3',
        'vue-tsc': '^3.1.5',
      },
    },
    null,
    2
  );
}

function buildUiIndexHtmlContent(): string {
  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '  <meta charset="UTF-8">',
    '  <meta name="viewport" content="width=device-width, initial-scale=1.0">',
    '  <title>Walde Project</title>',
    '</head>',
    '<body>',
    '  <div id="app"></div>',
    '  <script type="module" src="/src/main.ts"></script>',
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

function buildUiViteConfigContent(): string {
  return [
    "import { defineConfig } from 'vite';",
    "import vue from '@vitejs/plugin-vue';",
    '',
    "// The routes under /_walde/dev/ run this project's code for a command on this machine.",
    '// They are never forwarded, because Vite answers the network when it runs with --host.',
    'function isLocalCommandRoute(url: string | undefined): boolean {',
    "  const { pathname } = new URL(url ?? '/', 'http://localhost');",
    "  return pathname.replace(/\\/+/g, '/').startsWith('/_walde/dev/');",
    '}',
    '',
    'export default defineConfig({',
    '  plugins: [vue()],',
    '  server: {',
    '    proxy: {',
    "      '^/_walde': {",
    "        target: 'http://localhost:3001',",
    '        changeOrigin: true,',
    '        bypass: (request) => (isLocalCommandRoute(request.url) ? false : undefined),',
    '      },',
    '    },',
    '  },',
    '});',
    '',
  ].join('\n');
}

function buildUiMainTsContent(): string {
  return [
    "import { createApp } from 'vue';",
    "import { createRouter, createWebHistory } from 'vue-router';",
    "import { createWalde } from '@walde.ai/vue';",
    '',
    "import App from './App.vue';",
    "import HomeView from './views/HomeView.vue';",
    '',
    'const router = createRouter({',
    '  history: createWebHistory(),',
    "  routes: [{ path: '/', name: 'home', component: HomeView }],",
    '});',
    '',
    'const app = createApp(App);',
    'app.use(router);',
    'app.use(createWalde({ url: window.location.origin, serviceWorker: false }));',
    "app.mount('#app');",
    '',
  ].join('\n');
}

function buildUiAppVueContent(): string {
  return [
    '<script setup lang="ts">',
    "import { RouterView } from 'vue-router';",
    '</script>',
    '',
    '<template>',
    '  <RouterView />',
    '</template>',
    '',
  ].join('\n');
}

function buildUiHomeViewContent(): string {
  return [
    '<template>',
    '  <main></main>',
    '</template>',
    '',
  ].join('\n');
}

function buildUiEnvDtsContent(): string {
  return [
    '/// <reference types="vite/client" />',
    '',
  ].join('\n');
}

/**
 * The workspace's root `.gitignore`. `.walde/` keeps the data `walde dev`
 * writes under `dev/cloud/.walde/` out of the repository: local documents
 * are never committed, and a workspace `walde init` wrote never sees the
 * warning `walde dev` prints when the line is missing.
 */
function buildGitignoreContent(): string {
  return [
    'node_modules/',
    'dist/',
    '.walde/',
    'dev/cloud/.env.local',
    '',
  ].join('\n');
}

export interface ScaffoldProjectWorkspaceParams {
  targetPath: string;
}

/**
 * Creates the full `dev/` directory tree under the project root and calls
 * EnsureApiRegistry to initialise the tasks barrel and the registry file.
 *
 * Invoked by InitWorkspace after writing walde.json so that `walde init`
 * produces a ready-to-use project scaffold in one step.
 */
export class ScaffoldProjectWorkspace {
  private readonly ensureApiRegistry: EnsureApiRegistry;

  constructor(private readonly scaffoldingRepo: IScaffoldingRepo) {
    this.ensureApiRegistry = new EnsureApiRegistry(scaffoldingRepo);
  }

  async execute(params: ScaffoldProjectWorkspaceParams): Promise<Result<void, string>> {
    try {
      // The tasks directory is where every task of the project lives; a
      // task is an API unless another trigger starts it.
      const dirs = [
        'dev/cloud/src/tasks',
        'dev/cloud/src/contracts',
        'dev/cloud/src/domain',
        'dev/cloud/src/infra',
        'dev/ui/src',
        'dev/ui/src/views',
        'dev/ui/types',
        'content/content',
        'content/assets',
      ];

      for (const dir of dirs) {
        await this.scaffoldingRepo.createDirectory(path.join(params.targetPath, dir));
      }

      await this.scaffoldingRepo.writeFile(
        path.join(params.targetPath, 'dev/cloud/tsconfig.json'),
        CLOUD_TSCONFIG_CONTENT
      );

      await this.scaffoldingRepo.writeFile(
        path.join(params.targetPath, 'dev/ui/tsconfig.json'),
        buildUiTsConfigContent()
      );

      await this.scaffoldingRepo.writeFile(
        path.join(params.targetPath, 'dev/ui/tsconfig.node.json'),
        buildUiTsConfigNodeContent()
      );

      await this.scaffoldingRepo.writeFile(
        path.join(params.targetPath, 'dev/ui/package.json'),
        buildUiPackageJsonContent()
      );

      await this.scaffoldingRepo.writeFile(
        path.join(params.targetPath, 'dev/ui/index.html'),
        buildUiIndexHtmlContent()
      );

      await this.scaffoldingRepo.writeFile(
        path.join(params.targetPath, 'dev/ui/vite.config.ts'),
        buildUiViteConfigContent()
      );

      await this.scaffoldingRepo.writeFile(
        path.join(params.targetPath, 'dev/ui/src/main.ts'),
        buildUiMainTsContent()
      );

      await this.scaffoldingRepo.writeFile(
        path.join(params.targetPath, 'dev/ui/src/App.vue'),
        buildUiAppVueContent()
      );

      await this.scaffoldingRepo.writeFile(
        path.join(params.targetPath, 'dev/ui/src/views/HomeView.vue'),
        buildUiHomeViewContent()
      );

      await this.scaffoldingRepo.writeFile(
        path.join(params.targetPath, 'dev/ui/src/env.d.ts'),
        buildUiEnvDtsContent()
      );

      await this.scaffoldingRepo.writeFile(
        path.join(params.targetPath, 'dev/cloud/package.json'),
        CLOUD_PACKAGE_JSON_CONTENT
      );

      await this.scaffoldingRepo.writeFile(
        path.join(params.targetPath, '.gitignore'),
        buildGitignoreContent()
      );

      const registryResult = await this.ensureApiRegistry.execute({ targetPath: params.targetPath });
      if (registryResult.isErr()) {
        return err(registryResult.unwrapErr());
      }

      return ok(undefined);
    } catch (error) {
      return err(error instanceof Error ? error.message : 'Failed to scaffold project workspace');
    }
  }
}
