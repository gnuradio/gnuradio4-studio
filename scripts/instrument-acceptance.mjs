// Run against a disposable Vite + native backend with the reviewed spectrum-peak example enabled.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connectBrowser, connectTarget, pause } from './browser-devtools.mjs';

const origin = process.env.STUDIO_URL;
assert(origin);
const out = process.env.INSTRUMENT_EVIDENCE ?? '.evidence/instruments';
await mkdir(out, { recursive: true });
const graph = JSON.parse(await readFile('examples/instrument-sidebands.gr4s', 'utf8'));
const profile = await mkdtemp(join(tmpdir(), 'studio-instruments-'));
const browser = spawn(process.env.CHROME_PATH ?? 'google-chrome', [
  '--headless=new', '--no-first-run', '--disable-gpu', '--disable-popup-blocking',
  '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] });
let log = '';
browser.stderr.on('data', chunk => { log = (log + chunk).slice(-2000); });
let client, session;
let submissions = 0;

function resources() {
  const table = execFileSync('ps', ['-axo','pid=,ppid=,rss=,time='], { encoding: 'utf8' })
    .trim().split('\n').map(row => row.trim().split(/\s+/));
  const tree = new Set([String(browser.pid)]);
  for (let i = 0; i < 6; i++) for (const [id, parent] of table) if (tree.has(parent)) tree.add(id);
  let cpu = 0, rss = 0;
  for (const [id,, size, time] of table) if (tree.has(id)) {
    cpu += time.split(':').reduce((n, part) => 60 * n + Number(part), 0);
    rss += Number(size) / 1024;
  }
  return { cpu, rss };
}

try {
  client = await connectBrowser(browser, profile, () => log, ({ method, params }) => {
    if (method === 'Network.requestWillBeSent' && params.request.method === 'POST' &&
        new URL(params.request.url).pathname === '/api/sessions') submissions++;
  });
  const { call, evaluate, waitFor } = client;
  const command = name => evaluate(`commands.execute(${JSON.stringify(name)})`);
  const capture = async (name, target = client) => writeFile(join(out, name + '.png'),
    Buffer.from((await target.call('Page.captureScreenshot')).data, 'base64'));
  const choose = async id => {
    await evaluate(`(() => { const el = document.querySelector('[aria-label="Workspace"]');
      el.value = ${JSON.stringify(id)}; el.dispatchEvent(new Event('change', { bubbles:true })); })()`);
    await pause(350);
  };
  const click = async label => {
    const el = `[...document.querySelectorAll('button')].find(b => b.offsetWidth && b.innerText.trim()===${JSON.stringify(label)})`;
    await waitFor('!!' + el);
    await evaluate(el + '.click()');
    await pause(150);
  };
  await call('Page.enable');
  await call('Network.enable');
  await call('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.observerErrors=[];
    addEventListener('error', e=>window.observerErrors.push([Math.round(performance.now()), e.message,
      document.querySelector('.instrument-viewport')?.dataset.design,
      document.querySelector('[aria-label="Workspace"]')?.value,
      document.querySelectorAll('[data-instrument]').length]));
  ` });
  await call('Runtime.enable');
  await call('Emulation.setDeviceMetricsOverride', { width: 1728, height: 1216, deviceScaleFactor: 1, mobile: false });
  await call('Page.navigate', { url: origin });
  await waitFor('document.body?.innerText.includes("Block Catalog")');
  await evaluate(`(async () => {
    window.hub = (await import('/src/features/application/runtime/snapshot-hub.ts')).snapshots;
    window.commands = (await import('/src/lib/commands/studio-commands.ts')).studioCommands;
    window.editor = (await import('/src/features/graph-editor/store/editorStore.ts')).useEditorStore.getState;
    window.runtime = (await import('/src/features/runtime-session/store/runtimeSessionStore.ts')).useRuntimeSessionStore.getState;
    window.appearance = (await import('/src/features/themes/theme-store.ts')).themeManager;
    const dir = await navigator.storage.getDirectory();
    window.rfFile = await dir.getFileHandle('RF.gr4s',{ create:true });
    const writer = await rfFile.createWritable();
    await writer.write(${JSON.stringify(JSON.stringify(graph))});
    await writer.close();
    window.showOpenFilePicker = async () => [rfFile];
  })()`);
  await command('open');
  await waitFor(`editor().studioPanels.length === 6 && !!document.querySelector('[data-resolved-block-details="${new Set(graph.graph.nodes.map(n => n.blockType)).size}"]')`);
  await command('run');
  const current = 'runtime().contextsByTabId[runtime().activeTabId].session';
  session = await evaluate(current);
  assert.equal(session?.state, 'running');
  const ready = 'hub.diagnostics().length === 4 && hub.diagnostics().every(r => r.sockets===1 && r.received>3 && r.consumers.every(c=>!c.errors))';
  await waitFor(ready);
  await waitFor('document.querySelector("[data-spectrum-peak]")?.textContent.includes("Power")');
  await pause(Number(process.env.WARMUP_MS ?? 8400));
  await capture('rf-operate');
  await command('workspace');
  await waitFor('!!document.querySelector(".instrument-grip")');
  async function drag(selector, dx, dy) {
    const [x,y] = await evaluate(`(() => {const b=document.querySelector('${selector}').getBoundingClientRect();
      return [b.x+b.width/2,b.y+b.height/2]})()`);
    for (let i = 0; i <= 13; i++) await call('Input.dispatchMouseEvent', {
      type: !i ? 'mousePressed' : i === 13 ? 'mouseReleased' : 'mouseMoved',
      x: x + dx * Math.min(i,12)/12, y: y + dy * Math.min(i,12)/12, buttons: i===13 ? 0 : 1, button:'left', clickCount:1,
    });
    await pause(150);
  }
  await drag('[data-instrument=spectrum] .instrument-grip', 33, 16);
  await drag('[data-instrument=spectrum] .instrument-resize', -32, -16);
  const rect = 'editor().workspaces.boards[0].placements.find(p=>p.panelId==="spectrum")';
  assert.deepEqual(await evaluate(rect), { panelId:'spectrum', x:48, y:32, width:752, height:384, hidden:false });
  await capture('rf-design');
  await evaluate('document.querySelector("[data-instrument=spectrum] .instrument-grip").focus()');
  await call('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowRight',code:'ArrowRight',modifiers:1});
  await waitFor(rect + '.x===49');
  await call('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowRight',code:'ArrowRight',modifiers:1});
  await evaluate('document.querySelector(\'[aria-label="Shown · AM sidebands"]\').click()');
  await waitFor('hub.diagnostics().find(r=>r.streamId==="spectrum")?.consumers.length===1');
  await click('Hidden');
  await waitFor('hub.diagnostics().find(r=>r.streamId==="spectrum")?.consumers.length===2');
  await command('save');
  assert.deepEqual(JSON.parse(await evaluate('rfFile.getFile().then(file=>file.text())')).metadata.studio.workspaces.boards[0].placements.at(-1),
    await evaluate(rect));
  await evaluate('window.spectrumHost = document.querySelector("[data-instrument=spectrum] article"); void 0');
  await command('application');
  await waitFor('!document.querySelector(".instrument-grip")');
  assert(await evaluate('spectrumHost === document.querySelector("[data-instrument=spectrum] article")'));
  await evaluate('delete window.spectrumHost');
  const savedBoard = await evaluate('editor().workspaces');
  await evaluate(`document.querySelector('[aria-label="Shown · AM sidebands"]').click()`);
  await waitFor('!document.querySelector("[data-instrument=spectrum]")');
  await evaluate(`document.querySelector('[aria-label="Hidden · AM sidebands"]').click()`);
  await waitFor(ready);
  // The shared peak reader can keep this stream ready while the plot remounts.
  await waitFor('document.querySelector("[data-instrument=spectrum] canvas")?.width > 20');
  assert.deepEqual(await evaluate('editor().workspaces'), savedBoard);
  // Emulate the browser declining this particular popup, leaving the live host intact.
  assert(await evaluate(`(() => {
    const open = window.open;
    const canvas = document.querySelector('[data-instrument=spectrum] canvas');
    try {
      window.open = () => null;
      document.querySelector('[aria-label="Detach AM sidebands"]').click();
    } finally { window.open = open; }
    return canvas === document.querySelector('[data-instrument=spectrum] canvas');
  })()`));
  await waitFor('!!document.querySelector(".instrument-nav [role=alert]")');
  assert(await evaluate('!!document.querySelector("[data-instrument=spectrum] canvas")'));
  console.log('Operate retained the mount. Visibility preserved order and geometry. Blocked popup kept the inline host.');
  const heap = async () => {
    await call('HeapProfiler.collectGarbage');
    return (await call('Runtime.getHeapUsage')).usedSize / 1048576;
  };
  async function measure(mode) {
    await waitFor(ready);
    await pause(750);
    const initialHeap = await heap();
    const before = resources();
    const sample = await evaluate(`(async () => {
      const readings = () => hub.diagnostics().map(s => ({id:s.streamId, frames:s.received, sockets:s.sockets,
        subscriptions:s.consumers.length, errors:s.consumers.reduce((n,c)=>n+c.errors,0)}));
      const start = performance.now(), initial = readings(), gaps = [];
      let previous = start;
      await new Promise(done => requestAnimationFrame(function frame(t) {
        gaps.push(t-previous); previous=t;
        if(t-start<${Number(process.env.INTERVAL_MS ?? 6000)}) requestAnimationFrame(frame); else done();
      }));
      const seconds = (performance.now()-start)/1000;
      return { seconds, rafP95:gaps.sort((a,b)=>a-b)[Math.floor(gaps.length*.95)], streams:readings().map(s=>({
        ...s, fps:(s.frames-initial.find(r=>r.id===s.id).frames)/seconds })) };
    })()`);
    const after = resources();
    console.log(JSON.stringify({ mode, ...sample, cpuPercent:100*(after.cpu-before.cpu)/sample.seconds,
      rssDeltaMiB:after.rss-before.rss, heapDeltaMiB:(await heap())-initialHeap }));
    assert(sample.streams.every(row => row.fps > 0 && !row.errors && row.sockets === 1));
  }
  await choose('');
  await measure('docked');
  await choose('rf-survey');
  await measure('freeform');
  await command('workspace');
  const port = (await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0];
  const pages = async () => (await fetch('http://127.0.0.1:' + port + '/json/list').then(r=>r.json()))
    .filter(row=>row.type==='page');
  for (let cycle=0; cycle<5; cycle++) {
    await click('AM sidebands');
    const previous = await pages();
    if (!cycle) await evaluate(`document.querySelector('[aria-label="Detach AM sidebands"]').click()`);
    else await click('Detach');
    await pause(180);
    const target = await connectTarget((await pages()).find(row => !previous.some(p => p.id === row.id)));
    await target.waitFor('document.querySelector("canvas")?.width > 20');
    await waitFor('!document.querySelector("[data-instrument=spectrum]")');
    if (!cycle) {
      await command('application');
      await call('Page.bringToFront');
      await measure('detached');
      await evaluate('appearance.select("builtin.paper")');
      await target.waitFor('document.documentElement.dataset.theme==="builtin.paper"');
      await target.call('Emulation.setDeviceMetricsOverride',{ width:720,height:460,deviceScaleFactor:2,mobile:false });
      await target.waitFor('devicePixelRatio===2');
      await capture('rf-child',target);
      await evaluate('appearance.select("builtin.dark")');
      await command('workspace');
    }
    if (cycle%2) await click('Reattach');
    else await target.call('Page.close');
    target.socket.close();
    await waitFor('!!document.querySelector("[data-instrument=spectrum] canvas")');
    await waitFor(ready);
    assert.equal(await evaluate('hub.diagnostics().find(r=>r.streamId==="spectrum").consumers.length'),2);
    console.log('closed',cycle,'heap MiB',await heap());
  }
  // Switching graph tabs must revoke the old surface before another graph can reuse its IDs.
  const count = (await pages()).length;
  await click('AM sidebands');
  await click('Detach');
  assert.equal((await pages()).length, count+1);
  await command('new');
  await waitFor('hub.diagnostics().length===0 && editor().nodes.length===0');
  await pause(350);
  assert.equal((await pages()).length, count);
  await evaluate(`[...document.querySelectorAll('button.max-w-40[title="RF.gr4s"]')].find(b=>b.offsetWidth).click()`);
  await waitFor('editor().nodes.length>0');
  await waitFor(current + '?.state==="running"');
  await waitFor(ready);
  await waitFor(rect + '.x===49');
  await choose('interference');
  await waitFor('hub.diagnostics().length===3');
  await choose('rf-survey');
  await click('AM sidebands');
  for (let i=0; i<12; i++) await click('Duplicate');
  await command('application');
  await waitFor('hub.diagnostics().find(r=>r.streamId==="spectrum").consumers.length===14');
  await measure('18 instruments');
  await command('workspace');
  await click('+ New');
  await waitFor('editor().workspaces.boards.length===3');
  await evaluate('document.querySelector(".instrument-nav details").open=true');
  await click('+ Number');
  await waitFor('editor().studioPanels.length===19');
  await click('+ Slider');
  await waitFor('editor().studioPanels.length===20');
  await command('save');
  const saved = JSON.parse(await evaluate('rfFile.getFile().then(file=>file.text())'));
  assert.equal(saved.metadata.studio.workspaces.boards.length,3);
  assert.equal(saved.metadata.studio.panels.at(-1).widgets[0].inputKind,'slider');
  assert.equal(submissions,1);
  assert.equal(await evaluate(current+'.executionId'),session.executionId);
  await command('stop');
  await waitFor('hub.diagnostics().length===0');
  console.log('No resubmission. Released all subscriptions.');
  await command('open');
  await waitFor('editor().workspaces?.boards.length===3 && editor().studioPanels.length===20');
  await command('workspace');
  await choose('rf-survey');
  await waitFor(rect+'.x===49');
  console.log('Renderer diagnostics', client.browserErrors, await evaluate('observerErrors'));
  assert.deepEqual(client.browserErrors,[]);
  console.log('Reopened saved workspaces and controls. No renderer errors.');
} catch (error) {
  if (client) console.error(await client.evaluate('[document.body?.innerText.slice(-1100),window.hub?.diagnostics().map(s=>[s.streamId,s.received,s.consumers.length])]'),client.browserErrors);
  throw error;
} finally {
  if (session) {
    const url = origin + '/api/sessions/' + session.id;
    const state = await fetch(url).then(r=>r.json());
    if (state.state === 'running') await fetch(url + '/stop', { method:'POST' });
    await fetch(url, { method:'DELETE' });
  }
  client?.socket.close();
  browser.kill();
  await pause(500);
  await rm(profile, { recursive:true, force:true, maxRetries:3 });
}
