#!/usr/bin/env node
// SPDX-License-Identifier: MIT

import { constants } from 'node:fs';
import { open, realpath, writeFile, rename } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import checks from './dist/validation.cjs';
import contracts from './dist/contracts.json' with { type: 'json' };
import { extensionManifest } from './dist/extension-manifest.mjs';
import { bindingProblem } from './binding.mjs';

// Run only after reviewing a trusted package. This records approved bytes.
const check = process.argv[2] === '--check';
const [rootArg, id, version, extra] = process.argv.slice(check ? 3 : 2);
if (!rootArg || extra || !/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/.test(id ?? '') ||
    id.startsWith('builtin.') || id.length > 96 ||
    !/^(0|[1-9][0-9]*)(\.(0|[1-9][0-9]*)){2}$/.test(version ?? '') || version.length > 32) {
  throw Error('Usage: gr4-approve-visualization [--check] EXTENSION_ROOT PACKAGE_ID VERSION');
}
const root = await realpath(rootArg);
const folder = path.join(root, id, version);
const read = async (file, max) => {
  if (await realpath(file) !== file) throw Error('Invalid package path ' + file);
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > max) throw Error('Invalid or oversized file ' + file);
    const bytes = Buffer.alloc(stat.size + 1);
    const { bytesRead } = await handle.read(bytes);
    if (bytesRead !== stat.size) throw Error('File changed while reading ' + file);
    return bytes.subarray(0, bytesRead);
  } finally { await handle.close(); }
};
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const manifestFile = await read(path.join(folder, 'manifest.json'), 65536);
const parse = bytes => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
const manifest = parse(manifestFile);
if (manifest?.id !== id || manifest.version !== version || (![2, 3].includes(manifest.schemaVersion) && !check))
  throw Error('Invalid executable manifest identity or schema for ' + id + '@' + version);
const validate = manifest.schemaVersion === 1 ? checks.declarative : checks.executable;
function verify(check, value) {
  if (check(value)) return;
  const { instancePath, message, params } = check.errors[0];
  throw Error(id + '@' + version + ' ' + instancePath + ' ' + message + ' ' + JSON.stringify(params));
}
if (manifest.schemaVersion === 3) extensionManifest.parse(manifest);
else verify(validate, manifest);
for (const binding of manifest.bindings ?? []) {
  const problem = bindingProblem(manifest, binding, Object.hasOwn(contracts, binding.blockType) ? contracts[binding.blockType] : undefined);
  if (problem) throw Error(problem);
}
console.log('Static manifest and published tuples checked. Native reflection, runtime compatibility and code behavior remain unchecked.');
if (manifest.schemaVersion === 1) process.exit(0);
const approvedFiles = { 'manifest.json': hash(manifestFile) };
for (const { entry } of manifest.panels ?? manifest.visualizations) {
  if (typeof entry !== 'string' || !/^[A-Za-z0-9_-]{1,80}\.mjs$/.test(entry)) throw Error('Invalid entry pathname');
  approvedFiles[entry] = hash(await read(path.join(folder, entry), 4 * 1024 * 1024));
}
if (check) {
  console.log('Checked entry bytes for ' + id + '@' + version + '. No approval written.');
  process.exit(0);
}
const indexPath = path.join(root, 'index.json');
const index = await read(indexPath, 65536).then(parse).catch(error => {
  if (error.code === 'ENOENT') return { schemaVersion: 1, enabled: [] };
  throw error;
});
verify(checks.index, index);
index.enabled = [...index.enabled.filter(item => item?.id !== id), { id, version, approvedFiles }];
if (new Set(index.enabled.map(item => item.id)).size !== index.enabled.length)
  throw Error('Ambiguous enabled extension IDs. Resolve duplicate index entries before approving.');
if (index.enabled.length > 64) throw Error('Too many enabled extensions.');
const content = JSON.stringify(index, null, 2) + '\n';
if (Buffer.byteLength(content) > 65536) throw Error('Index exceeds size limit.');
const temporary = indexPath + '.' + process.pid + '.tmp';
await writeFile(temporary, content, { flag: 'wx' });
await rename(temporary, indexPath);
console.log('Approved exact bytes of ' + id + '@' + version);
