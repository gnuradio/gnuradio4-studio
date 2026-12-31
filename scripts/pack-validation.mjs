// Compile the SDK's MIT schemas. Ship just the standalone checks, the helper
// notice and the published IDs/tuples, never the Studio registry implementation.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { build } from 'esbuild';
import Ajv from 'ajv/dist/2020.js';
import standalone from 'ajv/dist/standalone/index.js';
const registry = await build({
  entryPoints: [new URL('../src/features/graph-editor/runtime/producer-contracts.ts', import.meta.url).pathname],
  write: false, bundle: true, format: 'esm',
});
const { producers, supportedContracts } = await import('data:text/javascript;base64,' +
  Buffer.from(registry.outputFiles[0].contents).toString('base64'));

const sdk = new URL('../sdk/', import.meta.url);
const read = name => readFile(new URL(name, sdk), 'utf8');
const compiler = new Ajv({ code: { source: true } });
const manifest = JSON.parse(await read('manifest.schema.json'));
for (const [name, schema] of Object.entries({
  declarative: manifest.oneOf[0], executable: manifest.oneOf[1], index: JSON.parse(await read('index.schema.json')),
})) compiler.addSchema(schema, name);
const license = await read('../node_modules/ajv/LICENSE');
const code = standalone(compiler, { declarative: 'declarative', executable: 'executable', index: 'index' });
const dir = new URL('dist/', sdk);
await mkdir(dir, { recursive: true });
await build({ stdin: { contents: code, resolveDir: process.cwd() }, bundle: true, platform: 'node',
  banner: { js: '/*!\n' + license + '*/' }, outfile: new URL('validation.cjs', dir).pathname });
const zodLicense = await readFile(new URL('../node_modules/zod/LICENSE', sdk), 'utf8');
await build({ entryPoints: [new URL('extension-manifest.ts', sdk).pathname], bundle: true,
  banner: { js: '/*!\n' + zodLicense + '*/' },
  platform: 'node', format: 'esm', outfile: new URL('extension-manifest.mjs', dir).pathname });
const inventory = Object.fromEntries(Object.keys(producers).flatMap(kind =>
  producers[kind].blockTypes.map(id => [id, kind === 'audio' ? [] : supportedContracts(kind)])));
await writeFile(new URL('contracts.json', dir), JSON.stringify(inventory, null, 2) + '\n');
