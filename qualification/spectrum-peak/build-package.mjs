// SPDX-License-Identifier: MIT
import { build } from 'esbuild';
import { copyFile, mkdir, readFile } from 'node:fs/promises';

const { id, version } = JSON.parse(await readFile('manifest.json', 'utf8'));
const output = `dist/studio-extensions/${id}/${version}`;
await mkdir(output, { recursive: true });
await copyFile('manifest.json', output + '/manifest.json');
await copyFile('LICENSE', output + '/LICENSE');
const sdk = await readFile(new URL('../LICENSE', import.meta.resolve('@gnuradio/studio-visualization-sdk/data')), 'utf8');
await build({ entryPoints: ['dist/peak.mjs'], outfile: output + '/peak.mjs', bundle: true,
  format: 'esm', banner: { js: '/*!\n' + sdk + '*/' } });
