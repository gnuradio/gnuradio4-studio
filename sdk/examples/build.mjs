// SPDX-License-Identifier: MIT
import { build } from 'esbuild';
import { copyFile, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { id, version } = JSON.parse(await readFile('manifest.json', 'utf8'));
const folder = `dist/extensions/${id}/${version}`;
const license = await readFile(require.resolve('uplot/LICENSE'), 'utf8');
const sdk = await readFile(new URL('../LICENSE', new URL(import.meta.resolve('@gnuradio/studio-visualization-sdk/waterfall'))), 'utf8');
const options = { bundle: true, minify: true, banner: { js: `/*!\n${sdk}*/` } };
const module = await build({
  ...options, entryPoints: ['waterfall.mts'], format: 'esm', outfile: folder + '/waterfall.mjs', metafile: true,
});
const outputs = Object.values(module.metafile.outputs);
if (Object.keys(module.metafile.inputs).some(name => name.includes('node_modules/uplot/'))) {
  throw Error('Unexpected chart dependency in waterfall widget');
}
if (outputs.length !== 1 || outputs[0].imports.length || outputs[0].bytes > 4 * 1024 * 1024) {
  throw Error('Expected one self-contained entry of at most 4 MiB');
}
await copyFile('manifest.json', folder + '/manifest.json');
await build({ ...options, banner: { js: `/*!\n${sdk}\n${license}*/` }, entryPoints: ['standalone.mts'], outfile: 'dist/standalone.js' });
await copyFile('index.html', 'dist/index.html');

for (const name of ['scalar', 'iq']) {
  const file = name + '/manifest.json';
  const { id, version } = JSON.parse(await readFile(file, 'utf8'));
  const dest = 'dist/extensions/' + id + '/' + version;
  const notices = name === 'iq' ? sdk + '\n' + license : sdk;
  const result = await build({
    ...options, banner: { js: '/*!\n' + notices + '*/' }, format: 'esm', loader: { '.css': 'text' },
    entryPoints: [name + '/widget.mts'], outfile: dest + '/widget.mjs', metafile: true,
  });
  if (Object.values(result.metafile.outputs).some(file => file.imports.length))
    throw Error('Bundle dependencies into the widget.');
  await copyFile(file, dest + '/manifest.json');
}
