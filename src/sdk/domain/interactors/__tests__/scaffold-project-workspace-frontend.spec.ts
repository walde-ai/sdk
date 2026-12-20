import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { FileSystemScaffoldingRepo } from '@/sdk/infra/adapters/filesystem/file-system-scaffolding-repo';
import { WALDE_SDK_VERSION } from '@/sdk/version';
import { ScaffoldProjectWorkspace } from '../workspace/scaffold-project-workspace';

// The scaffold pins the clients of the SDK that writes it: a stable CLI
// writes its stable version, a dev CLI its dev version.
const EXPECTED_WALDE_VERSION = WALDE_SDK_VERSION;
const EXPECTED_VUE_ROUTER_VERSION = '5.7.1';

let workspaceRoot: string;

describe('ScaffoldProjectWorkspace frontend template', () => {
  beforeEach(() => {
    workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-scaffold-frontend-'));
  });

  afterEach(() => {
    fs.rmSync(workspaceRoot, { recursive: true, force: true });
  });

  it('pins vue, vue-router, @walde.ai/sdk, and @walde.ai/vue in dev/ui/package.json and wires router + createWalde', async () => {
    const result = await new ScaffoldProjectWorkspace(new FileSystemScaffoldingRepo()).execute({
      targetPath: workspaceRoot,
    });
    expect(result.isOk()).toBe(true);

    const pkg = JSON.parse(
      fs.readFileSync(path.join(workspaceRoot, 'dev/ui/package.json'), 'utf8'),
    ) as {
      dependencies: Record<string, string>;
    };
    expect(pkg.dependencies['vue']).toBe('3.5.34');
    expect(pkg.dependencies['vue-router']).toBe(EXPECTED_VUE_ROUTER_VERSION);
    expect(pkg.dependencies['@walde.ai/sdk']).toBe(EXPECTED_WALDE_VERSION);
    expect(pkg.dependencies['@walde.ai/vue']).toBe(EXPECTED_WALDE_VERSION);
    expect(pkg.dependencies['@walde.ai/vue']).toBe(pkg.dependencies['@walde.ai/sdk']);

    const mainTs = fs.readFileSync(path.join(workspaceRoot, 'dev/ui/src/main.ts'), 'utf8');
    expect(mainTs).toContain("from 'vue'");
    expect(mainTs).toContain("from 'vue-router'");
    expect(mainTs).toContain("from '@walde.ai/vue'");
    expect(mainTs).toContain("from './App.vue'");
    expect(mainTs).toContain("from './views/HomeView.vue'");
    expect(mainTs).toContain('createWebHistory()');
    expect(mainTs).toMatch(/path:\s*'\/'/);
    expect(mainTs).toMatch(/name:\s*'home'/);
    expect(mainTs).toContain('component: HomeView');
    expect(mainTs).toContain('app.use(router)');
    expect(mainTs).toContain(
      'app.use(createWalde({ url: window.location.origin, serviceWorker: false }))',
    );

    const appVue = fs.readFileSync(path.join(workspaceRoot, 'dev/ui/src/App.vue'), 'utf8');
    const appTemplateMatch = appVue.match(/<template>([\s\S]*?)<\/template>/);
    expect(appTemplateMatch).not.toBeNull();
    expect(appTemplateMatch![1].trim()).toBe('<RouterView />');

    const homeViewPath = path.join(workspaceRoot, 'dev/ui/src/views/HomeView.vue');
    expect(fs.existsSync(homeViewPath)).toBe(true);
    const homeView = fs.readFileSync(homeViewPath, 'utf8');
    const homeTemplateMatch = homeView.match(/<template>([\s\S]*?)<\/template>/);
    expect(homeTemplateMatch).not.toBeNull();
    expect(homeTemplateMatch![1].trim()).toBe('<main></main>');

    const tsConfigNodePath = path.join(workspaceRoot, 'dev/ui/tsconfig.node.json');
    expect(fs.existsSync(tsConfigNodePath)).toBe(true);
  });
});
