import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { profileExtensions, startDesktopAppServer } from './app-server.mjs';

it('serves bounded declarative files through a dedicated namespace without SPA fallback', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'studio-extension-test-'));
  const extensions = profileExtensions(root);
  expect(extensions).toBe(path.join(root, 'extensions'));
  const manifest = 'org.test.view/1.0.0/manifest.json';
  const server = await startDesktopAppServer({ staticRoot: root, extensionRoot: extensions });
  try {
    await mkdir(path.join(extensions, path.dirname(manifest)), { recursive: true });
    await writeFile(path.join(root, 'index.html'), '<p>Studio</p>');
    await writeFile(path.join(extensions, 'index.json'), '{}');
    await writeFile(path.join(extensions, manifest), '{}');
    await symlink(path.join(root, 'index.html'), path.join(extensions, 'org.test.view/2.0.0'));
    const get = route => fetch(server.origin + '/studio-extensions/' + route);
    expect(await (await get('index.json')).json()).toEqual({});
    const response = await get(manifest);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await response.json()).toEqual({});
    for (const route of ['org.test.view', 'org.test.view/2.0.0/manifest.json', '%2findex.json',
      'org.test.view/1.0.0/code.js', 'org.test.view/v1/manifest.json', 'builtin.fake/1.0.0/manifest.json']) {
      expect((await get(route)).status).toBe(404);
    }
    await writeFile(path.join(extensions, manifest), ' '.repeat(65537));
    expect((await get(manifest)).status).toBe(404);
  } finally {
    await server.close();
    await rm(root, { recursive: true, force: true });
  }
});
