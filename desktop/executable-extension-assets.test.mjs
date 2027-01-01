import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { startDesktopAppServer } from './app-server.mjs';

it('serves only explicitly approved module bytes and confines runtime responses to data', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'gr4-approved-assets-'));
  const backend = createServer((_req, res) => res.writeHead(200, { 'Content-Type': 'text/javascript' }).end('export {}'));
  await new Promise(resolve => backend.listen(0, '127.0.0.1', resolve));
  const server = await startDesktopAppServer({ staticRoot: root, extensionRoot: root,
    backendBaseUrl: 'http://127.0.0.1:' + backend.address().port });
  try {
    const id = 'org.test.module';
    const version = '1.0.0';
    const dir = path.join(root, id, version);
    await mkdir(dir, { recursive: true });
    const manifest = JSON.stringify({ id, version, schemaVersion: 2, visualizations: [{ entry: 'view.mjs' }] });
    const script = 'export function mount() {}';
    await writeFile(path.join(dir, 'manifest.json'), manifest);
    await writeFile(path.join(dir, 'view.mjs'), script);
    const get = file => fetch(server.origin + '/studio-extensions/' + id + '/' + version + '/' + file);
    expect((await get('view.mjs')).status).toBe(404);
    const sha = bytes => createHash('sha256').update(bytes).digest('hex');
    await writeFile(path.join(root, 'index.json'), JSON.stringify({
      schemaVersion: 1, enabled: [{ id, version, approvedFiles: { 'manifest.json': sha(manifest), 'view.mjs': sha(script) } }],
    }));
    const response = await get('view.mjs');
    expect(response.headers.get('Content-Type')).toMatch(/^text\/javascript/);
    expect(await response.text()).toBe(script);
    for (const bad of ['%2e%2e%2fview.mjs', 'nested/view.mjs', 'another.mjs']) expect((await get(bad)).status).toBe(404);
    await writeFile(path.join(dir, 'view.mjs'), script + '\n');
    expect((await get('view.mjs')).status).toBe(404);
    await writeFile(path.join(dir, 'view.mjs'), script);
    await writeFile(path.join(dir, 'manifest.json'), manifest + '\n');
    expect((await get('view.mjs')).status).toBe(404);
    expect((await get('manifest.json')).status).toBe(404);
    const data = await fetch(server.origin + '/api/blocks');
    expect(data.headers.get('Content-Type')).toBe('application/octet-stream');
    expect(data.headers.get('X-Content-Type-Options')).toBe('nosniff');
  } finally {
    await server.close();
    backend.close();
    await rm(root, { recursive: true, force: true });
  }
});

it('merges profile and prefix packages without sharing approvals or serving raw files', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'studio-prefix-'));
  const profile = path.join(root, 'profile');
  const app = path.join(root, 'share/gr4-studio');
  const prefix = path.join(app, 'extensions');
  const server = await startDesktopAppServer({ staticRoot: app, extensionRoot: [profile, prefix] });
  const get = file => fetch(server.origin + '/studio-extensions/' + file);
  const enabled = async () => (await (await get('index.json')).json()).enabled;
  const sha = bytes => createHash('sha256').update(bytes).digest('hex');
  async function install(base, id, version, code) {
    const dir = path.join(base, id, version);
    await mkdir(dir, { recursive: true });
    const manifest = JSON.stringify({ id, version, schemaVersion: 3, panels: [{ entry: 'view.mjs' }] });
    await writeFile(path.join(dir, 'manifest.json'), manifest);
    await writeFile(path.join(dir, 'view.mjs'), code);
    return { id, version, approvedFiles: { 'manifest.json': sha(manifest), 'view.mjs': sha(code) } };
  }
  const set = (base, rows) => writeFile(path.join(base, 'index.json'), JSON.stringify({ schemaVersion: 1, enabled: rows }));
  try {
    const pkg = await install(prefix, 'org.test.rack', '1.0.0', 'export const rack = 1');
    const file = 'org.test.rack/1.0.0/view.mjs';
    expect(await enabled()).toEqual([]);
    expect((await get(file)).status).toBe(404);
    await set(prefix, [pkg]);
    expect(await enabled()).toEqual([pkg]);
    expect(await (await get(file)).text()).toBe('export const rack = 1');
    expect((await fetch(server.origin + '/extensions/' + file)).status).toBe(404);
    const other = await install(profile, 'org.test.other', '1.0.0', 'export {}');
    await set(profile, [other]);
    expect(await enabled()).toEqual([other, pkg]);
    const override = await install(profile, pkg.id, pkg.version, 'export const rack = 2');
    await set(profile, [override, other]);
    expect(await enabled()).toEqual([override, other]);
    expect(await (await get(file)).text()).toBe('export const rack = 2');
    await writeFile(path.join(profile, file), 'export const rack = 1');
    expect((await get(file)).status).toBe(404);
    await set(profile, [override, override]);
    expect((await get(file)).status).toBe(404);
    await set(profile, [{ ...override, version: '2.0.0' }]);
    expect((await get(file)).status).toBe(404);
    await set(profile, []);
    await writeFile(path.join(prefix, file), 'changed');
    expect((await get(file)).status).toBe(404);
  } finally {
    await server.close();
    await rm(root, { recursive: true, force: true });
  }
});
