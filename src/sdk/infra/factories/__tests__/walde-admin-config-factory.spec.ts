import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { WaldeUnexpectedError } from '@/sdk/domain/errors';
import { WaldeAdminConfigFactory } from '../walde-admin-config-factory';

/**
 * Which files the configuration of a stage is read from, and which of them
 * sets the endpoint. A stage is a name for a configuration: one without an
 * endpoint of its own uses the default, never the files without a stage
 * (#2612).
 */

const GAMMA = 'https://api.gamma.walde.ai';

describe('WaldeAdminConfigFactory with a stage', () => {
  const originalHome = process.env.HOME;
  const originalCwd = process.cwd();
  let root: string;
  let home: string;
  let workspace: string;

  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'walde-stage-config-')));
    home = path.join(root, 'home');
    workspace = path.join(root, 'workspace');
    fs.mkdirSync(path.join(home, '.walde'), { recursive: true });
    fs.mkdirSync(path.join(workspace, 'dev', 'ui'), { recursive: true });
    process.env.HOME = home;
    process.chdir(path.join(workspace, 'dev', 'ui'));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.chdir(originalCwd);
    if (originalHome === undefined) {
      delete process.env.HOME;
    } else {
      process.env.HOME = originalHome;
    }
    fs.rmSync(root, { recursive: true, force: true });
  });

  function homeFile(name: string, content: object): void {
    fs.writeFileSync(path.join(home, '.walde', name), JSON.stringify(content));
  }

  function workspaceFile(name: string, content: object): void {
    fs.writeFileSync(path.join(workspace, name), JSON.stringify(content));
  }

  describe('the files without a stage', () => {
    it('give a stage without files nothing: it uses the defaults', () => {
      homeFile('walde.json', { endpoint: 'https://home.example.com', clientId: 'home-client', region: 'eu-west-1' });
      workspaceFile('walde.json', { endpoint: 'https://workspace.example.com', clientId: 'workspace-client', region: 'eu-west-1' });

      expect(WaldeAdminConfigFactory.create({}, 'beta')).toMatchObject({ endpoint: GAMMA, region: 'eu-central-1' });
    });

    it('fill no setting that the files of the stage leave out', () => {
      homeFile('walde.beta.json', { endpoint: 'https://beta.example.com' });
      homeFile('walde.json', { wsEndpoint: 'wss://home.example.com', clientId: 'home-client' });

      const config = WaldeAdminConfigFactory.create({}, 'beta');
      expect(config.endpoint).toBe('https://beta.example.com');
      expect(config.wsEndpoint).toBe('wss://ws.gamma.walde.ai');
      expect(config.clientId).not.toBe('home-client');
    });

    it('repair no setting that the file of the stage sets to an empty text', () => {
      homeFile('walde.beta.json', { endpoint: '' });
      homeFile('walde.json', { endpoint: 'https://home.example.com' });

      expect(() => WaldeAdminConfigFactory.create({}, 'beta')).toThrow(WaldeUnexpectedError);
      expect(() => WaldeAdminConfigFactory.create({}, 'beta')).toThrow('Missing required configuration: endpoint');
    });
  });

  describe('resolveEndpoint', () => {
    it('names the default when nothing sets an endpoint for the stage', () => {
      homeFile('walde.json', { endpoint: 'https://home.example.com' });

      expect(WaldeAdminConfigFactory.resolveEndpoint({}, 'beta')).toEqual({ endpoint: GAMMA, source: 'default' });
    });

    it('names the default when the files of the stage set other settings only, or cannot be read', () => {
      homeFile('walde.beta.json', { clientId: 'beta-client', region: 'eu-central-1' });
      expect(WaldeAdminConfigFactory.resolveEndpoint({}, 'beta').source).toBe('default');

      homeFile('walde.beta.json', { endpoint: null });
      expect(WaldeAdminConfigFactory.resolveEndpoint({}, 'beta').source).toBe('default');

      fs.writeFileSync(path.join(home, '.walde', 'walde.beta.json'), '{ not json');
      expect(WaldeAdminConfigFactory.resolveEndpoint({}, 'beta').source).toBe('default');
    });

    it('names the file that sets it, the workspace before the home folder', () => {
      homeFile('walde.beta.json', { endpoint: 'https://home.example.com' });
      expect(WaldeAdminConfigFactory.resolveEndpoint({}, 'beta')).toEqual({ endpoint: 'https://home.example.com', source: 'home' });

      workspaceFile('walde.beta.json', { endpoint: 'https://workspace.example.com' });
      expect(WaldeAdminConfigFactory.resolveEndpoint({}, 'beta')).toEqual({ endpoint: 'https://workspace.example.com', source: 'workspace' });
    });

    it('names the home folder when the workspace file of the stage sets no endpoint', () => {
      workspaceFile('walde.beta.json', { region: 'eu-west-1' });
      homeFile('walde.beta.json', { endpoint: 'https://home.example.com' });

      expect(WaldeAdminConfigFactory.resolveEndpoint({}, 'beta')).toEqual({ endpoint: 'https://home.example.com', source: 'home' });
    });

    it('names the value of the caller before every file', () => {
      homeFile('walde.beta.json', { endpoint: 'https://home.example.com' });

      expect(WaldeAdminConfigFactory.resolveEndpoint({ endpoint: 'https://given.example.com' }, 'beta')).toEqual({ endpoint: 'https://given.example.com', source: 'provided' });
    });

    it('answers the endpoint that create uses, with and without a stage', () => {
      homeFile('walde.json', { endpoint: 'https://home.example.com' });
      workspaceFile('walde.alpha.json', { endpoint: 'https://alpha.example.com' });

      for (const stage of [undefined, '', 'alpha', 'beta']) {
        expect(WaldeAdminConfigFactory.resolveEndpoint({}, stage).endpoint).toBe(WaldeAdminConfigFactory.create({}, stage).endpoint);
      }
    });
  });

  it('prints nothing: the caller decides what to say', () => {
    const printed = (['log', 'info', 'warn', 'error'] as const).map((method) => vi.spyOn(console, method).mockImplementation(() => undefined));
    const written = [vi.spyOn(process.stdout, 'write').mockReturnValue(true), vi.spyOn(process.stderr, 'write').mockReturnValue(true)];

    WaldeAdminConfigFactory.create({}, 'beta');
    WaldeAdminConfigFactory.resolveEndpoint({}, 'beta');

    const calls = [...printed, ...written].map((spy) => spy.mock.calls.length);
    expect(calls).toEqual([0, 0, 0, 0, 0, 0]);
  });
});
