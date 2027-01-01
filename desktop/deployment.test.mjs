import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';
import { createDeployment } from './deployment.mjs';

it.each(['linux', 'darwin'])('creates distinct linked and snapshot applications on %s', async platform => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "Studio's test "));
  try {
    const file = path.join(dir, "Alice's $(false) & Bob.gr4s");
    const launcher = path.join(dir, 'gr4-studio');
    const content = JSON.stringify({
      format: 'gr4-studio.graph', version: 2, metadata: { schedulerId: 'scheduler' },
      graph: { nodes: [{ blockType: 'exact::ID' }] },
    });
    await fs.writeFile(launcher, '#!/bin/sh\n[ "$#" = 2 ] && [ "$2" = "--app" ] && cat "$1"\n', { mode: 0o755 });
    for (const snapshot of [false, true]) {
      await fs.writeFile(file, content);
      const target = path.join(dir, snapshot ? 'Export.app' : 'Shortcut.app');
      const options = { file, target, launcher, snapshot, platform, version: '1' };
      await createDeployment(options);
      await expect(createDeployment(options)).rejects.toMatchObject({ code: 'EEXIST' });
      await fs.writeFile(file, 'changed');
      const mac = platform === 'darwin';
      const exe = path.join(target, mac ? 'Contents/MacOS/launch' : 'Launch');
      expect(execFileSync(exe, { encoding: 'utf8' })).toBe(snapshot ? content : 'changed');
      if (snapshot) {
        const manifest = path.join(target, mac ? 'Contents/Resources' : '', 'manifest.json');
        expect(JSON.parse(await fs.readFile(manifest, 'utf8'))).toMatchObject({
          blocks: ['exact::ID'], scheduler: 'scheduler', graph: path.basename(file),
        });
      }
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
