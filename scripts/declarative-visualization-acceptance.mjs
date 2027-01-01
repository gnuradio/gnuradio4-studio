// Run against already installed Studio. Use a disposable Control Plane and profile.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connectBrowser, connectTarget, pause } from './browser-devtools.mjs';

const typeId = 'gr::qualification::SpectrumSink<float32>';
const mode = process.argv[2] ?? 'websocket';
assert.ok(['http_poll', 'websocket', 'missing', 'restore'].includes(mode), 'Unsupported mode ' + mode);
const fixture = process.env.STUDIO_QUALIFICATION_GRAPH;
const desktop = Boolean(process.env.STUDIO_DEVTOOLS_PORT);
const expected = [[800,-90], [900,-60], [1000,-20], [1100,-60], [1200,-90]];
const sockets = new Map();
const payloads = new Map();
const requests = [];
let client;
let browser;
let profile;
let session;
let origin;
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
    browser = spawn('google-chrome', ['--headless=new', '--no-first-run', '--disable-gpu',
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
    const content = await readFile(fixture ?? 'qualification/declarative-spectrum/source.gr4s', 'utf8');
    await evaluate(`window.showOpenFilePicker = async () => [{
      name:'extension-qualification.gr4s',
      getFile:async()=>new File([${JSON.stringify(content)}], 'extension-qualification.gr4s'),
      createWritable:async()=>({write:async text=>window.savedGraph=text,close:async()=>{}}),
    }]`);
    await evaluate('[...document.querySelectorAll("button")].find(b=>b.textContent.trim()==="Open...").click()');
  }
  await waitFor('document.body?.innerText.includes("extension-qualification.gr4s")');
  await waitFor('document.querySelectorAll(".react-flow__node").length>=1');

  if (mode === 'missing' || mode === 'restore') {
    await waitFor('document.querySelector("button[title^=Run]:not(:disabled)")');
  } else {
    await evaluate(`(() => {
      const input = document.querySelector('[placeholder="Search blocks..."]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'qualification::spectrum');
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
    await openView('org.gnuradio.qualification-spectrum/spectrum');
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
    await openView('org.gnuradio.qualification-spectrum/phosphor');
    await press('Add visualization');
    await press('Create independent copy');
    await press('Plot style');
    await evaluate(`(() => {
      const menu = [...document.querySelectorAll('label')].find(el=>el.textContent.includes('Palette mode')).querySelector('select');
      menu.value='custom';
      menu.dispatchEvent(new Event('change',{bubbles:true}));
    })()`);
    await press('Apply');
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
    session = sessions.find(s => s.name === 'extension-qualification.gr4s');
    if (!session) await pause(200);
  }
  assert.ok(session, await evaluate('document.body.innerText.slice(-1400)'));
  const base = origin + '/api/sessions/' + session.id;
  for (let i = 0; i < 30 && session.state === 'stopped'; i++) {
    await pause(200);
    session = await fetch(base).then(r => r.json());
  }
  assert.equal(session.state, 'running', JSON.stringify(session));
  assert.equal(session.streams.length, 1);
  assert.equal(session.streams[0].ready, true);
  const stream = session.streams[0];
  if (mode === 'http_poll' || mode === 'websocket') assert.equal(stream.transport, mode);
  if (mode === 'missing') {
    await waitFor('document.body?.innerText.includes("Visualization unavailable")');
    assert.equal(await evaluate('document.querySelectorAll("article canvas").length'), 0);
    const placeholders = await evaluate('document.body.innerText.match(/Visualization unavailable/g)?.length');
    assert.equal(placeholders, 3);
  } else {
    await waitFor('document.querySelectorAll("article canvas").length>=3');
  }
  const submission = requests.find(r => r.method === 'POST' && r.url === origin + '/api/sessions');
  assert.ok(submission?.postData, 'Studio did not submit a native graph.');
  const grc = JSON.parse(submission.postData).grc;
  assert.match(grc, /payload_format:.*dataset-xy-json-v1/);
  if (process.env.STUDIO_SUBMISSION) {
    if (mode === 'missing' || mode === 'restore') assert.equal(grc, await readFile(process.env.STUDIO_SUBMISSION, 'utf8'));
    else await writeFile(process.env.STUDIO_SUBMISSION, grc);
  }

  if (stream.transport === 'http_poll') {
    const snapshot = await fetch(origin + '/api' + stream.path).then(r => r.json());
    assert.deepEqual(snapshot.data, expected);
    const before = requests.filter(r => r.url.endsWith(stream.path)).length;
    await pause(1800);
    const polls = requests.filter(r => r.url.endsWith(stream.path)).length - before;
    assert.ok(mode === 'missing' ? polls === 0 : polls >= 2 && polls <= 5, 'Polling requests in 1.8 s: ' + polls);
    console.log('HTTP values', snapshot.data, 'polls in 1.8 s', polls);
  } else if (mode !== 'missing') {
    for (let i = 0; i < 50 && payloads.size === 0; ++i) await pause(100);
    const matching = [...sockets].filter(([, url]) => url.endsWith(stream.path));
    assert.equal(matching.length, 1);
    const frame = Buffer.from(payloads.get(matching[0][0]), 'base64');
    assert.equal(frame.readUInt32LE(0), 0x53505753);
    assert.equal(frame.readUInt32LE(8), expected.length);
    const center = frame.readDoubleLE(12), span = frame.readDoubleLE(20);
    assert.deepEqual(expected.map((_, i) => [center - span / 2 + i * span / 4, frame.readFloatLE(44 + i * 4)]), expected);
    console.log('Binary verified, one socket', matching[0][1]);
  }
  const extensionRequests = requests.filter(r => r.url.includes('/studio-extensions/'));
  assert.ok(extensionRequests.every(r => r.url.endsWith('.json')));
  if (!desktop && mode !== 'missing') {
    assert.ok(extensionRequests.some(r => r.url.endsWith('/org.gnuradio.qualification-spectrum/1.0.0/manifest.json')));
  }

  if (process.env.STUDIO_SAVED_GRAPH && mode !== 'missing' && mode !== 'restore') {
    const serialized = desktop ? await readFile(fixture, 'utf8') : await evaluate('window.savedGraph');
    const graph = JSON.parse(serialized);
    assert.equal(graph.version, 2);
    assert.equal(graph.graph.edges.length, 1);
    assert.equal(graph.graph.nodes.find(n => n.blockType === typeId).stream.contracts.length, 2);
    assert.equal(new Set(graph.metadata.studio.panels.map(p => p.id)).size, 3);
    assert.equal(graph.metadata.studio.layout.version, 2);
    const layout = JSON.stringify(graph.metadata.studio.layout.root);
    assert.match(layout, /"sizes":\[[\d]+\.[\d]+/);
    console.log('Saved layout', layout);
    assert.equal(graph.metadata.studio.panels.filter(p => p.plotStyle?.palette?.kind === 'custom').length, 1);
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
