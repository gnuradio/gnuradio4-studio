// SPDX-License-Identifier: MIT
import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const host = fileURLToPath(new URL('..', import.meta.url));
const temp = mkdtempSync(join(tmpdir(), 'studio-author-'));
const sdk = JSON.parse(readFileSync(join(host, 'sdk/package.json')));
const lock = JSON.parse(readFileSync(join(host, 'package-lock.json')));
function run(program, args, cwd = temp) {
  execFileSync(program, args, { cwd, stdio: 'inherit', env: { ...process.env, NODE_PATH: '' } });
}

try {
  const name = execFileSync('npm', ['pack', './sdk', '--silent', '--pack-destination', temp],
    { cwd: host, encoding: 'utf8' }).trim().split('\n').at(-1);
  const archive = resolve(temp, name);
  writeFileSync(join(temp, 'package.json'), JSON.stringify({ name: 'editor-fixture', private: true, type: 'module' }));
  const install = (...args) => run('npm', ['install', '--no-audit', '--no-fund', '--ignore-scripts', ...args]);
  install(archive);
  const installed = join(temp, 'node_modules', sdk.name);
  const load = file => readFileSync(join(installed, file), 'utf8');
  assert.equal(JSON.parse(load('package.json')).version, sdk.version);
  // Resolve through Node from the scratch package. The packed SDK and the
  // tools declared by this independent consumer are the entire author surface.
  const probe = (source, filename = 'probe.mjs') => {
    writeFileSync(join(temp, filename), source);
    run(process.execPath, [filename]);
  };
  probe(`
    import assert from 'node:assert/strict';
    import { control } from '${sdk.name}/controls';
    import { mockControl } from '${sdk.name}/mock-bindings';
    import { createRequire } from 'node:module';
    const require = createRequire(import.meta.url);
    assert.throws(() => require.resolve('uplot'), { code: 'MODULE_NOT_FOUND' });
    assert.throws(() => require.resolve('esbuild'), { code: 'MODULE_NOT_FOUND' });
    const gain = mockControl(1);
    assert.equal(typeof control, 'function');
    await gain.handle.write(0.85);
    assert.equal(gain.handle.state().effective, 1);
    gain.apply(Math.fround(0.85));
    assert.equal(gain.handle.state().unconfirmed, true);
    gain.refuseNext('not writable');
    await assert.rejects(gain.handle.gesture().finish(1), /not writable/);
    console.log('Controls and staging mock ran without chart or build dependencies');
  `);
  // The form compiler needs its optional esbuild peer, but no chart package.
  // Reuse its locked version and per-platform binaries without floating any ranges.
  const consumer = JSON.parse(readFileSync(join(temp, 'package.json')));
  const authorLock = JSON.parse(readFileSync(join(temp, 'package-lock.json')));
  consumer.devDependencies = { esbuild: lock.packages['node_modules/esbuild'].version };
  authorLock.packages[''].devDependencies = consumer.devDependencies;
  for (const [key, entry] of Object.entries(lock.packages)) {
    if (key === 'node_modules/esbuild' || key.startsWith('node_modules/@esbuild/')) authorLock.packages[key] = entry;
  }
  writeFileSync(join(temp, 'package.json'), JSON.stringify(consumer));
  writeFileSync(join(temp, 'package-lock.json'), JSON.stringify(authorLock));
  run('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund']);
  const samples = Array.from(load('EXTENSIONS.md').matchAll(/\x60\x60\x60(json|js)\n([\s\S]*?)\x60\x60\x60/g), match => match[2]);
  assert.equal(samples.length, 7);
  const [role, form, manifest, module, gesture, harness, sizing] = samples;
  // The receiver and sizing examples are fragments. Validate them together
  // with the same packed parser an extension author imports.
  const receiver = { ...JSON.parse(role), ...JSON.parse('{' + sizing + '}') };
  const sample = { ...JSON.parse(manifest), studioApi: { major: 1, minMinor: 7 }, panels: [receiver] };
  probe(`import { extensionManifest } from '${sdk.name}/validation';
    extensionManifest.parse(${JSON.stringify(sample)});`);
  const id = JSON.parse(form).id;
  writeFileSync(join(temp, 'form.json'), form);
  writeFileSync(join(temp, 'gesture.mjs'), gesture);
  run(process.execPath, ['--check', 'gesture.mjs']);
  const bin = executable => join(temp, 'node_modules/.bin', executable);
  run(bin('gr4-build-panel'), ['form.json', 'staging']);
  run(bin('gr4-approve-panel'), ['--check', 'staging', id, '1.0.0']);
  run(bin('gr4-install-panel'), [join('staging', id, '1.0.0'), 'extensions']);
  run(bin('gr4-approve-panel'), ['--check', 'extensions', id, '1.0.0']);
  const entry = JSON.parse(manifest);
  writeFileSync(join(temp, 'instrument.js'), module);
  writeFileSync(join(temp, 'harness.js'), harness);
  const nested = join('staging', entry.id, entry.version);
  run(bin('esbuild'), ['instrument.js', '--bundle', '--format=esm', '--platform=browser', '--outfile=' + join(nested, entry.panels[0].entry)]);
  run(bin('esbuild'), ['harness.js', '--bundle', '--format=esm', '--platform=browser', '--outfile=mock.mjs']);
  writeFileSync(join(temp, nested, 'manifest.json'), manifest);
  run(bin('gr4-approve-panel'), ['--check', 'staging', entry.id, entry.version]);
  console.log('Packed author checks passed', sdk.name, sdk.version);
} finally {
  rmSync(temp, { force: true, recursive: true });
}
