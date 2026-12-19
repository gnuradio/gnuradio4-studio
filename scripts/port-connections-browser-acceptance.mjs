// Run with a Selector-capable catalog, e.g.
// VITE_CONTROL_PLANE_BASE_URL=http://127.0.0.1:8080 node scripts/port-connections-browser-acceptance.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';
import { connectBrowser } from './browser-devtools.mjs';

const server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
const profile = await mkdtemp(path.join(tmpdir(), 'studio-ports-'));
const browser = spawn(process.env.CHROME_PATH ?? 'google-chrome', [
  '--headless=new', '--no-first-run', '--disable-background-networking', '--remote-debugging-port=0',
  '--window-size=1700,1100', '--user-data-dir=' + profile, 'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] });
let log = '';
browser.stderr.on('data', chunk => { log = (log + chunk).slice(-4000); });
let socket;
try {
  await server.listen();
  const client = await connectBrowser(browser, profile, () => log);
  socket = client.socket;
  const { call, evaluate, waitFor } = client;
  await call('Page.navigate', { url: 'http://127.0.0.1:' + server.httpServer.address().port });
  await waitFor("!!document.querySelector('.react-flow')");

  // Load a saved wire. Only real pointer events may add an edge after this point.
  await evaluate(`(async () => {
    const { useEditorStore } = await import('/src/features/graph-editor/store/editorStore.ts');
    const { serializeEditorSnapshot, deserializeDocumentText } = await import('/src/features/document-file/document-serialization.ts');
    const { editorGraphFromDocument } = await import('/src/features/graph-document/model/toEditor.ts');
    window.state = useEditorStore.getState;
    const graph = {
      metadata: { name: state().documentName, studioVariables: [{ id: 'n', name: 'n', binding: { kind: 'literal', value: 32 } }] },
      nodes: ['a', 'b', 'c'].map((id, i) => ({
        instanceId: id, displayName: 'Selector', blockTypeId: 'gr::blocks::basic::Selector<float32>',
        position: { x: i === 0 ? 50 : 460, y: i === 2 ? 540 : 50 },
        parameters: {
          n_inputs: { bindingKind: 'expression', value: id === 'b' ? 'n' : '1' },
          n_outputs: { bindingKind: 'expression', value: id === 'a' ? 'n' : '1' },
        },
      })),
      edges: [{ id: 'saved', sourceInstanceId: 'a', sourcePort: 'outputs#23', targetInstanceId: 'b', targetPort: 'inputs#23' }],
    };
    const saved = serializeEditorSnapshot(graph).content;
    state().replaceGraph(editorGraphFromDocument(deserializeDocumentText(saved).document));
    state().selectNode('a');
    window.edit = expr => {
      state().selectNode('a');
      state().updateNodeParameterBinding('a', 'n_outputs', { kind: 'expression', expr });
      state().updateNodeParameterBinding('b', 'n_inputs', { kind: 'expression', expr });
    };
  })()`);
  const original = await evaluate('state().edges');
  assert.equal(original[0].sourcePort, 'outputs#23');
  assert.equal(original[0].targetPort, 'inputs#23');

  const handle = (node, port) => `[data-nodeid="${node}"][data-handleid="handle_${port.replace('#', '_23_')}"]`;
  const output = handle('a', 'outputs#23');
  const input = handle('b', 'inputs#23');
  const peerIn = handle('c', 'inputs#0');
  const peerOut = handle('c', 'outputs#0');
  const mouse = (type, position, buttons = 0) => call('Input.dispatchMouseEvent',
    { type, ...position, button: 'left', buttons, clickCount: 1 });
  async function point(selector) {
    return evaluate(`(() => {
      const el = document.querySelector('${selector}');
      const r = el.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
      if (document.elementFromPoint(x,y)?.closest('.react-flow__handle') !== el) throw Error('Missed ${selector}');
      return { x, y };
    })()`);
  }
  async function click(selector) {
    const pos = await point(selector);
    await mouse('mouseMoved', pos);
    await mouse('mousePressed', pos, 1);
    await mouse('mouseReleased', pos);
  }
  async function gesture(kind, start, end, valid) {
    const canStart = valid || start === peerIn || start === peerOut;
    if (kind === 'click') {
      await click(start);
      assert.equal(await evaluate("!!document.querySelector('.clickconnecting')"), canStart, start);
      await click(end);
      // If the first click was ignored, the second started a fresh gesture. Cancel it.
      if (await evaluate("!!document.querySelector('.clickconnecting')")) await click(end);
    } else {
      const from = await point(start), to = await point(end);
      await mouse('mouseMoved', from);
      await mouse('mousePressed', from, 1);
      await mouse('mouseMoved', { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }, 1);
      await mouse('mouseMoved', to, 1);
      assert.equal(await evaluate("!!document.querySelector('.connectingfrom')"), canStart, start);
      await mouse('mouseReleased', to);
    }
    const edges = await evaluate('state().edges');
    assert.equal(edges.length, valid ? 2 : 1, `${kind} ${start} to ${end}`);
    assert.deepEqual(edges[0], original[0]);
    if (valid) await evaluate('state().removeEdge(state().edges[1].id)');
  }

  async function setCount(expr) {
    await evaluate(`edit('${expr}')`);
    const valid = expr === 'n';
    await waitFor(`!!document.querySelector('.react-flow__edge-path') &&
      !!document.querySelector('.react-flow__edge.theme-invalid') === ${!valid} &&
      document.querySelector('.inspector-content')?.innerText.includes('${valid ? 'outputs (+15 of 32)' : 'outputs#23 · invalid'}')`);
    for (const selector of [output, input]) {
      await waitFor(`document.querySelector('${selector}')?.matches('.connectableend') === ${valid}`);
    }
    assert.deepEqual(await evaluate('state().edges'), original);
  }
  await setCount('n');
  for (const expr of ['1', '0', 'missing']) {
    await setCount(expr);
    for (const kind of ['click', 'drag']) {
      for (const [retained, peer] of [[output, peerIn], [input, peerOut]]) {
        await gesture(kind, retained, peer, false);
        await gesture(kind, peer, retained, false);
      }
      if (expr === '1') await gesture(kind, handle('a', 'outputs#0'), peerIn, true);
    }
  }
  await setCount('n');
  for (const [retained, peer] of [[output, peerIn], [input, peerOut]]) {
    await gesture('click', retained, peer, true);
    await gesture('drag', peer, retained, true);
    // A valid start can become invalid before the second click reaches onConnect.
    await click(retained);
    await setCount('1');
    await click(peer);
    assert.deepEqual(await evaluate('state().edges'), original);
    await setCount('n');
  }
  console.log('Saved index 23 survived shrink, zero, unresolved count and recovery. Click and drag checks passed.');
} finally {
  socket?.close();
  browser.kill();
  await server.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 3 });
}
