import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { configureApplication } from './application-document.mjs';

const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";

// A shortcut follows the saved file. An export contains a separate graph
// snapshot. Neither carries executable plugins, approvals or a copy of the SDK.
export async function createDeployment({ file, target, launcher, snapshot, version, platform = process.platform }) {
  const mac = platform === 'darwin';
  const name = path.basename(file);
  const content = await fs.readFile(file, 'utf8');
  const doc = JSON.parse(configureApplication(content, { variables: [] }));
  const studio = doc.metadata.studio;
  const manifest = {
    format: 'gr4-studio.application', version: 1, graph: name,
    runtime: { name: 'gr4-studio', createdWith: version, mode: 'managed-local' },
    scheduler: doc.metadata.schedulerId,
    blocks: [...new Set(doc.graph.nodes.map(node => node.blockType))].sort(),
    visualizations: [...new Set((studio?.panels ?? []).map(panel => panel.visualizationId).filter(Boolean))].sort(),
    workspace: studio?.workspaces?.active,
  };
  const executable = mac ? path.join(target, 'Contents/MacOS/launch') : path.join(target, 'Launch');
  const resources = mac ? path.join(target, 'Contents/Resources') : target;
  // Reserve a new directory. Do not merge with an existing application.
  await fs.mkdir(target, { mode: 0o700 });
  try {
    if (mac) {
      await fs.mkdir(path.dirname(executable), { recursive: true });
      await fs.mkdir(resources);
      await fs.writeFile(path.join(target, 'Contents/Info.plist'), [
        '<?xml version="1.0" encoding="UTF-8"?>', '<plist version="1.0"><dict>',
        '<key>CFBundlePackageType</key><string>APPL</string>',
        '<key>CFBundleExecutable</key><string>launch</string>',
        '<key>CFBundleIdentifier</key><string>org.gnuradio.studio.app.' + randomUUID() + '</string>',
        '<key>CFBundleVersion</key><string>1</string>', '</dict></plist>',
      ].join('\n'));
    }
    if (snapshot) {
      await fs.writeFile(path.join(resources, name), content, { mode: 0o600 });
      await fs.writeFile(path.join(resources, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
    }
    const graph = !snapshot ? quote(file) :
      (mac ? '"$here/../Resources/"' : '"$here/"') + quote(name);
    const script = [
      '#!/bin/sh', 'set -eu', 'here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)',
      'studio=' + quote(launcher),
      'if [ ! -x "$studio" ]; then studio=gr4-studio; fi',
      'exec "$studio" ' + graph + ' --app', '',
    ];
    await fs.writeFile(executable, script.join('\n'), { mode: 0o755, flag: 'wx' });
  } catch (error) {
    await fs.rm(target, { recursive: true, force: true });
    throw error;
  }
}
