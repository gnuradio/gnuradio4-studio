// SPDX-License-Identifier: MIT
import { copyFile, mkdir, readFile } from 'node:fs/promises';
const { id, version, visualizations: [{ entry }] } = JSON.parse(await readFile('manifest.json', 'utf8'));
const output = `dist/studio-extensions/${id}/${version}`;
await mkdir(output, { recursive: true });
for (const file of ['LICENSE', 'manifest.json']) await copyFile(file, output + '/' + file);
await copyFile('dist/' + entry, output + '/' + entry);
