// Installed desktop check. Uses only the synthetic AM example and a temporary profile.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connectTarget, pause } from './browser-devtools.mjs';

const graph = JSON.parse(await readFile(new URL('../examples/studio-blocks-sidebands.gr4s', import.meta.url), 'utf8'));
graph.metadata.application.mode = 'popout';
graph.metadata.studio.variables.find(v => v.name === 'sample_rate').argument = { minimum: 1, maximum: 24000 };
const content = JSON.stringify(graph);
const dir = await mkdtemp(path.join(tmpdir(), 'studio-application-'));
const file = path.join(dir, 'Signal test.gr4s');
const profile = path.join(dir, 'profile');
await writeFile(file, content);
const child = spawn(process.argv[2] ?? 'gr4-studio', [file, '--app', '--set', 'sample_rate=8000',
  '--user-data-dir=' + profile, '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0'], {
  env: { ...process.env, GR4_STUDIO_BACKEND_LOG_FILE: path.join(dir, 'backend.log'),
    GR4_STUDIO_CONTROL_PLANE_BASE_URL: 'http://127.0.0.1:9' },
});
let log = '';
const exited = new Promise(resolve => {
  child.once('error', error => { log += error.message; resolve(-1); });
  child.once('exit', resolve);
});
for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { log += data; });

async function until(check) {
  for (let i = 0; i < 150 && child.pid && child.exitCode === null; i++) {
    const result = await check();
    if (result) return result;
    await pause(100);
  }
  throw Error('Studio did not reach ' + check + '\n' + log);
}

let tab;
try {
  await until(() => log.includes('Backend reachable via /blocks'));
  const port = (await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0];
  const base = log.match(/Using managed local backend (http:\/\/127.0.0.1:\d+)/)?.[1];
  assert.ok(base);
  const get = async url => (await fetch(url)).json();
  const pages = async () => (await get('http://127.0.0.1:' + port + '/json/list')).filter(p => p.type === 'page');
  tab = await connectTarget(await until(async () => (await pages())[0]));
  const { waitFor, evaluate } = tab;
  const session = async () => {
    const data = await get(base + '/sessions');
    const list = data.sessions ?? data;
    assert.equal(list.length, 1);
    return list[0];
  };
  const settings = async id => (await get(base + '/sessions/' + (await session()).id + '/blocks/' + id + '/settings')).settings;
  const click = name => evaluate('[...document.querySelectorAll("button")].find(b=>b.innerText.includes("' + name + '")).click()');
  const plots = "document.querySelectorAll('canvas').length >= 3 && !document.body.innerText.includes('Connecting')";
  await waitFor(plots);
  assert.equal((await pages()).length, 1);
  assert.equal(await evaluate('document.querySelectorAll(".react-flow,.inspector").length'), 0);
  assert.equal((await session()).state, 'running');
  assert.equal(Number((await settings('clock')).sample_rate), 8000);
  await waitFor('!!document.querySelector("input[type=range]:enabled")');
  await evaluate('(()=>{const slider=document.querySelector("input[type=range]");' +
    'Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(slider,125);' +
    'slider.dispatchEvent(new Event("input",{bubbles:true}));})()');
  await until(async () => Number((await settings('modulation')).tone_frequency) === 125);
  await waitFor('document.body.innerText.includes("125") && !document.body.innerText.includes("Awaiting readback")');
  await click('Stop');
  await waitFor('document.body.innerText.includes("Stopped")');
  assert.equal((await session()).state, 'stopped');
  await click('Start');
  await waitFor(plots);
  assert.equal(Number((await settings('modulation')).tone_frequency), 125);
  await tab.call('Page.close');
  assert.equal(await Promise.race([exited, new Promise(resolve => setTimeout(() => resolve(-1), 9000).unref())]), 0);
  assert.equal(await fetch(base + '/sessions').then(() => true, () => false), false);
  assert.equal(await readFile(file, 'utf8'), content);
  assert.equal(existsSync(path.join(profile, 'state/workspace.json')), false);
  console.log('Standalone launch, typed override, live slider, restart, ownership and cleanup passed.');
} finally {
  tab?.socket.close();
  if (child.pid && child.exitCode === null) {
    child.kill('SIGTERM');
    await exited;
  }
  await rm(dir, { recursive: true, force: true });
}
