// Run against disposable Vite, native Control Plane and extension directories.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connectBrowser, pause } from './browser-devtools.mjs';

const origin = process.env.STUDIO_URL;
const extensionRoot = process.env.GR4_STUDIO_EXTENSION_DIR;
assert.ok(origin && extensionRoot, 'Set STUDIO_URL and GR4_STUDIO_EXTENSION_DIR for a disposable Vite deployment.');
const indexPath = join(extensionRoot, 'index.json');
const index = await readFile(indexPath, 'utf8');
const disabled = JSON.parse(index);
const packageId = 'org.gnuradio.spectrum-peak';
const bindingId = packageId + '/peak';
assert.ok(disabled.enabled.some(pkg => pkg.id === packageId), 'Install and approve the standalone spectrum widget first.');
disabled.enabled = disabled.enabled.filter(pkg => pkg.id !== packageId);
async function replaceIndex(content) {
  const temp = indexPath + '.tmp';
  await writeFile(temp, content, { flag: 'wx' });
  try { await rename(temp, indexPath); }
  finally { await rm(temp, { force: true }); }
}

const fixture = JSON.parse(await readFile('examples/studio-blocks-sidebands.gr4s', 'utf8'));
const otherSinks = new Set(['persistence', 'time']);
fixture.graph.nodes = fixture.graph.nodes.filter(node => !otherSinks.has(node.id));
fixture.graph.edges = fixture.graph.edges.filter(edge => !otherSinks.has(edge.target.nodeId));
fixture.metadata.studio = { panels: fixture.metadata.studio.panels.filter(panel => panel.id === 'spectrum') };
const spectrum = fixture.graph.nodes.find(node => node.id === 'spectrum');
assert.equal(spectrum.blockType, 'gr::studio::StudioPowerSpectrumSink<float32>');
const blockTypeCount = new Set(fixture.graph.nodes.map(node => node.blockType)).size;

