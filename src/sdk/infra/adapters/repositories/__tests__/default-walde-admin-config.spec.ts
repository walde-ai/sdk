import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DefaultWaldeAdminConfig } from '../default-walde-admin-config';
import { WaldeAdminConfigFactory } from '@/sdk/infra/factories/walde-admin-config-factory';

/**
 * The SDK's built-in default configuration is Gamma's (spec
 * issues/2026-12-05-retire-prod-environment): customers are onboarded into
 * gamma, and the production endpoints and Cognito pool the default named
 * until 2026-12-05 no longer answer. These tests pin the five values, prove
 * the factory resolves to them when nothing else is configured and that they
 * fill a field a config file leaves empty, and hold `walde-config.mjs` to
 * the same values.
 */

const GAMMA = {
  endpoint: 'https://api.gamma.walde.ai',
  wsEndpoint: 'wss://ws.gamma.walde.ai',
  clientId: '5i4epkjmtbnencauuoa5p6g141',
  region: 'eu-central-1',
  userPoolId: 'eu-central-1_duH9roaQR',
} as const;

// This file lives at packages/sdk/src/sdk/infra/adapters/repositories/__tests__:
// eight directories up is the repository root.
const HERE = fileURLToPath(new URL('.', import.meta.url));
const MONOREPO_ROOT = path.resolve(HERE, '..', '..', '..', '..', '..', '..', '..', '..');
const WALDE_CONFIG_SCRIPT = path.join(MONOREPO_ROOT, 'tools', 'scripts', 'walde-config.mjs');

/** The five endpoint values of a configuration, without the S3 client factory. */
function endpointsOf(config: Record<string, unknown>): Record<string, unknown> {
  return {
    endpoint: config.endpoint,
    wsEndpoint: config.wsEndpoint,
    clientId: config.clientId,
    region: config.region,
    userPoolId: config.userPoolId,
  };
}

function restoreHome(originalHome: string | undefined): void {
  if (originalHome === undefined) {
    delete process.env.HOME;
  } else {
    process.env.HOME = originalHome;
  }
}

describe('DefaultWaldeAdminConfig', () => {
  it("is Gamma's public configuration", () => {
    expect(endpointsOf(DefaultWaldeAdminConfig.create().getData())).toEqual(GAMMA);
  });

  it('names no retired production value', () => {
    const serialized = JSON.stringify(endpointsOf(DefaultWaldeAdminConfig.create().getData()));
    expect(serialized).not.toContain('api.walde.ai');
    expect(serialized).not.toContain('ws.walde.ai');
    expect(serialized).not.toContain('eu-central-1_XLyUuL5PG');
  });
});

describe('WaldeAdminConfigFactory with the Gamma defaults', () => {
  let home: string;
  const originalHome = process.env.HOME;
  const originalCwd = process.cwd();

  beforeEach(async () => {
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'walde-default-home-'));
    // os.homedir() reads $HOME, and the factory walks up from the working
    // directory for a workspace file: both are moved into an empty directory,
    // so the developer's own ~/.walde and checkout stay out of the test.
    process.env.HOME = home;
    process.chdir(home);
  });

  afterEach(() => {
    process.chdir(originalCwd);
    restoreHome(originalHome);
  });

  it('resolves to the Gamma defaults when no config file exists', () => {
    expect(endpointsOf(WaldeAdminConfigFactory.create({}) as unknown as Record<string, unknown>)).toEqual(GAMMA);
  });

  it("fills a field a home config leaves empty with Gamma's value", async () => {
    await fs.mkdir(path.join(home, '.walde'), { recursive: true });
    await fs.writeFile(
      path.join(home, '.walde', 'walde.json'),
      JSON.stringify({ endpoint: 'https://api.alpha.walde.ai', clientId: 'alpha-client', region: 'eu-central-1', userPoolId: 'alpha-pool' }),
    );
    const resolved = WaldeAdminConfigFactory.create({}) as unknown as Record<string, unknown>;
    expect(resolved.endpoint).toBe('https://api.alpha.walde.ai');
    // The file says nothing about the WebSocket, so the default supplies it.
    expect(resolved.wsEndpoint).toBe(GAMMA.wsEndpoint);
  });

  it('lets the caller override every default', () => {
    const provided = { endpoint: 'https://api.beta.walde.ai', wsEndpoint: 'wss://ws.beta.walde.ai', clientId: 'beta-client', region: 'eu-central-1', userPoolId: 'beta-pool' };
    expect(endpointsOf(WaldeAdminConfigFactory.create(provided) as unknown as Record<string, unknown>)).toEqual(provided);
  });
});

describe('tools/scripts/walde-config.mjs', () => {
  let home: string;
  const originalHome = process.env.HOME;

  beforeEach(async () => {
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'walde-config-home-'));
  });

  afterEach(() => {
    restoreHome(originalHome);
  });

  it("declares gamma as its default stage and the SDK's values as its built-in defaults", async () => {
    const source = await fs.readFile(WALDE_CONFIG_SCRIPT, 'utf-8');
    expect(source).toMatch(/const DEFAULT_STAGE = 'gamma';/);
    const defaults = source.match(/const BUILT_IN_DEFAULTS = \{([\s\S]*?)\};/);
    expect(defaults).not.toBeNull();
    const parsed = Object.fromEntries(
      Array.from(defaults![1].matchAll(/(\w+):\s*'([^']*)'/g)).map((match) => [match[1], match[2]]),
    );
    expect(parsed).toEqual({ ...GAMMA });
    expect(endpointsOf(DefaultWaldeAdminConfig.create().getData())).toEqual(parsed);
  });

  it('writes ~/.walde/walde.json with the built-in values and makes no AWS call when no stage is given', async () => {
    // A PATH whose first `aws` fails loudly: the default path must never reach it.
    const bin = await fs.mkdtemp(path.join(os.tmpdir(), 'walde-config-bin-'));
    await fs.writeFile(path.join(bin, 'aws'), '#!/bin/sh\necho "aws must not be called" >&2\nexit 99\n', { mode: 0o755 });
    try {
      execFileSync('node', [WALDE_CONFIG_SCRIPT], {
        env: { ...process.env, HOME: home, PATH: `${bin}${path.delimiter}${process.env.PATH}` },
        encoding: 'utf-8',
      });
    } finally {
      await fs.rm(bin, { recursive: true, force: true });
    }
    const written = JSON.parse(await fs.readFile(path.join(home, '.walde', 'walde.json'), 'utf-8'));
    expect(written).toEqual(GAMMA);
  });

  it('refuses a stage it does not know, writing nothing', () => {
    let failure: unknown;
    try {
      execFileSync('node', [WALDE_CONFIG_SCRIPT, '--stage', 'staging'], { env: { ...process.env, HOME: home }, encoding: 'utf-8' });
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(Error);
    const message = failure instanceof Error ? `${failure.message}\n${String((failure as { stderr?: Buffer }).stderr ?? '')}` : '';
    expect(message).toContain('Unknown stage "staging"');
  });
});
