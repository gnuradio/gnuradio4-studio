import { describe, expect, it } from 'vitest';
import { configureApplication } from './application-document.mjs';
import { normalizeBackendUrl, parseDocumentArgs, parseLaunchArgs, resolveDisplayApplicationUrl } from './launch-args.mjs';

describe('desktop launch arguments', () => {
  it('normalizes supported backend urls', () => {
    expect(normalizeBackendUrl('http://127.0.0.1:8080/')).toBe('http://127.0.0.1:8080');
    expect(normalizeBackendUrl('file:///tmp/backend')).toBeNull();
  });

  it('defaults to an Electron-owned local backend', () => {
    expect(parseLaunchArgs(['electron', '/app'], { defaultApp: true, environment: {} })).toEqual({
      mode: 'local',
      remoteUrl: null,
      promptForRemote: false,
    });
  });

  it('lets explicit command-line modes override inherited environment modes', () => {
    expect(
      parseLaunchArgs(['electron', '/app', '--local'], {
        defaultApp: true,
        environment: {
          GR4_STUDIO_BACKEND_MODE: 'remote',
          GR4_STUDIO_CONTROL_PLANE_BASE_URL: 'http://example.test:8080',
        },
      }),
    ).toMatchObject({ mode: 'local' });

    expect(
      parseLaunchArgs(['electron', '/app', '--remote=http://remote.test:9000'], {
        defaultApp: true,
        environment: { GR4_STUDIO_BACKEND_MODE: 'local' },
      }),
    ).toEqual({
      mode: 'remote',
      remoteUrl: 'http://remote.test:9000',
      promptForRemote: false,
    });
  });

  it('parses packaged-app arguments without an app-directory operand', () => {
    expect(
      parseLaunchArgs(['gr4-studio', '--remote', 'http://remote.test:9000'], {
        defaultApp: false,
        environment: {},
      }),
    ).toMatchObject({ mode: 'remote', remoteUrl: 'http://remote.test:9000' });
  });

  it('opens the endpoint picker for a missing or invalid remote url', () => {
    expect(
      parseLaunchArgs(['electron', '/app', '--remote=not-a-url'], { defaultApp: true, environment: {} }),
    ).toMatchObject({ mode: 'remote', remoteUrl: null, promptForRemote: true });
  });
});

describe('desktop display routing', () => {
  it('uses a hash with the packaged renderer, including on loopback HTTP', () => {
    expect(resolveDisplayApplicationUrl('http://127.0.0.1:8371/', 'a/b', true))
      .toBe('http://127.0.0.1:8371/#/app-runtime/a%2Fb');
    expect(resolveDisplayApplicationUrl('file:///tmp/index.html#/', 'x', false))
      .toBe('file:///tmp/index.html#/app-runtime/x');
  });

  it('keeps browser routing with the development server', () => {
    expect(resolveDisplayApplicationUrl('http://localhost:5173/', 'x', false))
      .toBe('http://localhost:5173/app-runtime/x');
  });
});

describe('desktop document launch', () => {
  const parse = (...args) => parseDocumentArgs(['electron', '/studio', ...args], { defaultApp: true });
  const graph = JSON.stringify({ format: 'gr4-studio.graph', version: 2, metadata: { studio: {
    variables: [
      { name: 'hz', argument: { minimum: 20, maximum: 1000 }, binding: { kind: 'literal', value: 440 } },
      { name: 'name', argument: {}, binding: { kind: 'literal', value: 'test' } },
      { name: 'mute', argument: {}, binding: { kind: 'literal', value: true } },
      { name: 'private', binding: { kind: 'literal', value: 42 } },
    ], workspaces: { boards: [{ id: 'board', name: 'First board' }] },
  } } });
  it('keeps plain file opens stopped and launch intent explicit', () => {
    expect(parse('--local')).toBeNull();
    expect(parse('a.gr4s', '--help').list).toBe(true);
    expect(parse('my file.gr4s').application).toBe(false);
    expect(parse('--app', 'my file.gr4s', '--fullscreen')).toMatchObject({ application: true, fullscreen: true });
    expect(parseDocumentArgs(['studio', 'a.gr4s', '--app']).file).toBe('a.gr4s');
    for (const args of [['--app'], ['a.gr4s','b.gr4s'], ['a.gr4s','--set=x=1'], ['a.gr4s','--app','--remote'],
      ['a.gr4s','--app','--set','hz=1','--set=hz=2']]) expect(() => parse(...args)).toThrow();
  });
  it('applies typed public literals and a workspace to the in-memory copy only', () => {
    const result = configureApplication(graph, parse('a.gr4s','--app','--workspace','First board',
      '--set','hz=220.5','--set=mute=false','--set=name=a=b'));
    const { variables, workspaces } = JSON.parse(result).metadata.studio;
    expect(variables.map(v => v.binding.value)).toEqual([220.5, 'a=b', false, 42]);
    expect(workspaces.active).toBe('board');
    expect(configureApplication(graph, parse('a.gr4s','--list-args')).map(v => v.default)).toEqual([440, 'test', true]);
    for (const value of ['private=1','hz=3','hz=NaN','hz=2+3','mute=1']) {
      expect(() => configureApplication(graph, parse('a.gr4s','--app','--set',value))).toThrow();
    }
    expect(() => configureApplication(graph, parse('a.gr4s','--app','--workspace=missing'))).toThrow();
  });
});
