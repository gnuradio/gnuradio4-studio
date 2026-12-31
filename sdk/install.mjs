#!/usr/bin/env node
// SPDX-License-Identifier: MIT
import { copyFile, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { extensionManifest } from './dist/extension-manifest.mjs';

// Installation and approval are deliberately separate. Only regular declared
// files enter the package. Index changes still go through the approval tool.
const [input, destination, extra] = process.argv.slice(2);
if (!input || !destination || extra) throw Error('Usage: gr4-install-panel PACKAGE_DIRECTORY EXTENSION_ROOT');
const source = await realpath(input);
async function regular(file, limit) {
  const status = await lstat(file);
  if (!status.isFile() || status.size > limit) throw Error('Expected a bounded regular file: ' + file);
  return file;
}
const file = await regular(join(source, 'manifest.json'), 65536);
const manifest = extensionManifest.parse(JSON.parse(await readFile(file, 'utf8')));
await mkdir(destination, { recursive: true });
const parent = join(await realpath(destination), manifest.id);
await mkdir(parent, { recursive: true });
if (await realpath(parent) !== parent) throw Error('Invalid package directory.');
const target = join(parent, manifest.version);
const exists = await lstat(target).catch(error => {
  if (error.code !== 'ENOENT') throw error;
});
if (exists) throw Error('Already installed. Publish reviewed changes under a new version.');
const temp = await mkdtemp(join(parent, '.install-'));
try {
  await copyFile(file, join(temp, 'manifest.json'));
  for (const name of new Set(manifest.panels.map(view => view.entry))) {
    await copyFile(await regular(join(source, name), 4 * 1024 * 1024), join(temp, name));
  }
  await rename(temp, target);
} finally {
  await rm(temp, { recursive: true, force: true });
}
console.log('Installed disabled at ' + target + '. Review all bytes before running gr4-approve-visualization ' +
  destination + ' ' + manifest.id + ' ' + manifest.version);