const profile = await mkdtemp(join(tmpdir(), 'gr4-peak-'));
const browser = spawn(process.env.CHROME_PATH ?? 'google-chrome', [
  '--headless=new', '--no-first-run', '--disable-gpu', '--remote-debugging-port=0', '--user-data-dir=' + profile,
  'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] });
let chromeLog = '';
browser.stderr.on('data', chunk => { chromeLog = (chromeLog + chunk).slice(-2000); });
const submissions = [];
const sockets = [];
let client;
let sessionUrl;
let packageDisabled = false;
const name = 'spectrum-peak.gr4s';

async function deleteSession() {
  if (!sessionUrl) return;
  const session = await fetch(sessionUrl).then(r => r.json());
  if (session.state === 'running') await fetch(sessionUrl + '/stop', { method: 'POST' });
  await fetch(sessionUrl, { method: 'DELETE' });
  sessionUrl = undefined;
}

try {
  client = await connectBrowser(browser, profile, () => chromeLog, ({ method, params }) => {
    if (method === 'Network.requestWillBeSent' && params.request.method === 'POST' &&
        params.request.url === origin + '/api/sessions') submissions.push(params.request.postData);
    if (method === 'Network.webSocketCreated') sockets.push(params.url);
  });
  const { call, evaluate, waitFor } = client;
  await call('Page.enable');
  await call('Runtime.enable');
  await call('Network.enable', { maxPostDataSize: 1024 * 1024 });
  await call('Network.setCacheDisabled', { cacheDisabled: true });
  await call('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1260, deviceScaleFactor: 1, mobile: false });
  const command = id => evaluate(`window.commands.execute(${JSON.stringify(id)})`);
  const currentSession = 'window.runtime().contextsByTabId[window.runtime().activeTabId]?.session';

  async function open(content) {
    await call('Page.navigate', { url: 'about:blank' });
    await waitFor('location.href === "about:blank" && document.readyState === "complete"');
    // Reset graph recovery without racing another first-use isolation worker reload.
    await call('Storage.clearDataForOrigin', { origin, storageTypes: 'local_storage,indexeddb,cache_storage,file_systems' });
    await call('Page.navigate', { url: origin });
    await waitFor('document.body?.innerText.includes("Block Catalog")');
    await evaluate(`(async () => {
      window.hub = (await import('/src/features/application/runtime/snapshot-hub.ts')).snapshots;
      window.commands = (await import('/src/lib/commands/studio-commands.ts')).studioCommands;
      window.runtime = (await import('/src/features/runtime-session/store/runtimeSessionStore.ts')).useRuntimeSessionStore.getState;
      const name = ${JSON.stringify(name)};
      window.showOpenFilePicker = async () => [{
        name, getFile: async () => new File([${JSON.stringify(content)}], name),
        createWritable: async () => ({ write: async text => { window.savedGraph = text; }, close: async () => {} }),
      }];
    })()`);
    assert.ok(await command('open'));
    await waitFor(`document.body.innerText.includes(${JSON.stringify(name)})`);
  }

  async function run(transport, state) {
    const submissionIndex = submissions.length;
    const socketIndex = sockets.length;
    // The Run button reflects the same metadata map used to build the submission.
    await waitFor(`window.commands.state().run?.enabled &&
      document.querySelector('button[data-resolved-block-details="${blockTypeCount}"]') !== null`);
    assert.ok(await command('run'));
    await waitFor(`${currentSession}?.state === 'running'`);
    const session = await evaluate(currentSession);
    sessionUrl = origin + '/api/sessions/' + session.id;
    assert.equal(session.streams.length, 1);
    const stream = session.streams[0];
    assert.equal(stream.blockInstanceName, 'spectrum');
    assert.equal(stream.transport, transport);
    assert.equal(stream.payloadFormat, 'dataset-xy-json-v1');
    const hasWidget = state === 'widget';
    const consumers = hasWidget ? 2 : 1;
    await waitFor(`window.hub.diagnostics().length === 1 &&
      window.hub.diagnostics()[0].consumers.length === ${consumers} &&
      window.hub.diagnostics()[0].consumers.every(c => c.delivered >= 3 && !c.errors)`);
    await waitFor('document.querySelector("article canvas") !== null');
    if (hasWidget) {
      await waitFor('/^Peak -?[0-9.]+ Hz · Power -?[0-9.]+$/.test(document.querySelector("[data-spectrum-peak]")?.textContent)');
    } else {
      assert.equal(await evaluate('document.querySelector("[data-spectrum-peak]") !== null'), false);
      if (state === 'missing') await waitFor('document.body.innerText.includes("Visualization unavailable")');
    }
    const [upstream] = await evaluate('window.hub.diagnostics()');
    assert.equal(upstream.sockets, transport === 'websocket' ? 1 : 0);
    if (transport === 'websocket') {
      assert.equal(sockets.slice(socketIndex).filter(url => url.endsWith('/api' + stream.path)).length, 1);
    } else {
      assert.equal(upstream.requests + upstream.pollTimers, 1);
    }
    assert.equal(submissions.length, submissionIndex + 1);
    const yaml = JSON.parse(submissions[submissionIndex]).grc;
    assert.match(yaml, /payload_format: dataset-xy-json-v1/);
    await deleteSession();
    return yaml;
  }

  for (const transport of ['http_poll', 'websocket']) {
    spectrum.parameters.transport.value = transport;
    const original = JSON.stringify(fixture);
    await open(original);
    const baseline = await run(transport, 'builtin');

    await open(original);
    assert.ok(await command('workspace'));
    await waitFor('!!document.querySelector(".add-instrument")');
    await evaluate('document.querySelector(".add-instrument").click()');
    const selector = `document.querySelector('[data-library="view:${bindingId}"]')`;
    await waitFor(`${selector}?.disabled === false`);
    await evaluate(`${selector}.click()`);
    await waitFor('!!document.querySelector("dialog[open]")');
    await evaluate(`[...document.querySelectorAll('button')].find(button => button.textContent === 'Add visualization').click()`);
    await waitFor('window.commands.state().save?.enabled');
    assert.ok(await command('save'));
    await waitFor('Boolean(window.savedGraph)');
    const saved = await evaluate('window.savedGraph');
    const graph = JSON.parse(saved);
    assert.equal(graph.version, 2);
    assert.ok(graph.metadata.studio.panels.some(panel => panel.visualizationId === 'builtin.spectrum'));
    assert.ok(graph.metadata.studio.panels.some(panel => panel.bindingId === bindingId &&
      panel.visualizationId === bindingId && panel.nodeId === 'spectrum'));
    assert.equal(await run(transport, 'widget'), baseline);
    await open(saved);
    assert.equal(await run(transport, 'widget'), baseline);

    await replaceIndex(JSON.stringify(disabled));
    packageDisabled = true;
    await open(saved);
    assert.equal(await run(transport, 'missing'), baseline);
    await replaceIndex(index);
    packageDisabled = false;
    await open(saved);
    assert.equal(await run(transport, 'widget'), baseline);
    console.log(`${transport}: shared transport, save/reopen, package removal/restoration, and identical submitted YAML passed.`);
  }
} catch (error) {
  if (client) console.error(await client.evaluate('[location.href,document.readyState,document.body?.innerText.slice(-1800)]').catch(() => ''),client.browserErrors);
  throw error;
} finally {
  if (packageDisabled) await replaceIndex(index);
  await deleteSession();
  client?.socket.close();
  browser.kill();
  await pause(500);
  await rm(profile, { recursive: true, force: true, maxRetries: 3 });
}
