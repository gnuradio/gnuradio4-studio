// Run with VITE_CONTROL_PLANE_BASE_URL pointing to a control plane with the Basic and Studio plugins.
// Use real reads and writes, delaying responses and injecting session verification failures.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';
import { connectBrowser, pause } from './browser-devtools.mjs';

const base = process.env.VITE_CONTROL_PLANE_BASE_URL;
assert.ok(base, 'Set VITE_CONTROL_PLANE_BASE_URL to a local control-plane server');
const server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
const profile = await mkdtemp(path.join(tmpdir(), 'studio-settings-'));
const browser = spawn(process.env.CHROME_PATH ?? 'google-chrome', [
  '--headless=new', '--no-first-run', '--disable-background-networking', '--remote-debugging-port=0',
  '--window-size=1700,1100', '--user-data-dir=' + profile, 'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] });
let log = '';
browser.stderr.on('data', chunk => { log = (log + chunk).slice(-4000); });

async function api(route, method = 'GET', body) {
  const response = await fetch(base + '/sessions' + route, {
    method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body),
  });
  const text = await response.text();
  assert.ok(response.ok, text);
  return text ? JSON.parse(text) : {};
}

let socket;
let sessionId;
try {
  await server.listen();
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  const client = await connectBrowser(browser, profile, () => log);
  socket = client.socket;
  const { call, evaluate, waitFor } = client;
  await call('Page.enable');
  await call('Runtime.enable');
  await call('Page.addScriptToEvaluateOnNewDocument', { source: `
    const original = window.fetch.bind(window);
    window.writes = [];
    window.patches = [];
    window.fetch = async (input, init) => {
      const path = new URL(typeof input === 'string' ? input : input.url, location.href).pathname;
      if (window.rejectVerification && path.endsWith('/sessions/' + window.rejectVerification)) {
        window.rejectVerification = null;
        return Response.json({ error: 'Session unavailable' }, { status: 409 });
      }
      if (window.holdVerification && path.endsWith('/sessions/' + window.holdVerification)) {
        window.holdVerification = null;
        const response = await original(input, init);
        await new Promise(resolve => { window.finishVerification = resolve; });
        return response;
      }
      if (path.endsWith('/restart') && window.holdRestart) {
        const response = await original(input, init);
        await new Promise(resolve => { window.finishRestart = resolve; });
        return response;
      }
      if (!path.endsWith('/settings') || init?.method !== 'POST') return original(input, init);
      const patch = JSON.parse(init.body);
      patches.push(patch);
      const value = patch.tone_frequency;
      if (value === undefined) return original(input, init);
      const hold = value === 3 && window.holdThree;
      if (hold) {
        window.holdThree = null;
        if (hold !== 'response') await new Promise(resolve => { window.releaseThree = resolve; });
        if (hold === 'failure') return Response.json({ error_message: 'temporary refusal' }, { status: 503 });
      }
      writes.push(value);
      const response = await original(input, init);
      if (hold === 'response') await new Promise(resolve => { window.releaseThree = resolve; });
      if (value === 8) await new Promise(resolve => { window.release = resolve; });
      return response;
    };
    // Discover the mounted plot and its QueryClient in both editor and detached views.
    const findFiber = predicate => {
      const root = document.getElementById('root');
      if (!root) return undefined;
      const tree = root[Object.keys(root).find(k => k.startsWith('__reactContainer'))]?.stateNode.current;
      const find = fiber => !fiber ? undefined : predicate(fiber) ? fiber
        : find(fiber.child) ?? find(fiber.sibling);
      return find(tree);
    };
    window.axis = () => findFiber(fiber => fiber.type?.name === 'PlotPanel')?.memoizedProps.spec.view.yRange;
    window.plotQueryState = (sessionId, executionId) => findFiber(
      fiber => fiber.type?.name === 'QueryClientProvider',
    )?.memoizedProps.client.getQueryState(['runtime-block-settings', sessionId, 'sink', executionId, 'plot']);
    window.rendered = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    window.failNextPlotRead = () => {
      const normalFetch = window.fetch;
      window.plotFailures = 0;
      window.fetch = (input, init) => {
        const pathname = new URL(typeof input === 'string' ? input : input.url, location.href).pathname;
        if (!window.plotFailures && pathname.endsWith('/sink/settings') && init?.method !== 'POST') {
          window.plotFailures++;
          return Promise.resolve(Response.json({ error: 'Temporary outage' }, { status: 503 }));
        }
        return normalFetch(input, init);
      };
      window.restorePlotFetch = () => { window.fetch = normalFetch; };
    };
    window.slider = () => document.querySelector('input[type=range][max="10"]');
    window.sliderStatus = () => slider().closest('label').getAttribute('title');
    window.slide = value => {
      const input = slider();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input, String(value));
      input.dispatchEvent(new Event('input', { bubbles:true }));
    };
  ` });
  await call('Page.navigate', { url: origin });
  await waitFor("!!document.querySelector('.react-flow')");

  const result = await evaluate(`(async () => {
    const { useEditorStore } = await import('/src/features/graph-editor/store/editorStore.ts');
    const { useGraphTabsStore } = await import('/src/features/graph-tabs/store/graphTabsStore.ts');
    const { useRuntimeSessionStore } = await import('/src/features/runtime-session/store/runtimeSessionStore.ts');
    const { getBlockDetails } = await import('/src/lib/api/block-details.ts');
    const { graphDocumentFromEditor } = await import('/src/features/graph-document/model/fromEditor.ts');
    const { publishDisplayApplicationVariableUpdate } =
      await import('/src/features/application/runtime/display-application-launch.ts');
    const tab = useGraphTabsStore.getState().activeTabId;
    const runtime = useRuntimeSessionStore.getState;
    const editor = useEditorStore.getState;
    const { defaultStream } = await import('/src/features/graph-editor/runtime/producer-contracts.ts');
    const { executionKey, sessionKey } = await import('/src/features/runtime-session/model/stream-identity.ts');
    const types = ['gr::blocks::basic::SignalGenerator<float32>', 'gr::studio::StudioSeriesSink<float32>'];
    const blockDetailsByType = new Map(await Promise.all(types.map(async t => [t, await getBlockDetails(t)])));
    window.sourceFrequency = blockDetailsByType.get(types[0]).parameters.find(p => p.name === 'tone_frequency');
    window.sinkWidth = blockDetailsByType.get(types[1]).parameters.find(p => p.name === 'n_inputs');
    const literal = value => ({ bindingKind: 'literal', value: String(value) });
    const studioVariables = ['base', 'offset', 'unrelated'].map(name => ({
      id: name, name, binding: { kind: 'literal', value: 2 },
    }));
    editor().replaceGraph({
      metadata: { name: editor().documentName, studioVariables, studioPanels: [{
        id: 'plot', kind: 'series', title: 'Series', visualizationId: 'builtin.series', nodeId: 'sink', visible: true,
      }, {
        id: 'p', kind: 'control', title: 'Controls', visible: true, widgets: [{
          id: 'base', label: 'Base value', inputKind: 'number', binding: { kind: 'variable', variableName: 'base' },
        }, {
          id: 'manual', label: 'Manual frequency', inputKind: 'number',
          binding: { kind: 'parameter', nodeId: 'src', parameterName: 'tone_frequency' },
        }, {
          id: 'slider', label: 'Frequency', inputKind: 'slider', slider: { min: 0, max: 10, step: 1 },
          binding: { kind: 'parameter', nodeId: 'src', parameterName: 'tone_frequency' },
        }],
      }] },
      nodes: ['src', 'sink'].map((instanceId, i) => ({
        instanceId, displayName: instanceId, blockTypeId: types[i], position: { x: 50 + 300 * i, y: 50 },
        stream: defaultStream(types[i]),
        parameters: i ? { transport: literal('websocket'), autoscale: literal(true), y_min: literal(-5), y_max: literal(5) }
          : { tone_frequency: { bindingKind: 'expression', value: 'base + offset * 0' },
              sample_rate: { bindingKind: 'expression', value: '100 * 10' }, signal_type: literal('sin') },
      })),
      edges: [{ id: 'e', sourceInstanceId: 'src', sourcePort: 'out', targetInstanceId: 'sink', targetPort: 'in#0' }],
    });
    editor().selectNode('sink');
    window.launchScope = () => {
      const session = runtime().contextsByTabId[tab].session;
      return { sessionKey: sessionKey(session), launchExecution: executionKey(session), submitted: {src:types[0],sink:types[1]} };
    };
    window.seriesStream = defaultStream(types[1]);
    window.reclaim = () => [...document.querySelectorAll('button')].find(b => b.textContent === 'Show here')?.click();
    window.sourceTabId = tab;
    window.selectSink = () => editor().selectNode('sink');
    window.selectSource = () => editor().selectNode('src');
    window.away = () => { useGraphTabsStore.getState().createTab(); };
    window.back = () => useGraphTabsStore.getState().setActiveTab(tab);
    window.isAway = () => useGraphTabsStore.getState().activeTabId !== tab && editor().nodes.length === 0;
    window.manual = () => [...document.querySelectorAll('input[type=number]')]
      .find(input => input.closest('label')?.innerText.includes('Manual frequency'));
    window.baseField = () => [...document.querySelectorAll('input[type=number]')]
      .find(input => input.closest('label')?.innerText.includes('Base value'));
    window.frequencyBinding = () => editor().nodes[0].parameters.tone_frequency;
    window.moveSource = () => editor().setNodePosition('src', { x: editor().nodes[0].position.x + 20, y: 50 });
    window.changeVariable = (variableName, value) => publishDisplayApplicationVariableUpdate({
      launchId: 'qa', sourceTabId: tab, execution: executionKey(runtime().contextsByTabId[tab].session), variableName, binding: { kind: 'literal', value },
    });
    window.authored = () => editor().nodes[1].parameters.autoscale;
    window.editGraphAutoscale = value => editor().updateNodeParameterBinding('sink', 'autoscale', { kind: 'literal', value });
    window.applyRuntime = () => [...document.querySelectorAll('.inspector button')]
      .find(button => button.textContent.trim() === 'Apply to graph');
    window.advancedSetting = name => [...document.querySelectorAll('.inspector details label')]
      .find(label => label.querySelector('p')?.textContent === name)?.querySelector('input');
    window.autoscale = () => [...document.querySelectorAll('.inspector label')]
      .find(el => el.querySelector('p')?.textContent === 'Autoscale')?.querySelector('input');
    window.replaceNode = id => {
      const graph = editor().getGraphSnapshot();
      // Reusing an instance name must not transfer a submitted node's live state.
      graph.nodes = graph.nodes.map(node => node.instanceId === id ? structuredClone(node) : node);
      editor().replaceGraph(graph);
      editor().selectNode('sink');
    };
    window.restartRun = () => runtime().restartSessionForTab(tab);
    window.stopRun = () => runtime().stopSessionForTab(tab);
    window.startRun = () => runtime().startSessionById(runtime().contextsByTabId[tab].sessionId);
    const snapshot = editor().getGraphSnapshot();
    return runtime().runTab(tab, graphDocumentFromEditor(snapshot), { editorNodes: snapshot.nodes, blockDetailsByType });
  })()`);
  assert.ok(result.ok, result.error);
  sessionId = result.sessionId;
  const route = '/' + sessionId;
  const settings = async node => (await api(route + '/blocks/' + node + '/settings')).settings;
  const waitForSettings = async (node, expected) => {
    for (let i = 0; i < 100; i++) {
      const actual = await settings(node);
      if (Object.entries(expected).every(([key, value]) => actual[key] === value)) return;
      await pause(100);
    }
    assert.fail(`Runtime settings for ${node} did not reach ${JSON.stringify(expected)}`);
  };
  await evaluate("[...document.querySelectorAll('button')].find(el => el.textContent.trim() === 'Operate').click()");
  const session = async () => {
    const response = await api(route);
    return response.session ?? response;
  };
  const queueEdits = async () => {
    await evaluate('window.release = null; writes.length = 0; slide(8)');
    await waitFor('!!window.release');
    await evaluate('slide(9)');
    assert.equal((await settings('src')).tone_frequency, 8);
  };
  const checkWrites = async (expected, frequency) => {
    await evaluate('release()');
    if (expected.length > 1) await waitFor('writes.length === 2');
    await pause(500);
    assert.deepEqual(await evaluate('writes'), expected);
    assert.equal((await settings('src')).tone_frequency, frequency);
  };
  await waitFor("slider()?.value === '2' && !slider().disabled");
  assert.deepEqual(await evaluate('patches'), []);
  await waitFor("manual()?.value === '2' && !manual().disabled");
  await evaluate('manual().focus(); manual().select()');
  await call('Input.insertText', { text: '14' });
  await pause(2200);
  assert.equal(await evaluate('manual().value'), '14');
  await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await waitFor("manual().value === '2' && document.activeElement !== manual()");
  assert.deepEqual(await evaluate('patches'), []);
  await evaluate('selectSource()');
  await waitFor("advancedSetting('disconnect_on_done')?.checked && !advancedSetting('disconnect_on_done').disabled");
  for (const name of ['stride', 'input_chunk_size', 'output_chunk_size']) {
    assert.equal(await evaluate(`advancedSetting('${name}')?.disabled`), true, name);
  }
  await evaluate("document.querySelectorAll('.inspector details').forEach(el => { el.open = true; }); advancedSetting('disconnect_on_done').click()");
  await waitFor("patches.some(patch => patch.disconnect_on_done === false) && !advancedSetting('disconnect_on_done').checked");
  assert.equal((await settings('src')).disconnect_on_done, false);
  await evaluate("advancedSetting('disconnect_on_done').click()");
  await waitFor("patches.some(patch => patch.disconnect_on_done === true) && advancedSetting('disconnect_on_done').checked");
  assert.equal((await settings('src')).disconnect_on_done, true);
  await evaluate("patches.length = 0; selectSink()");
  await evaluate('manual().focus(); manual().select()');
  await call('Input.insertText', { text: '16' });
  await evaluate('slide(7)');
  await waitFor('writes.length === 1 && sliderStatus() === null');
  assert.equal((await settings('src')).tone_frequency, 7);
  await waitFor("manual().nextElementSibling.textContent === '7'");
  assert.equal(await evaluate('manual().value'), '16');
  await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await waitFor("manual().value === '7' && document.activeElement !== manual()");
  assert.deepEqual(await evaluate('patches'), [{ tone_frequency: 7 }]);
  await evaluate('patches.length = 0');
  for (const edit of ["moveSource()", "changeVariable('unrelated', 4)", "changeVariable('offset', 5)"]) {
    await evaluate(edit);
    await pause(250);
    assert.deepEqual(await evaluate('patches'), [], edit);
    assert.equal((await settings('src')).tone_frequency, 7, edit);
  }
  const updateFrequency = async () => {
    await evaluate("changeVariable('base', 3)");
    await waitFor("slider()?.value === '3'");
    assert.deepEqual(await evaluate('patches'), [{ tone_frequency: 3 }]);
    assert.equal((await settings('src')).tone_frequency, 3);
    assert.deepEqual(await evaluate('frequencyBinding()'), { bindingKind: 'expression', value: 'base + offset * 0' });
  };
  await updateFrequency();
  await evaluate('patches.length = 0; restartRun()');
  await waitFor("slider()?.value === '2' && !slider().disabled");
  assert.deepEqual(await evaluate('patches'), []);
  await updateFrequency();
  console.log('Manual 7 survived movement and unchanged expressions. Only changed frequency posted on both runs.');

  const sourceTabId = await evaluate('sourceTabId');
  assert.equal(await evaluate('sinkWidth.updatePolicy'), 'topology');
  assert.equal(await evaluate('sourceFrequency.mutable'), true);
  const prepareLaunch = () => evaluate(`(() => {
    sessionStorage.removeItem('gr4-studio:display-application:qa');
    const widget = { id: 'slider', label: 'Frequency', inputKind: 'slider', slider: { min: 0, max: 10, step: 1 },
      binding: { kind: 'parameter', nodeId: 'src', parameterName: 'tone_frequency' },
      runtimeSessionId: '${sessionId}', state: 'ready', currentValue: '0',
      nodeBlockTypeId: 'gr::blocks::basic::SignalGenerator<float32>', parameterMeta: sourceFrequency };
    // Even a stale snapshot marked ready must respect the catalog's topology policy.
    const width = { id: 'width', label: 'Input count', inputKind: 'number',
      binding: { kind: 'parameter', nodeId: 'sink', parameterName: 'n_inputs' },
      runtimeSessionId: '${sessionId}', state: 'ready', currentValue: '1', nodeBlockTypeId: 'gr::studio::StudioSeriesSink<float32>', parameterMeta: sinkWidth };
    localStorage.setItem('gr4-studio:display-application:qa', JSON.stringify({
      ...launchScope(), launchId: 'qa', sourceTabId: '${sourceTabId}', sessionId: '${sessionId}', title: 'Settings', mode: 'popout', executionState: 'running',
      panelEntries: [{ panel: { id: 'p', kind: 'control', title: 'Controls', visible: true, widgets: [widget, width] }, controlWidgets: [widget, width] }],
      layout: { version: 2, root: { kind: 'pane', panelId: 'p' } }, createdAt: new Date().toISOString() }));
  })()`);
  const holdExpression = async (mode) => {
    await evaluate('restartRun()');
    await waitFor("slider()?.value === '2' && !slider().disabled");
    await evaluate(`window.releaseThree = null; patches.length = 0; writes.length = 0;
      window.holdThree = '${mode}'; changeVariable('base', 3)`);
    await waitFor('!!window.releaseThree');
  };
  const editInDisplay = async () => {
    await prepareLaunch();
    await evaluate(`window.displayFrame = document.createElement('iframe');
      displayFrame.src = '/app-runtime/qa'; document.body.append(displayFrame); true`);
    await waitFor("displayFrame.contentWindow.slider?.() && !displayFrame.contentWindow.slider().disabled");
    await evaluate('displayFrame.contentWindow.slide(7)');
    await waitFor("displayFrame.contentWindow.writes.includes(7) && displayFrame.contentWindow.sliderStatus() === null");
    await evaluate('displayFrame.remove(); reclaim()');
  };
  for (const manual of [false, 'editor', 'display']) {
    await holdExpression('failure');
    await evaluate('releaseThree()');
    await pause(200);
    if (manual === 'display') {
      await editInDisplay();
      await waitFor("slider()?.value === '7'");
    } else if (manual) {
      await evaluate('slide(7)');
      await waitFor('writes.includes(7) && sliderStatus() === null');
    }
    const expected = manual ? 7 : 2;
    await evaluate('patches.length = 0; moveSource()');
    await pause(200);
    await evaluate("changeVariable('unrelated', 5)");
    await pause(200);
    assert.deepEqual(await evaluate('patches'), []);
    assert.equal((await settings('src')).tone_frequency, expected);
    await evaluate("changeVariable('base', 3)");
    if (manual) {
      await pause(200);
      assert.deepEqual(await evaluate('patches'), []);
      assert.equal((await settings('src')).tone_frequency, 7);
      await evaluate("changeVariable('base', 4)");
    }
    const next = manual ? 4 : 3;
    await waitFor(`slider()?.value === '${next}'`);
    assert.deepEqual(await evaluate('patches'), [{ tone_frequency: next }]);
    assert.equal((await settings('src')).tone_frequency, next);
  }
  console.log('Failed 3 retried only on explicit selection and a newer manual 7 superseded that retry.');

  for (const mode of ['delivery', 'failure', 'response']) {
    await holdExpression(mode);
    await evaluate("changeVariable('base', 4)");
    await pause(250);
    assert.deepEqual(await evaluate('patches'), [{ tone_frequency: 3 }]);
    if (mode === 'response') {
      // The server already received 3. Restart with 4 queued behind its held response.
      assert.equal((await settings('src')).tone_frequency, 3);
      await evaluate('restartRun()');
      await waitFor("slider()?.value === '2' && !slider().disabled");
    }
    await evaluate('releaseThree()');
    if (mode === 'response') {
      await pause(300);
      assert.deepEqual(await evaluate('patches'), [{ tone_frequency: 3 }]);
      assert.equal((await settings('src')).tone_frequency, 2);
    } else {
      await waitFor("slider()?.value === '4'");
      assert.deepEqual(await evaluate('patches'), [{ tone_frequency: 3 }, { tone_frequency: 4 }]);
      assert.deepEqual(await evaluate('writes'), mode === 'failure' ? [4] : [3, 4]);
      assert.equal((await settings('src')).tone_frequency, 4);
    }
  }
  console.log('Queued 4 followed delivery or failure of 3 and was discarded across restart.');

  for (const action of ['release away', 'release on return', 'restart', 'manual override']) {
    await holdExpression('response');
    const run = await session();
    await evaluate("changeVariable('base', 4)");
    await waitFor("baseField()?.value === '4'");
    await evaluate('away()');
    await waitFor('isAway()');
    if (action === 'restart') await evaluate('restartRun()');
    if (action === 'manual override') await editInDisplay();
    if (action !== 'release on return') {
      await evaluate('releaseThree()');
      await pause(250);
    }
    assert.deepEqual(await evaluate('writes'), [3]);
    await evaluate('back()');
    await waitFor("baseField() && slider() && !slider().disabled");
    if (action === 'release on return') {
      assert.deepEqual(await evaluate('writes'), [3]);
      await evaluate('releaseThree()');
    }
    const expected = action === 'restart' ? 2 : action === 'manual override' ? 7 : 4;
    await waitFor(`slider()?.value === '${expected}'`);
    await pause(200);
    assert.equal((await session()).execution_id === run.execution_id, action !== 'restart');
    assert.deepEqual(await evaluate('writes'), expected === 4 ? [3, 4] : [3]);
    assert.equal((await settings('src')).tone_frequency, expected);
    console.log('Tab switch', action, 'final frequency', expected);
  }

  const typeBase = async value => {
    await evaluate('baseField().focus(); baseField().select()');
    const key = async (key, windowsVirtualKeyCode) => {
      for (const type of ['keyDown', 'keyUp']) {
        await call('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode });
      }
    };
    await key('Backspace', 8);
    await call('Input.insertText', { text: String(value) });
    await key('Enter', 13);
    await waitFor(`baseField()?.value === '${value}' && document.activeElement !== baseField()`);
  };
  for (const manual of [false, true]) {
    await evaluate('restartRun()');
    await waitFor("baseField()?.value === '2' && !baseField().disabled && slider()?.value === '2'");
    await evaluate("window.holdThree = 'failure'; window.releaseThree = null; patches.length = 0; writes.length = 0");
    await typeBase(3);
    await waitFor('!!window.releaseThree');
    await evaluate('releaseThree()');
    await pause(200);
    assert.equal((await settings('src')).tone_frequency, 2);
    await evaluate('baseField().focus(); baseField().blur()');
    await pause(200);
    assert.deepEqual(await evaluate('patches'), [{ tone_frequency: 3 }]);
    if (manual) {
      await evaluate('slide(7)');
      await waitFor('writes.includes(7) && sliderStatus() === null');
    }
    await typeBase(3);
    if (!manual) await waitFor("slider()?.value === '3'");
    await pause(200);
    const expected = manual ? 7 : 3;
    assert.deepEqual(await evaluate('patches'), [{ tone_frequency: 3 }, { tone_frequency: expected }]);
    await typeBase(3);
    await pause(200);
    assert.deepEqual(await evaluate('writes'), [expected]);
    assert.equal(await evaluate('patches.length'), 2);
    assert.equal((await settings('src')).tone_frequency, expected);
  }
  console.log('Numeric re-entry retried a failed value once. Passive blur, success and a manual override sent no retry.');

  const before = await session();
  await queueEdits();
  await pause(1100);
  await evaluate('window.holdRestart = true; window.restarting = restartRun(); true');
  await waitFor('!!window.finishRestart && slider()?.disabled');
  await evaluate('finishRestart(); window.restarting');
  await waitFor("slider()?.value === '2' && !slider().disabled");
  const after = await session();
  assert.notEqual(before.updated_at, after.updated_at);
  assert.notEqual(before.execution_id, after.execution_id);
  await checkWrites([8], 2);
  console.log('In-app restart disabled controls while busy. Only 8 was sent and the new run stayed at 2.');

  // Hold a successful GET for the old execution. Its eventual rejection must
  // leave both the next execution's queue and its status alone.
  for (const editAfterRestart of [false, true]) {
    await evaluate(`window.holdRestart = false; window.finishVerification = null;
      window.holdVerification = '${sessionId}'; writes.length = 0; slide(7)`);
    await waitFor("!!window.finishVerification && /Pending|Saving live setting/.test(sliderStatus())");
    await evaluate('restartRun()');
    await waitFor("slider()?.value === '2' && !slider().disabled");
    assert.equal(await evaluate('sliderStatus()'), null);
    const run = await session();
    if (editAfterRestart) {
      await evaluate('slide(6)');
      await waitFor("writes.length === 1 && slider()?.value === '6' && sliderStatus() === null");
      assert.equal((await settings('src')).tone_frequency, 6);
    }
    await evaluate('finishVerification()');
    await pause(350);
    const expected = editAfterRestart ? 6 : 2;
    assert.equal((await session()).execution_id, run.execution_id);
    assert.deepEqual(await evaluate('writes'), editAfterRestart ? [6] : []);
    assert.deepEqual(await evaluate('[slider().disabled, slider().value, sliderStatus()]'), [false, String(expected), null]);
    assert.equal((await settings('src')).tone_frequency, expected);
    console.log('Released obsolete verification GET. Slider and server agree at', expected);
  }

  // Errors on the current target still reach the control and clear on success.
  await evaluate(`window.rejectVerification = '${sessionId}'; writes.length = 0; slide(4)`);
  await waitFor("sliderStatus() === 'Linked session is not running.'");
  assert.deepEqual(await evaluate('writes'), []);
  await evaluate('slide(5)');
  await waitFor("writes.length === 1 && sliderStatus() === null");
  assert.equal((await settings('src')).tone_frequency, 5);
  console.log('Current verification error shown and cleared on retry.');

  await evaluate('selectSink()');
  await waitFor('axis()?.auto && autoscale()?.checked && !autoscale().disabled');
  await evaluate('patches.length = 0; editGraphAutoscale(false)');
  await pause(500);
  assert.deepEqual(await evaluate('authored()'), { bindingKind: 'literal', value: 'false' });
  assert.deepEqual(await evaluate('patches'), []);
  assert.equal((await settings('sink')).autoscale, true);
  assert.equal(await evaluate('axis()?.auto'), true);

  // The running plot must retain confirmed settings when a visibility refresh fails.
  // The document disagrees with the live value, so an accidental fallback is visible.
  const plotExecution = (await session()).execution_id;
  const plotState = execution => `plotQueryState('${sessionId}', '${execution}')`;
  await waitFor(`${plotState(plotExecution)}?.status === 'success' && ${plotState(plotExecution)}?.fetchStatus === 'idle'`);
  await evaluate("failNextPlotRead(); window.dispatchEvent(new Event('visibilitychange'))");
  try {
    await waitFor(`plotFailures === 1 && ${plotState(plotExecution)}?.status === 'error' &&
      ${plotState(plotExecution)}?.fetchStatus === 'idle'`);
    await evaluate('rendered()');
    assert.equal(await evaluate('axis()?.auto'), true, 'Failed plot refresh must retain confirmed autoscale');
    assert.equal((await settings('sink')).autoscale, true);
    assert.deepEqual(await evaluate('authored()'), { bindingKind: 'literal', value: 'false' });
    assert.deepEqual(await evaluate('patches'), []);
  } finally {
    await evaluate('restorePlotFetch()');
  }

  // Detached plots use the same overlay but an independent QueryClient.
  await evaluate(`(() => {
    const plot = { panel: { id: 'plot', kind: 'series', visualizationId: 'builtin.series', nodeId: 'sink', visible: true },
      producerStream: seriesStream, bindingParameters: {transport:'websocket'},
      nodeBlockTypeId: 'gr::studio::StudioSeriesSink<float32>',
      nodeParameters: { autoscale: 'false', y_min: '-5', y_max: '5' },
      submittedPlot: true, bindingSessionId: '${sessionId}' };
    localStorage.setItem('gr4-studio:display-application:plot-review', JSON.stringify({
      ...launchScope(), launchId: 'plot-review', sourceTabId: '${sourceTabId}', sessionId: '${sessionId}',
      title: 'Plot readback', mode: 'popout', executionState: 'running', panelEntries: [plot],
      layout: { version: 2, root: { kind: 'pane', panelId: 'plot' } }, createdAt: new Date().toISOString() }));
    window.plotFrame = document.createElement('iframe');
    plotFrame.src = '/app-runtime/plot-review';
    document.body.append(plotFrame);
  })()`);
  const detached = 'plotFrame.contentWindow';
  const detachedState = `${detached}.${plotState(plotExecution)}`;
  try {
    await waitFor(`${detached}.axis?.()?.auto === true && ${detachedState}?.status === 'success' &&
      ${detachedState}?.fetchStatus === 'idle'`);
    await evaluate(`${detached}.failNextPlotRead(); ${detached}.dispatchEvent(new Event('visibilitychange'))`);
    await waitFor(`${detached}.plotFailures === 1 && ${detachedState}?.status === 'error' &&
      ${detachedState}?.fetchStatus === 'idle'`);
    await evaluate('rendered()');
    assert.equal(await evaluate(`${detached}.axis()?.auto`), true, 'Detached plot must retain confirmed autoscale');
    assert.deepEqual(await evaluate(`${detached}.patches`), []);
    assert.equal((await settings('sink')).autoscale, true);
  } finally {
    await evaluate(`${detached}.restorePlotFetch?.(); plotFrame.remove(); reclaim();
      localStorage.removeItem('gr4-studio:display-application:plot-review')`);
  }
  console.log('Detached plot also retained autoscale through a failed read.');

  // A successful read must supersede the retained value. An independent client
  // changes the runtime so a plot that simply freezes cannot satisfy this check.
  await api(route + '/blocks/sink/settings', 'POST', { autoscale: false, y_min: 0, y_max: 9 });
  await waitForSettings('sink', { autoscale: false, y_min: 0, y_max: 9 });
  await evaluate("window.dispatchEvent(new Event('visibilitychange'))");
  await waitFor(`${plotState(plotExecution)}?.status === 'success' && ${plotState(plotExecution)}?.data?.y_max === '9' &&
    axis()?.auto === false && axis()?.min === 0 && axis()?.max === 9`);
  assert.deepEqual(await evaluate('patches'), []);
  assert.deepEqual(await evaluate('authored()'), { bindingKind: 'literal', value: 'false' });
  console.log('Failed plot refresh retained confirmed autoscale; a successful refresh showed new runtime limits 0 to 9.');

  // Restore the live values independently for the existing Inspector/Apply cases.
  await api(route + '/blocks/sink/settings', 'POST', { autoscale: true, y_min: -5, y_max: 5 });
  await waitForSettings('sink', { autoscale: true, y_min: -5, y_max: 5 });
  await evaluate("editGraphAutoscale(true); window.dispatchEvent(new Event('visibilitychange'))");
  await waitFor('axis()?.auto && autoscale()?.checked && !autoscale().disabled');
  assert.deepEqual(await evaluate('patches'), []);
  await evaluate('autoscale().click()');
  await waitFor('axis()?.auto === false && !autoscale().checked');
  assert.equal((await settings('sink')).autoscale, false);
  assert.deepEqual(await evaluate('axis()'), { auto: false, min: -5, max: 5 });
  assert.deepEqual(await evaluate('authored()'), { bindingKind: 'literal', value: 'true' });
  await evaluate('window.stopRun()');
  await waitFor('axis()?.auto && !autoscale()');
  // On the first read of a new execution there is no retained plot data.
  // Keep the sink Inspector away so the injected failure targets the plot GET.
  await evaluate('selectSource(); failNextPlotRead()');
  try {
    await evaluate('window.startRun()');
    const restartedExecution = (await session()).execution_id;
    assert.notEqual(restartedExecution, plotExecution);
    const restartedPlot = plotState(restartedExecution);
    await waitFor(`plotFailures === 1 && ${restartedPlot}?.status === 'error' &&
      ${restartedPlot}?.fetchStatus === 'idle'`);
    await evaluate('rendered()');
    assert.equal(await evaluate(`${restartedPlot}.data === undefined`), true);
    assert.equal(await evaluate('axis()?.auto'), true);
    assert.equal((await settings('sink')).autoscale, true);
    assert.deepEqual(await evaluate('authored()'), { bindingKind: 'literal', value: 'true' });
  } finally {
    await evaluate('restorePlotFetch()');
  }
  await evaluate("window.dispatchEvent(new Event('visibilitychange')); selectSink()");
  await waitFor('axis()?.auto && autoscale()?.checked');
  console.log('A new execution with an initial failed read did not inherit the prior plot values.');
  await evaluate('autoscale().click()');
  await waitFor('axis()?.auto === false');
  await waitFor('applyRuntime() && !applyRuntime().disabled');
  await evaluate('applyRuntime().click()');
  assert.deepEqual(await evaluate('authored()'), { bindingKind: 'literal', value: 'false' });
  await evaluate('editGraphAutoscale(true)');
  await evaluate("replaceNode('sink')");
  await waitFor('axis()?.auto && !autoscale()');
  assert.deepEqual(await evaluate('authored()'), { bindingKind: 'literal', value: 'true' });
  console.log('Plot follows confirmed edits and resets on restart and node replacement. The graph is unchanged.');

  await prepareLaunch();
  await evaluate("patches.length = 0; replaceNode('src')");
  await waitFor("slider()?.disabled");
  await evaluate("changeVariable('base', 9)");
  await pause(250);
  assert.deepEqual(await evaluate('patches'), []);
  assert.equal((await settings('src')).tone_frequency, 2);
  console.log('A replacement source with a reused ID could not change the submitted source.');

  await call('Page.addScriptToEvaluateOnNewDocument', { source: `
    const request = window.fetch;
    window.failPoll = !sessionStorage.getItem('verified');
    window.fetch = async (input, init) => {
      const path = new URL(typeof input === 'string' ? input : input.url, location.href).pathname;
      if (!path.endsWith('/sessions/${sessionId}')) return request(input, init);
      if (window.failPoll) return new Response('', {status:503});
      const response = await request(input, init);
      const data = await response.clone().json();
      const run = data.session ?? data;
      if (window.omitExecution) {
        delete run.execution_id;
        return Response.json(data);
      }
      window.lastExecution = run.execution_id;
      return response;
    };
  ` });
  await call('Page.navigate', { url: origin + '/app-runtime/qa' });
  await waitFor("document.body.innerText.includes('Session unavailable') && !window.slider?.()");
  await evaluate("sessionStorage.setItem('verified', 'true'); window.failPoll = false");
  await waitFor("window.slider?.()?.value === '2' && !slider().disabled");
  assert.equal(await evaluate(`[...document.querySelectorAll('input[type=number]')]
    .find(input => input.closest('label')?.innerText.includes('Input count'))?.disabled`), true);
  assert.equal((await settings('sink')).n_inputs, 1);
  assert.deepEqual(await evaluate('patches'), []);
  await evaluate('window.omitExecution = true');
  await waitFor("!slider() || slider().disabled");
  await evaluate('window.omitExecution = false');
  await waitFor('slider() && !slider().disabled');

  for (const interruption of ['error', 'none', 'restart']) {
    await queueEdits();
    if (interruption === 'none') {
      await evaluate('slide(6)');
      await checkWrites([8, 6], 6);
    } else if (interruption === 'error') {
      await evaluate('window.failPoll = true');
      await waitFor("document.body.innerText.includes('Session unavailable')");
      await evaluate('window.failPoll = false');
      await waitFor('slider() && !slider().disabled');
      await checkWrites([8], 8);
      // Reset the slider through the same verified control. Re-entering 8
      // when it is already selected does not emit an input change.
      await evaluate('slide(4)');
      await waitFor("writes.includes(4) && sliderStatus() === null");
      assert.equal((await settings('src')).tone_frequency, 4);
    } else {
      const first = await session();
      await api(route + '/restart', 'POST');
      const second = await session();
      assert.notEqual(first.execution_id, second.execution_id);
      await waitFor("document.body.innerText.includes('Read-only display')");
      await checkWrites([8], 2);
      const stale = await fetch(base + '/sessions' + route + '/blocks/src/settings?mode=conditional&execution_id=' +
        encodeURIComponent(first.execution_id), {method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({tone_frequency:9})});
      assert.equal(stale.status,409);
      assert.equal((await settings('src')).tone_frequency, 2);
      await call('Page.reload');
      await waitFor("document.body.innerText.includes('Read-only display') && window.slider?.()?.disabled");
      console.log('Restart rejected the stale execution and reload retained read-only controls.', first.execution_id, second.execution_id);
    }
    console.log('Popout', interruption, 'final frequency', (await settings('src')).tone_frequency);
  }
} finally {
  if (sessionId) {
    await api('/' + sessionId + '/stop', 'POST').catch(console.error);
    await api('/' + sessionId, 'DELETE');
  }
  socket?.close();
  browser.kill();
  await server.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 5 });
}
