#!/usr/bin/env node
// SPDX-License-Identifier: MIT
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { extensionManifest } from './dist/extension-manifest.mjs';
import { build } from 'esbuild';

const [source, destination, extra] = process.argv.slice(2);
if (!source || !destination || extra) throw Error('Usage: gr4-build-panel panel.json EXTENSION_ROOT');
const original = JSON.parse(await readFile(source, 'utf8'));
const { groups, ...view } = original.panel;
const slots = Object.values(view.bindings ?? {});
const minMinor = view.sizing ? 7 : view.roles || slots.some(spec => spec?.declaredType || spec?.sources) ? 6
  : slots.some(spec => spec?.kind === 'measurement' && spec.self) ? 5 : 4;
const manifest = extensionManifest.parse({
  schemaVersion: 3, studioApi: { major: 1, minMinor },
  id: original.id, version: original.version, panels: [{ ...view, entry: 'form.mjs' }],
});
const bindings = manifest.panels[0].bindings;
if (!Array.isArray(groups) || !groups.length || groups.length > 12) throw Error('Expected 1 to 12 groups.');
const controls = new Set(['number', 'slider', 'log', 'knob', 'toggle', 'select', 'meter', 'status']);
for (const group of groups) {
  if (!group.title || !Array.isArray(group.controls) || !group.controls.length || group.controls.length > 64)
    throw Error('Each group needs a title and 1 to 64 controls.');
  for (const item of group.controls) {
    if (!item || typeof item !== 'object' ||
        Object.keys(item).some(name => !['binding', 'widget', 'label', 'min', 'max', 'step', 'unit', 'choices'].includes(name)) ||
        typeof item.label !== 'string' || item.label.length > 100 ||
        item.unit !== undefined && (typeof item.unit !== 'string' || item.unit.length > 24) ||
        item.choices !== undefined && (!Array.isArray(item.choices) || item.choices.length > 128 ||
          !item.choices.every(choice => typeof choice === 'string' && choice.length <= 96))) {
      throw Error('Unsupported form control: ' + JSON.stringify(item));
    }
    if (!Object.hasOwn(bindings, item.binding) || bindings[item.binding].kind === 'measurement' ||
        !controls.has(item.widget) || !item.label) throw Error('Unknown binding or control: ' + JSON.stringify(item));
    if (['slider', 'knob', 'log', 'meter'].includes(item.widget) &&
        (!Number.isFinite(item.min) || !Number.isFinite(item.max) || item.min >= item.max ||
          item.widget === 'log' && item.min <= 0)) throw Error('Check bounds for ' + item.binding);
    if (item.widget === 'select' && item.choices && !item.choices.length) throw Error('Empty choices for ' + item.binding);
    if (item.step !== undefined && !(Number.isFinite(item.step) && item.step > 0)) throw Error('Check step for ' + item.binding);
  }
}
const destinationPath = join(destination, manifest.id, manifest.version);
await mkdir(destinationPath, { recursive: true });
const license = await readFile(new URL('LICENSE', import.meta.url), 'utf8');
await build({
  stdin: { contents: "import { form } from './dist/controls.js';export const {mount}=form(" +
    JSON.stringify({ groups }) + ');', resolveDir: import.meta.dirname },
  outfile: join(destinationPath, 'form.mjs'), platform: 'browser', target: 'es2020', format: 'esm', bundle: true,
  banner: { js: '/*!\n' + license + '*/' },
});
await writeFile(join(destinationPath, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log('Review ' + destinationPath + ' before enabling the generated module.');
