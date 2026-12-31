// Use a local Vite server proxied to a disposable, installed native runtime.
// STUDIO_URL=http://127.0.0.1:5173 node scripts/visualization-browser-acceptance.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connectBrowser, connectTarget, pause } from './browser-devtools.mjs';

// Pass --http to exercise HTTP JSON and new-tab handoff instead.
const http = process.argv.includes('--http');
// --plain-http uses a loopback-mapped host. Allow studio.test in the Vite server config.
const plainHttp = process.argv.includes('--plain-http');
const origin = process.env.STUDIO_URL ?? 'http://127.0.0.1:5173';
const browserUrl = new URL(origin);
if (plainHttp) browserUrl.hostname = 'studio.test';
const profile = await mkdtemp(path.join(tmpdir(), 'studio-visualization-'));
const browser = spawn(process.env.CHROME_PATH ?? 'google-chrome', [
  '--headless=new', '--no-first-run', '--disable-gpu', '--disable-popup-blocking',
  ...(plainHttp ? ['--no-proxy-server', '--host-resolver-rules=MAP studio.test 127.0.0.1'] : []),
  '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] });
let log = '';
browser.stderr.on('data', chunk => { log = (log + chunk).slice(-2000); });
let client;
let session;
let writes = 0;
const example = JSON.parse(await readFile('examples/studio-blocks-sidebands.gr4s', 'utf8'));
if (http) example.graph.nodes.find(node => node.id === 'spectrum').parameters.transport.value = 'http_poll';
// An explicit trace must survive a producer with persistence enabled.
// Emit a tag at sample 512 of each 1,024-sample waveform.
example.graph.nodes.find(node => node.id === 'spectrum').parameters.persistence = { kind: 'literal', value: true };
const clock = example.graph.nodes.find(node => node.id === 'clock');
Object.assign(clock.parameters, {
  tag_times: { kind: 'literal', value: '[62500000]' },
  tag_values: { kind: 'literal', value: '["Trigger/A"]' },
  repeat_period: { kind: 'literal', value: '125000000' },
});
example.metadata.studio.workspaces = { boards: [
  { id: 'blank', name: 'Blank', mode: 'docked', snap: true, overlap: false, placements: [] },
  { id: 'trace', name: 'Trace', mode: 'floating', snap: true, overlap: true,
    placements: [{ panelId: 'spectrum', x: 16, y: 16, width: 640, height: 400, hidden: false }] },
] };
const panels = example.metadata.studio.panels;
const spectrum = panels.find(p => p.id === 'spectrum');
panels.push({ ...spectrum, id: 'second-view', kind: 'histogram', visualizationId: 'builtin.phosphor',
  plotStyle: { palette: { kind: 'custom', colors: ['#ff2255'] } } });
const diagnostics = 'window.hub.diagnostics()';
const fft = `${diagnostics}.find(row=>row.streamId==="spectrum")`;
const heap = async () => {
  await client.call('HeapProfiler.collectGarbage');
  return (await client.call('Runtime.getHeapUsage')).usedSize;
};

try {
  client = await connectBrowser(browser, profile, () => log, ({ method, params }) => {
    if (method === 'Network.requestWillBeSent' && params.request.method === 'POST' && new URL(params.request.url).pathname.endsWith('/settings')) writes++;
  });
  const { call, evaluate, waitFor } = client;
  await call('Page.enable');
  await call('Network.enable');
  await call('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1440, deviceScaleFactor: 1, mobile: false });
  await call('Page.navigate', { url: browserUrl.href });
  await pause(1500);
  await waitFor('document.body?.innerText.includes("Block Catalog")');
  if (plainHttp) assert.equal(await evaluate('!window.isSecureContext && !navigator.locks'), true);
  const installed = await evaluate(`(async () => {
    const {useEditorStore} = await import('/src/features/graph-editor/store/editorStore.ts');
    const {useRuntimeSessionStore} = await import('/src/features/runtime-session/store/runtimeSessionStore.ts');
    window.hub = (await import('/src/features/application/runtime/snapshot-hub.ts')).snapshots;
    window.commands = (await import('/src/lib/commands/studio-commands.ts')).studioCommands;
    window.editor = useEditorStore.getState;
    window.runtime = useRuntimeSessionStore.getState;
    const name = 'sidebands.gr4s';
    window.showOpenFilePicker = async () => [{
      name, getFile:async()=>new File([${JSON.stringify(JSON.stringify(example))}], name),
      createWritable:async()=>({ write:async()=>{},close:async()=>{} }),
    }];
    return commands.execute('open');
  })()`);
  assert.equal(installed, true);
  await waitFor('editor().studioPanels?.length===5');
  await pause(1500);
  await call('Page.bringToFront');
  assert.ok(await evaluate("commands.execute('run')"));
  session = await evaluate('runtime().contextsByTabId[runtime().activeTabId].session');
  assert.equal(session.state, 'running');
  const command = name => evaluate(`commands.execute(${JSON.stringify(name)})`);
  await waitFor(`${fft}?.received > 8`);
  const initial = await evaluate(fft);
  console.log('initial', JSON.stringify(initial));
  assert.equal(initial.transport, http ? 'http_poll' : 'websocket');
  assert.equal(initial.sockets, http ? 0 : 1);
  if (http) assert.equal(initial.requests + initial.pollTimers, 1);
  assert.equal(initial.consumers.length, 2);
  assert.ok(initial.consumers.every(c => c.delivered > 0 && !c.errors));
  await waitFor(`document.querySelectorAll('article canvas').length >= 6`);
  const layers = await evaluate(`Array.from(document.querySelectorAll('article'), a => a.querySelectorAll('canvas').length)`);
  assert.deepEqual(layers.filter(Boolean).sort(), [1, 1, 2, 2]);
  for (const deviceScaleFactor of [2, 1]) {
    await call('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1440, deviceScaleFactor, mobile: false });
    await waitFor(`document.querySelector('[title*=trigger_name]') !== null`);
    await pause(250);
    const marker = await evaluate(`(() => {
      const tag = document.querySelector('[title*=trigger_name]');
      const box = tag.closest('article').querySelector('.u-over').getBoundingClientRect();
      const line = tag.getBoundingClientRect();
      return [line.left - box.left - box.width * 512 / 1023, line.top - box.top, line.height - box.height];
    })()`);
    assert.ok(marker.every(delta => Math.abs(delta) < 1), JSON.stringify({ deviceScaleFactor, marker }));
  }
  const colors = await evaluate('editor().studioPanels.filter(p=>p.nodeId==="spectrum").map(p=>p.plotStyle.palette.colors[0])');
  assert.deepEqual(colors, ['#22d3ee', '#ff2255']);
  const counts = await evaluate(`${fft}.consumers.map(c=>c.delivered)`);
  await evaluate(`editor().setStudioPanels(editor().studioPanels.map(p => p.id === 'second-view'
    ? { ...p, plotStyle: { ...p.plotStyle, decayMs: 750 } } : p))`);
  await pause(350);
  const edited = await evaluate(fft);
  assert.ok(edited.consumers.every((c, i) => c.delivered > counts[i]), 'Style edit reset delivery');
  await evaluate("document.querySelectorAll('article').forEach(el=>el.style.display='none')");
  await waitFor(`${diagnostics}.length===0`);
  await evaluate("document.querySelectorAll('article').forEach(el=>el.style.removeProperty('display'))");
  await waitFor(`${fft}?.received>2 && ${fft}.consumers.length===2`);
  console.log('visibility restored', colors);
  const memory = [await heap()];
  const paced = await evaluate(`(async () => {
    const hub = window.hub;
    const source = ${fft};
    const releaseSlow = hub.subscribe(source, {frame: () => new Promise(r => setTimeout(r, 300))});
    const start = performance.now();
    let maxPending = 0;
    for (let i=0; i<50; i++) {
      await new Promise(r=>setTimeout(r,100));
      maxPending = Math.max(maxPending, ...${fft}.consumers.map(c=>c.pending));
    }
    const end = ${fft};
    releaseSlow();
    return {maxPending, seconds:(performance.now()-start)/1000, received:end.received-source.received,
      fast:end.consumers[0].delivered-source.consumers[0].delivered, slow:end.consumers.at(-1), sockets:end.sockets};
  })()`);
  console.log('paced', JSON.stringify(paced));
  assert.equal(paced.maxPending, 1);
  assert.equal(paced.sockets, http ? 0 : 1);
  assert.ok(paced.slow.dropped > 0 && paced.fast > paced.slow.delivered);
  await evaluate(`document.querySelector('canvas').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true}))`);
  await waitFor('document.body.innerText.includes("Pause updates")');
  await evaluate(`[...document.querySelectorAll('button')].find(b=>b.innerText.includes('Pause updates')).click()`);
  await waitFor(`${fft}?.consumers.length===1`);
  const single = await evaluate(fft);
  await pause(400);
  assert.ok((await evaluate(fft)).received > single.received);
  const settings = await evaluate(`(async () => {
    const {scopedSettings} = await import('/src/features/runtime-session/model/scoped-settings.ts');
    const {executionKey} = await import('/src/features/runtime-session/model/stream-identity.ts');
    const {getBlockDetails} = await import('/src/lib/api/block-details.ts');
    const ctx = () => runtime().contextsByTabId[runtime().activeTabId];
    const run = executionKey(ctx().session);
    const node = editor().nodes.find(n=>n.instanceId==='modulation');
    const {editorNodeIdentity} = await import('/src/features/graph-editor/model/types.ts');
    const settings = scopedSettings({sessionId:ctx().sessionId,execution:run,nodeId:node.instanceId,
      parameters:(await getBlockDetails(node.blockTypeId)).parameters,
      current:()=>ctx().session?.state==='running' && executionKey(ctx().session)===run &&
        ctx().submittedNodeIdentities.get(node.instanceId)===node[editorNodeIdentity]});
    const before = (await settings.read()).tone_frequency;
    const staged = await settings.stage({tone_frequency:125});
    await new Promise(r=>setTimeout(r,350));
    return {before, staged, readback:(await settings.read()).tone_frequency};
  })()`);
  console.log('settings', JSON.stringify(settings));
  assert.equal(settings.readback, 125);
  assert.equal(settings.staged.accepted, true);
  assert.equal(writes, 1);
  for (let i = 0; i < 8; i++) {
    await command('graph');
    await waitFor(`${diagnostics}.length===0`);
    await command('application');
    await waitFor(`${fft}?.consumers.length===2`);
    await call('Emulation.setDeviceMetricsOverride', { width: 1500 + i * 20, height: 1250, deviceScaleFactor: 1, mobile: false });
    if (i === 3 || i === 7) memory.push(await heap());
  }
  console.log('cycles', JSON.stringify({ memory, after: await evaluate(diagnostics) }));
  const network = offline => call('Network.emulateNetworkConditions', {
    offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1,
  });
  await network(true);
  await waitFor(`runtime().contextsByTabId[runtime().activeTabId].disconnected && ${diagnostics}.length===0`);
  await network(false);
  await waitFor(`${fft}?.received>2 && ${fft}.consumers.length===2`);
  assert.equal((await evaluate(fft)).execution, initial.execution);
  assert.equal(writes, 1);
  console.log('network recovered', JSON.stringify(await evaluate(fft)));
  await evaluate(`editor().setApplication({mode:'${http ? 'new_tab' : 'popout'}', renderer:'react'})`);
  await waitFor(`${diagnostics}.length===0`);
  const port = (await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0];
  const opened = new Set();
  async function connectDisplay(target) {
    opened.add(target.id);
    let crashed = false;
    const tab = await connectTarget(target, ({ method }) => {
      if (method === 'Inspector.targetCrashed') crashed = true;
    });
    if (plainHttp) await tab.call('Inspector.enable');
    await tab.call('Page.bringToFront');
    await tab.waitFor(`document.querySelector("header summary")?.title === ${JSON.stringify('Session ' + initial.sessionId)}`);
    await tab.evaluate('document.querySelector("header summary").click()');
    await tab.waitFor(`document.body.innerText.includes(${JSON.stringify('Session ' + initial.sessionId)})`);
    await tab.evaluate('document.querySelector("header summary").click()');
    await tab.evaluate("(async()=>{window.hub=(await import('/src/features/application/runtime/snapshot-hub.ts')).snapshots})()");
    await tab.waitFor(`${fft}?.received>2`);
    return { ...tab, id: target.id, crashed: () => crashed };
  }
  async function open() {
    assert.ok(await command('openDisplay'));
    for (let i = 0; i < 50; i++) {
      await pause(150);
      const targets = await fetch(`http://127.0.0.1:${port}/json`).then(r => r.json());
      const target = targets.find(t => t.type === 'page' && t.url.includes('/app-runtime/') && !opened.has(t.id));
      if (target) return connectDisplay(target);
    }
    throw Error('Display did not open.');
  }
  const first = await open();
  const selectTab = id => first.evaluate(`document.querySelector('[data-workspace="${id}"]').click()`);
  await selectTab('blank');
  await first.waitFor(`${diagnostics}.length===0 && !document.querySelector('[data-instrument]')`);
  await selectTab('trace');
  await first.waitFor(`${fft}?.received>2 && ${fft}.consumers.length===1`);
  await first.evaluate(`document.querySelector('.instrument-grip').dispatchEvent(
    new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))`);
  await first.waitFor(`document.querySelector('[data-instrument=spectrum]').style.left==='32px'`);
  await selectTab('');
  await first.waitFor(`${fft}?.received>2 && ${fft}.consumers.length===2`);
  assert.equal((await first.evaluate(fft)).execution, initial.execution);
  assert.equal(await evaluate('editor().workspaces.boards[1].placements[0].x'), 16);
  console.log('Display tabs switched layouts without changing execution or source positions.');
  async function openIndependentDisplay() {
    // A new DevTools tab has no opener. Crashing its renderer must leave
    // the previously opened display available to click Show here.
    const snapshot = await first.evaluate(`JSON.parse(sessionStorage.getItem(
      'gr4-studio:display-application:' + decodeURIComponent(location.pathname.split('/').at(-1))))`);
    const url = await evaluate(`(async () => {
      const { buildDisplayApplicationUrl, writeDisplayApplicationLaunchSnapshot } =
        await import('/src/features/application/runtime/display-application-launch.ts');
      return buildDisplayApplicationUrl(writeDisplayApplicationLaunchSnapshot(${JSON.stringify(snapshot)}).launchId);
    })()`);
    const target = await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' }).then(r => r.json());
    return connectDisplay(target);
  }
  const second = plainHttp ? await openIndependentDisplay() : await open();
  assert.equal(await evaluate('document.body.innerText.includes("Browser blocked")'), false);
  await first.waitFor(`${diagnostics}.length===0 && document.body.innerText.includes("Display moved")`);
  assert.equal(await second.evaluate('document.body.innerText.includes("Read-only display")'), false);
  const prior = await second.evaluate(fft);
  await evaluate(`fetch('/api/sessions/${session.id}/restart',{method:'POST'}).then(r=>r.json())`);
  await second.waitFor(`${fft}?.received>2 && ${fft}.execution!==${JSON.stringify(prior.execution)}`);
  await second.waitFor('document.body.innerText.includes("Read-only display")');
  const restarted = await second.evaluate(fft);
  assert.equal(restarted.endpoint, prior.endpoint);
  assert.equal(restarted.sockets, http ? 0 : 1);
  assert.equal(writes, 1);
  console.log('restarted', JSON.stringify(restarted));
  if (plainHttp) {
    await second.evaluate(`window.addEventListener('pagehide', () => localStorage.setItem('owner-pagehide', 'true'))`);
    // DevTools may drop the crash command response with the renderer.
    second.socket.send(JSON.stringify({ id: 0, method: 'Page.crash' }));
    for (let i = 0; i < 100 && !second.crashed(); ++i) await pause(50);
    assert.ok(second.crashed(), 'DevTools did not report the renderer crash.');
    assert.equal(first.crashed(), false, 'The two displays shared a renderer.');
    await first.call('Page.bringToFront');
    await first.evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Show here').click()`);
    await first.waitFor(`${fft}?.received>2`);
    assert.equal(await first.evaluate('localStorage.getItem("owner-pagehide")'), null);
    console.log('Show here reclaimed the running session after a renderer crash.');
    await fetch(`http://127.0.0.1:${port}/json/close/${second.id}`);
  } else {
    await second.call('Page.close');
  }
  await first.call('Page.close');
  await pause(500);
  const state = await evaluate(`fetch('/api/sessions/${session.id}').then(r=>r.json())`);
  assert.equal(state.state, 'running');
  const third = await open();
  await evaluate("editor().setApplication({mode:'in_app',renderer:'react'})");
  await pause(200);
  await call('Page.bringToFront');
  await pause(500);
  assert.ok(await command('application'));
  await waitFor(`${fft}?.received>2`);
  await third.waitFor(`${diagnostics}.length===0`);
  await third.call('Page.close');
  assert.equal(await evaluate('Object.keys(localStorage).filter(k=>k.startsWith("gr4-studio:display-application:")).length'), 0);
  await command('stop');
  await waitFor(`${diagnostics}.length===0`);
  console.log('released', await evaluate(diagnostics), 'writes', writes);
} finally {
  if (session) {
    const url = `${origin}/api/sessions/${session.id}`;
    const state = await fetch(url).then(r => r.json());
    if (state.state === 'running') await fetch(url + '/stop', { method: 'POST' });
    await fetch(url, { method: 'DELETE' });
  }
  client?.socket.close();
  browser.kill();
  await pause(500);
  await rm(profile, { recursive: true, force: true, maxRetries: 3 });
}
