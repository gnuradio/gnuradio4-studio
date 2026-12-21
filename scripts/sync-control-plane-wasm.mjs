import { copyFile, mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

const source = process.argv[2];
if (!source) throw new Error('Usage: npm run sync:wasm -- /path/to/build-control-plane');

const files = ['gr4cp_wasm.mjs', 'gr4cp_wasm.wasm'];
for (const file of files) {
  const info = await stat(join(source, file));
  if (!info.isFile() || !info.size) throw new Error(`Missing or empty WASM artifact: ${file}`);
}

const target = new URL('../public/wasm/', import.meta.url);
await mkdir(target, { recursive: true });
for (const file of files) await copyFile(join(source, file), new URL(file, target));
