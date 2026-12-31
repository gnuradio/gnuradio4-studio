// Run against already installed Studio. Use a disposable Control Plane and profile.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connectBrowser, connectTarget, pause } from './browser-devtools.mjs';

const typeId = 'gr::density::DensitySink<complex<float32>>';
const mode = process.argv[2] ?? 'websocket';
assert.ok(['websocket', 'missing', 'restore', 'detached', 'coexist'].includes(mode), `Unsupported acceptance mode ${mode}.`);
const fixture = process.env.STUDIO_QUALIFICATION_GRAPH;
const desktop = Boolean(process.env.STUDIO_DEVTOOLS_PORT);
const sockets = new Map();
const payloads = new Map();
const requests = [];
let client;
let browser;
let profile;
let session;
let origin;

async function loadGraph() {
  if (fixture) return readFile(fixture, 'utf8');
  const example = 'qualification/constellation-density';
  if (mode !== 'coexist') return readFile(`${example}/source.gr4s`, 'utf8');

  const document = JSON.parse(await readFile(`${example}/density.gr4s`, 'utf8'));
  document.graph.nodes.push({
    id: 'preview', blockType: 'gr::studio::StudioSeriesSink<complex<float32>>',
    position: { x: 304, y: 320 }, parameters: { transport: { kind: 'literal', value: 'websocket' } },
    stream: { contracts: [{ transport: 'websocket', payloadFormat: 'series-window-json-v1', wire: 'json' }] },
  });
  document.graph.edges.push({
    id: 'signal-to-preview', source: { nodeId: 'signal', portId: 'out' }, target: { nodeId: 'preview', portId: 'in#0' },
  });
  const { panels, layout } = document.metadata.studio;
  panels.push({
    id: 'preview-panel', nodeId: 'preview', kind: 'series', visualizationId: 'builtin.series',
    visible: true, previewOnCanvas: false,
  });
  layout.root.children.push({ kind: 'pane', panelId: 'preview-panel' });
  layout.root.sizes.push(1);
  return JSON.stringify(document);
}

function observe({ method, params }) {
  if (method === 'Network.webSocketCreated') sockets.set(params.requestId, params.url);
  if (method === 'Network.webSocketFrameReceived' && params.response.opcode === 2) {
    payloads.set(params.requestId, params.response.payloadData);
  }
  if (method === 'Network.requestWillBeSent') requests.push(params.request);
}

try {
  if (desktop) {
    const targets = await fetch('http://127.0.0.1:' + process.env.STUDIO_DEVTOOLS_PORT + '/json').then(r => r.json());
    const target = targets.find(item => item.url.startsWith('http://127.0.0.1:'));
    origin = new URL(target.url).origin;
    client = await connectTarget(target, observe);
  } else {
    origin = process.env.STUDIO_URL;
    assert.ok(origin, 'Set STUDIO_URL to an already built browser deployment.');
    profile = await mkdtemp(join(tmpdir(), 'studio-declarative-'));
    browser = spawn('google-chrome', ['--headless=new', '--no-first-run', '--disable-gpu', '--disable-popup-blocking',
      '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore' });
    client = await connectBrowser(browser, profile, () => 'Chrome could not launch', observe);
  }

  const { call, evaluate } = client;
  const waitFor = condition => client.waitFor('Boolean(' + condition + ')');
  await call('Network.enable');
  await call('Page.enable');
  await call('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1260, deviceScaleFactor: 1, mobile: false });
  if (!desktop) {
    await call('Page.navigate', { url: origin });
    await waitFor('document.body?.innerText.includes("Block Catalog")');
    const content = await loadGraph();
    await evaluate(`window.showOpenFilePicker = async () => [{
      name:'density-qualification.gr4s',
      getFile:async()=>new File([${JSON.stringify(content)}], 'density-qualification.gr4s'),
      createWritable:async()=>({write:async text=>window.savedGraph=text,close:async()=>{}}),
    }]`);
    await evaluate('[...document.querySelectorAll("button")].find(b=>b.textContent.trim()==="Open...").click()');
  }
  await waitFor('document.body?.innerText.includes("density-qualification.gr4s")');
  await waitFor('document.querySelectorAll(".react-flow__node").length>=1');

  if (['missing', 'restore', 'detached', 'coexist'].includes(mode)) {
    await waitFor('document.querySelector("button[title^=Run]:not(:disabled)")');
  } else {
    await evaluate(`(() => {
      const input = document.querySelector('[placeholder="Search blocks..."]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'density::densitysink');
      input.dispatchEvent(new Event('input',{bubbles:true}));
    })()`);
    await waitFor('document.body?.innerText.includes("qualification")');
    await evaluate('document.querySelector(\'button[aria-label="Expand all categories"]\')?.click()');
    const block = 'button[title=' + JSON.stringify(typeId) + ']';
    await waitFor(`document.querySelector(${JSON.stringify(block)})`);
    await evaluate(`document.querySelector(${JSON.stringify(block)}).click()`);
    await waitFor('document.querySelectorAll(".react-flow__node").length===2');
    await evaluate('document.querySelector(\'button[title="Fit view"]\').click()');
    await pause(400);

    const handles = await evaluate(`['.react-flow__node[data-id="signal"] .react-flow__handle.source',
      '.react-flow__node:not([data-id="signal"]) .react-flow__handle.target'].map(selector => {
        const r=document.querySelector(selector).getBoundingClientRect();
        return {x:r.x + r.width/2, y:r.y + r.height/2};
      })`);
    const [from, to] = handles;
    const mouse = (type, position, buttons) => call('Input.dispatchMouseEvent', { type, ...position, button: 'left', buttons });
    await mouse('mouseMoved', from, 0);
    await mouse('mousePressed', from, 1);
    for (let i = 1; i <= 15; ++i) {
      await mouse('mouseMoved', { x: from.x + (to.x - from.x) * i / 15, y: from.y + (to.y - from.y) * i / 15 }, 1);
    }
    await mouse('mouseReleased', to, 0);
    await waitFor('document.querySelector(".react-flow__edge")');
    await evaluate('[...document.querySelectorAll("button")].find(b=>b.textContent.trim()==="Design").click()');
    const openView = async key => {
      await waitFor('!!document.querySelector(".add-instrument")');
      await evaluate('document.querySelector(".add-instrument").click()');
      const selector = `document.querySelector('[data-library="view:${key}"]')`;
      await waitFor(`${selector}?.disabled === false`);
      await evaluate(`${selector}.click()`);
      await waitFor('!!document.querySelector("dialog[open]")');
    };
    await openView('org.gnuradio.density/density');
    await waitFor('document.querySelector(\'select[aria-label="Producer transport"]\')');
    const select = (label, value) => evaluate(`(() => {
      const control=document.querySelector('select[aria-label='+JSON.stringify(${JSON.stringify(label)})+']');
      control.value=${JSON.stringify(value)};
      control.dispatchEvent(new Event('change',{bubbles:true}));
    })()`);
    const press = label => evaluate(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)}).click()`);
    await evaluate('document.querySelector("dialog[open] details summary").click()');
    await select('Producer transport', mode);
    await press('Review graph change…');
    await waitFor('!!document.querySelector(".stream-review")');
    await press('Declare stream and add visualization');
    await openView('org.gnuradio.density/peak');
    await press('Add visualization');
    await press('Create independent copy');
    await waitFor('document.querySelectorAll("[data-instrument]").length===3');
    const divider = await evaluate(`(() => {
      const element = document.querySelector('[role="separator"].cursor-row-resize, [role="separator"].cursor-col-resize');
      element.focus();
      return { id: element.id, before: element.getAttribute('aria-valuenow'),
        key: element.classList.contains('cursor-row-resize') ? 'ArrowDown' : 'ArrowRight' };
    })()`);
    const code = divider.key === 'ArrowDown' ? 40 : 39;
    await call('Input.dispatchKeyEvent', { type: 'keyDown', key: divider.key, code: divider.key, windowsVirtualKeyCode: code });
    await call('Input.dispatchKeyEvent', { type: 'keyUp', key: divider.key, code: divider.key, windowsVirtualKeyCode: code });
    const after = await evaluate(`document.getElementById(${JSON.stringify(divider.id)}).getAttribute('aria-valuenow')`);
    assert.notEqual(after, divider.before);
    console.log('Layout editor resize', divider.before, after);
  }

  await waitFor('document.querySelector("button[title^=Run]:not(:disabled)")');
  await evaluate('document.querySelector("button[title^=Run]").click()');
  for (let i = 0; i < 50 && !session; i++) {
    const sessions = await fetch(origin + '/api/sessions').then(r => r.json());
    session = sessions.find(s => s.name === 'density-qualification.gr4s');
    if (!session) await pause(200);
  }
  assert.ok(session, await evaluate('document.body.innerText.slice(-1400)'));
  const base = origin + '/api/sessions/' + session.id;
  for (let i = 0; i < 30 && session.state === 'stopped'; i++) {
    await pause(200);
    session = await fetch(base).then(r => r.json());
  }
  assert.equal(session.state, 'running', JSON.stringify(session));
  assert.equal(session.streams.length, mode === 'coexist' ? 2 : 1);
  assert.ok(session.streams.every(row => row.ready));
  const stream = session.streams.find(row => row.payload_format === 'org.gnuradio.density.grid.v1');
  assert.ok(stream);
  if (mode === 'detached') {
    const debugPort = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0];
    const targets = () => fetch('http://127.0.0.1:' + debugPort + '/json').then(r=>r.json());
    const opened = new Set();
    async function findDisplay() {
      for (let i = 0; i < 50; ++i) {
        const target = (await targets()).find(item => item.url.includes('/app-runtime/') && !opened.has(item.id));
        if (target) {
          opened.add(target.id);
          const tab = await connectTarget(target);
          await tab.call('Page.enable');
          await tab.call('Page.bringToFront');
          await tab.waitFor('document.querySelectorAll("[data-density-stats]").length===3 && document.body.innerText.includes("peak 1024")');
          return tab;
        }
        await pause(150);
      }
      throw Error('Detached display did not open.');
    }
    const first = await findDisplay();
    await evaluate('document.querySelector(\'button[title="Open display"]\').click()');
    const next = await findDisplay();
    await first.waitFor('document.body.innerText.includes("Display moved") && !document.querySelector("[data-density-stats]")');
    await next.evaluate(`(() => {
      const menu = document.querySelector('[aria-label="Density color map"]');
      menu.value = 'cyan';
      menu.dispatchEvent(new Event('change'));
    })()`);
    await next.waitFor('document.querySelector(\'[aria-label="Density color map"]\').value==="cyan"');
    await first.call('Page.close');
    await next.call('Page.close');
    assert.equal((await fetch(base).then(r=>r.json())).state, 'running');
    console.log('Detached custom views handed off, transient config applied, session still running after close.');
  } else if (mode === 'missing') {
    await waitFor('document.body?.innerText.includes("Visualization unavailable")');
    assert.equal(await evaluate('document.querySelectorAll("article canvas").length'), 0);
    const placeholders = await evaluate('document.body.innerText.match(/Visualization unavailable/g)?.length');
    assert.equal(placeholders, 3);
  } else {
    await waitFor('document.querySelectorAll("[data-density-stats]").length===3');
  }
  const submission = requests.find(r => r.method === 'POST' && r.url === origin + '/api/sessions');
  assert.ok(submission?.postData, 'Studio did not submit a native graph.');
  const grc = JSON.parse(submission.postData).grc;
  assert.match(grc, /payload_format:.*org\.gnuradio\.density\.grid\.v1/);
  if (process.env.STUDIO_SUBMISSION) {
    if (mode === 'missing' || mode === 'restore') assert.equal(grc, await readFile(process.env.STUDIO_SUBMISSION, 'utf8'));
    else await writeFile(process.env.STUDIO_SUBMISSION, grc);
  }

  if (!['missing', 'detached'].includes(mode)) {
    const counters = (count, peak) => `[...document.querySelectorAll('[data-density-stats]')].length === 3 &&
      [...document.querySelectorAll('[data-density-stats]')].every(e=>e.textContent.includes('Samples ${count} · populated 4 · peak ${peak}'))`;
    await waitFor(counters(4096, 1024));
    if (mode === 'coexist') await waitFor('document.querySelectorAll("article canvas").length===3');
    else assert.equal(await evaluate('document.querySelectorAll("article canvas").length'), 2);
    const matching = [...sockets].filter(([, url]) => url.endsWith(stream.path));
    assert.equal(matching.length, 1);
    const verifyFrame = count => {
      const frame = Buffer.from(payloads.get(matching[0][0]), 'base64');
      assert.equal(frame.readUInt32LE(0), 0x534e4544);
      assert.equal(frame.readUInt32LE(8), count);
      const cells = [];
      for (let i = 16; i < frame.length; i += 4) {
        const cell = frame.readUInt32LE(i);
        if (cell) cells.push([(i - 16) / 4, cell]);
      }
      assert.deepEqual(cells, [1040, 1072, 3088, 3120].map(index => [index, count / 4]));
    };
    verifyFrame(4096);
    if (mode === 'websocket') {
      await evaluate(`(() => {
        const menus = document.querySelectorAll('[aria-label="Density color map"]');
        menus[0].value = 'amber';
        menus[0].dispatchEvent(new Event('change'));
        document.querySelectorAll('[aria-label="Logarithmic scaling"]')[1].click();
        const field = document.querySelector('[aria-label="Integration samples"]');
        field.value = '8192';
        [...document.querySelectorAll('button')].find(b=>b.textContent==='Stage integration').click();
      })()`);
      await waitFor('document.body.innerText.includes("Accepted for staged application")');
      await waitFor(counters(8192, 2048));
      verifyFrame(8192);
      await evaluate(`[...document.querySelectorAll('button')].find(b=>b.textContent==='Read integration').click()`);
      await waitFor('document.body.innerText.includes("Applied integration 8192")');
      if (!desktop) await evaluate(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Save').click()`);
      await pause(500);
    }
    if (process.env.STUDIO_CHECK_LIFECYCLE && !desktop && mode === 'websocket') {
      const color = await evaluate('document.querySelector("[data-density-stats]").parentElement.style.color');
      await evaluate(`(() => {
        document.querySelector('summary').dispatchEvent(new MouseEvent('click',{bubbles:true}));
        const select = document.querySelector('[aria-label="Theme"]');
        select.value = 'builtin.light';
        select.dispatchEvent(new Event('change',{bubbles:true}));
      })()`);
      await waitFor(`document.querySelector('[data-density-stats]').parentElement.style.color !== ${JSON.stringify(color)}`);
      const widths = () => evaluate('[...document.querySelectorAll("article canvas")].map(c=>c.width)');
      const priorWidths = await widths();
      await call('Emulation.setDeviceMetricsOverride', { width: 1180, height: 880, deviceScaleFactor: 2, mobile: false });
      await waitFor(`JSON.stringify([...document.querySelectorAll('article canvas')].map(c=>c.width)) !== ${JSON.stringify(JSON.stringify(priorWidths))}`);
      const closed = () => requests.filter(r=>r.method==='POST' && r.url.endsWith('/settings')).length;
      assert.equal(closed(), 1);
      await call('Network.emulateNetworkConditions', { offline:true, latency:0, downloadThroughput:-1, uploadThroughput:-1 });
      await waitFor('document.querySelector("[aria-label=\\"Integration samples\\"]") && [...document.querySelectorAll("button")].find(b=>b.textContent==="Stage integration")?.disabled');
      await call('Network.emulateNetworkConditions', { offline:false, latency:0, downloadThroughput:-1, uploadThroughput:-1 });
      await waitFor(counters(8192, 2048));
      const before = await fetch(base).then(r=>r.json());
      const restarted = await fetch(base + '/restart', { method:'POST' });
      assert.ok(restarted.ok, await restarted.text());
      await waitFor(counters(4096, 1024));
      const replaced = await fetch(base).then(r=>r.json());
      assert.notEqual(replaced.execution_id, before.execution_id);
      assert.equal(replaced.streams[0].path, stream.path);
      assert.equal(closed(), 1);
      await fetch(base + '/stop', {method:'POST'});
      await waitFor('![...document.querySelectorAll("[data-density-stats]")].some(e=>e.textContent.includes("Samples"))');
      console.log('Theme, device pixel ratio, network loss, same-URL restart, stop and no settings replay passed');
    }
    console.log('Verified density values and one shared socket', stream.path);
  }
  const extensionRequests = requests.filter(r => r.url.includes('/studio-extensions/'));
  assert.ok(extensionRequests.every(r => /\.(?:json|mjs)$/.test(r.url)));
  if (!desktop && !['missing', 'detached'].includes(mode)) assert.equal(extensionRequests.filter(r => r.url.endsWith('/density.mjs')).length >= 1, true);

  if (process.env.STUDIO_SAVED_GRAPH && mode === 'websocket') {
    const serialized = desktop
      ? await evaluate('window.gr4StudioShell.documents.loadWorkspace().then(saved=>saved.tabs[saved.activeTabIndex].content)')
      : await evaluate('window.savedGraph');
    const graph = JSON.parse(serialized);
    assert.equal(graph.version, 2);
    assert.equal(graph.graph.edges.length, 1);
    assert.equal(graph.graph.nodes.find(n => n.blockType === typeId).stream.contracts.length, 1);
    assert.equal(new Set(graph.metadata.studio.panels.map(p => p.id)).size, 3);
    assert.equal(graph.metadata.studio.layout.version, 2);
    const layout = JSON.stringify(graph.metadata.studio.layout.root);
    assert.match(layout, /"sizes":\[[\d]+\.[\d]+/);
    console.log('Saved layout', layout);
    assert.equal(graph.metadata.studio.panels.filter(p => p.config?.colorMap === 'amber').length, 1);
    assert.equal(graph.metadata.studio.panels.filter(p => p.config?.log).length, 1);
    await writeFile(process.env.STUDIO_SAVED_GRAPH, serialized);
  }
  console.log('Qualified', mode, 'canvases', await evaluate('document.querySelectorAll("article canvas").length'),
    'catalog requests', extensionRequests.map(r => r.url));
} catch (error) {
  if (client) console.error(await client.evaluate('document.body.innerText.slice(-1400)').catch(()=>''));
  throw error;
} finally {
  if (session) {
    const url = origin + '/api/sessions/' + session.id;
    const state = await fetch(url).then(r => r.json());
    if (state.state === 'running') await fetch(url + '/stop', { method: 'POST' });
    await fetch(url, { method: 'DELETE' });
  }
  if (desktop) await client?.call('Page.close').catch(()=>{});
  client?.socket.close();
  browser?.kill();
  if (profile) {
    await pause(500);
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
}
