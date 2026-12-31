// Run against `npm run dev`: CHROME_PATH=/usr/bin/google-chrome node scripts/inspector-browser-acceptance.mjs
// Uses Chrome's built-in DevTools protocol; no browser-test dependency required.
import assert from 'node:assert/strict';
import { connectBrowser, pause } from './browser-devtools.mjs';
import { runGraphSessionChecks, runInspectorEditingChecks, checkReopenedDisplay } from './inspector-graph-session-acceptance.mjs';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const origin = process.env.STUDIO_URL ?? 'http://127.0.0.1:5173';
const chrome = process.env.CHROME_PATH ?? '/usr/bin/google-chrome';
const output = process.env.INSPECTOR_EVIDENCE_DIR ?? '.evidence/inspector';
const profile = await mkdtemp(path.join(tmpdir(), 'studio-inspector-chrome-'));
const browser = spawn(chrome, ['--headless=new', '--no-first-run', '--no-default-browser-check',
  '--disable-background-networking', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'],
{ stdio: ['ignore', 'ignore', 'pipe'] });
let chromeLog = '';
browser.stderr.on('data', (data) => { chromeLog = (chromeLog + data.toString()).slice(-6000); });
browser.on('error', (error) => { console.error(error); });
let socket;
const evidence = { browser: '', fixtures: 'Isolated Inspector component with HTTP catalog/settings/session fixtures. Runtime checks do not execute GR4. Full-app visual acceptance remains unverified.', checks: [] };
const check = (name, value = true) => { assert.ok(value, name); evidence.checks.push(name); };

try {
  const client = await connectBrowser(browser, profile, () => chromeLog);
  socket = client.socket;
  const { call, evaluate, waitFor, browserErrors } = client;
  const clickText = async (text) => evaluate(`(() => {
    const button = [...document.querySelectorAll('button,summary')].find(el => el.textContent.trim() === ${JSON.stringify(text)} || el.title === ${JSON.stringify(text)});
    if (!button) throw Error('Missing control: ' + ${JSON.stringify(text)});
    button.click();
  })()`);
  await call('Page.enable');
  await call('Runtime.enable');
  evidence.browser = (await call('Browser.getVersion')).product;
  await call('Emulation.setDeviceMetricsOverride', { width: 800, height: 850, deviceScaleFactor: 1, mobile: false });
  // Test-only HTTP fixtures. Production code remains connected to the real backend.
  await call('Page.addScriptToEvaluateOnNewDocument', { source: `
    const catalog = [
      { id:'gr::blocks::basic::Convert<float32, int16>',name:'Convert',
        inputs:[{name:'in',type:'float32',cardinality_kind:'fixed'}],outputs:[{name:'out',type:'int16',cardinality_kind:'fixed'}],parameters:[] },
      { id:'gr::blocks::math::Multiply<float32>',name:'Multiply',
        inputs:[{name:'in',type:'float32',cardinality_kind:'fixed'}],outputs:[{name:'out',type:'float32',cardinality_kind:'fixed'}],
        parameters:[{name:'gain',type:'float',declared_type:'float32',default:2,minimum:0,minimum_excluded:true,
          summary:'Linear gain',unit:'dB'},{name:'enabled',type:'bool',default:true},
          {name:'gain_mode',type:'bool',default:null},{name:'rx_gains',type:'float64_vector',default:null},
          {name:'ui_constraints',type:'string',default:''},
          {name:'mode',type:'string',default:'fast',enum_choices:['fast','manual','Precise'],one_of:['fast','Precise']},
          {name:'stride',type:'int',default:2,one_of:[0,2,4]},
          {name:'large_default',type:'int',declared_type:'uint64',required:false,default:null,minimum:1},
          {name:'step_size',type:'float',declared_type:'float32',default:Math.fround(0.1),one_of:[Math.fround(0.1),Math.fround(0.2)]},
          {name:'counters',type:'int_vector',declared_type:'uint64_vector',default:null},
          {name:'taps',type:'float32_vector',declared_type:'float32_vector',default:null},
          {name:'x_min',type:'float',default:0},
          {name:'period',type:'int',update_policy:'stopped'},
          {name:'width',type:'int',update_policy:'topology'},
          {name:'status',type:'int',runtime_mutability:'read_only'},
          {name:'future',type:'float',update_policy:'other'},
          {name:'unique_name',type:'string',default:'runtime-block',runtime_mutability:'immutable'}] },
      { id:'example::DynamicRouter<std::complex<float>>',name:'DynamicRouter',
        inputs:[{name:'in',type:'std::complex<float>',cardinality_kind:'dynamic',count_source:'snapshot',current_port_count:3}],
        outputs:[{name:'out',cardinality_kind:'dynamic',count_source:'unknown'}],
        parameters:Array.from({length:12},(_,i)=>({name:'setting_'+i,type:'float32',default:i})) },
      { id:'gr::studio::StudioSeriesSink<float32>',name:'StudioSeriesSink',
        inputs:[{name:'in',type:'float32',cardinality_kind:'fixed'}],parameters:[{name:'transport',type:'string',default:'http_poll'}] },
      { id:'gr::blocks::basic::MessageSink',name:'MessageSink',inputs:[{name:'in',type:'message',cardinality_kind:'fixed'}] }
    ];
    window.acceptanceCatalog = catalog;
    window.settingsPatches = [];
    let settings = {gain:2,counters:['1','2'],taps:[Math.fround(1e20),3],enabled:true,mode:'fast',stride:2,unique_name:'runtime-block',x_min:0,
      period:3,width:2,status:42,future:1,unlisted:7};
    const actualFetch = window.fetch;
    window.fetch = (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input.url, location.href);
      if (url.pathname === '/api/blocks') return Promise.resolve(Response.json(catalog));
      if (url.pathname.startsWith('/api/blocks/')) {
        const block = catalog.find(entry => entry.id === decodeURIComponent(url.pathname.slice('/api/blocks/'.length)));
        return Promise.resolve(block ? Response.json(block) : Response.json({ error: 'Unknown block' }, { status: 404 }));
      }
      if (url.pathname.endsWith('/settings')) {
        if (init?.method === 'POST') {
          const patch = JSON.parse(init.body);
          window.settingsPatches.push(patch);
          if (patch.gain === 8) return new Promise(resolve => {
            window.releaseSlider = () => resolve(Response.json({
              session_id:'fixture-session',block:'gain',execution_id:'exec',applied_via:'staged_settings',accepted:true
            }));
          });
          // An accepted change may still be pending at the first GET.
          if (patch.x_min !== 11) settings = {...settings,...patch};
          return Promise.resolve(Response.json({session_id:'fixture-session',block:'gain',execution_id:'exec',applied_via:'staged_settings',accepted:true}));
        }
        return Promise.resolve(Response.json({settings}));
      }
      if (url.pathname === '/api/schedulers') return Promise.resolve(Response.json([{id:'gr::scheduler::SimpleMulti'},{id:'gr::scheduler::SimpleSingle'}]));
      if (url.pathname.startsWith('/api/sessions/') && url.pathname.split('/').length === 4 && window.sessionResponse) {
        window.sessionRefreshes = (window.sessionRefreshes ?? 0) + 1;
        return Promise.resolve(Response.json(window.sessionResponse));
      }
      if (url.pathname === '/api/sessions') {
        return Promise.resolve(Response.json(init?.method === 'POST' ? window.sessionResponse : []));
      }
      return actualFetch(input, init);
    };
  ` });
  await call('Page.navigate', { url: origin + '/scripts/fixtures/inspector.html' });
  await waitFor(`!!window.inspectorTest && !!document.querySelector('.inspector')`);
  await mkdir(output, {recursive:true});
  const choose = async (id, index, parameters = {}) => {
    await evaluate(`(() => {
      const block = window.acceptanceCatalog[${index}];
      const drafts = Object.fromEntries(Object.entries(${JSON.stringify(parameters)}).map(([name,value]) => [name,{value:String(value),bindingKind:'literal'}]));
      window.inspectorTest.useEditorStore.getState().replaceGraph({metadata:{name:'Inspector acceptance',studioPanels:[],studioVariables:[]},nodes:[{
        instanceId:${JSON.stringify(id)},blockTypeId:block.id,displayName:block.name,position:{x:0,y:0},parameters:drafts
      }],edges:[]});
      window.inspectorTest.useEditorStore.getState().selectNode(${JSON.stringify(id)});
    })()`);
    await waitFor(`document.querySelectorAll('section[aria-label="Parameters"]').length === 1`);
    await pause(100);
  };
  const text = () => evaluate(`document.querySelector('.inspector').innerText`);
  const noOverflow = async (name) => {
    check(name, await evaluate(`(() => {
      const content = document.querySelector('.inspector-content');
      return content.scrollWidth <= content.clientWidth + 1;
    })()`));
  };
  const screenshot = async (name) => {
    await evaluate(`document.querySelector('.inspector-content').scrollTop = 0`);
    const image = await call('Page.captureScreenshot',{format:'png',clip:{x:500,y:0,width:300,height:850,scale:1}});
    await writeFile(path.join(output,name+'.png'),Buffer.from(image.data,'base64'));
  };

  await choose('convert',0);
  check('No configurable parameters: compact empty state', (await text()).includes('No configurable parameters.'));
  check('Reflected type signature shown', (await text()).includes('float32 → int16'));
  check('Unknown Studio registry entry is not a primary warning', !(await text()).includes('unsupported') && !(await text()).includes('known-block registry'));
  check('Advanced starts collapsed', await evaluate(`!document.querySelector('.inspector-disclosure').open`));
  for (const theme of ['light','dark','high-contrast','paper']) {
    await evaluate(`window.inspectorTest.themeManager.select('builtin.${theme}')`);
    await pause(200); // Allow existing tab color transitions to settle after theme switches.
    await noOverflow(theme + ': 300px Inspector without horizontal overflow');
    check(theme + ': theme tokens applied', await evaluate(`(() => {
      const heading = document.querySelector('.inspector-heading');
      return getComputedStyle(heading).color === getComputedStyle(document.querySelector('.inspector h2 + p + p')).color;
    })()`));
    await screenshot('selection-'+theme);
  }
  await evaluate(`window.inspectorTest.themeManager.select('builtin.dark')`);
  const longId = 'generated-instance-' + '1234567890'.repeat(14);
  await choose(longId,2);
  check('Multiple and variadic ports retained', (await text()).includes('in#2') && (await text()).includes('out[*]'));
  check('No manufactured scalar signature on dynamic block', !(await text()).includes(' → '));
  await evaluate(`(() => { const input = document.querySelector('input[aria-label="Filter parameters"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'setting_11');
    input.dispatchEvent(new Event('input',{bubbles:true})); })()`);
  await waitFor(`document.querySelectorAll('section[aria-label="Parameters"] dt').length === 1`);
  check('Parameter filtering works');
  await clickText('Advanced details');
  check('Expanded metadata retains complete generated ID', await evaluate(`document.querySelector('input[aria-label="Instance ID"]').value`) === longId);
  await noOverflow('Long IDs, nested type names and expanded metadata wrap at 300px');
  await call('Browser.grantPermissions',{origin,permissions:['clipboardReadWrite','clipboardSanitizedWrite']});
  await call('Emulation.setFocusEmulationEnabled',{enabled:true});
  await call('Page.bringToFront');
  await evaluate(`document.querySelector('button[aria-label="Copy instance id"]').click()`);
  await waitFor(`document.querySelector('[role="status"]').innerText === 'Copied'`);
  check('Copy identifier preserves full value', await evaluate(`navigator.clipboard.readText()`) === longId);
  await screenshot('dynamic-advanced');

  for (let index=0;index<6;index++) {
    await choose('gain',1,{gain:2});
    await clickText('Graph');
    await pause(40);
    check('Graph replaces parameter content, pass '+index, await evaluate(`!document.querySelector('section[aria-label="Parameters"]')`));
    await noOverflow('Graph tab fits, pass '+index);
    await clickText('Session');
    await pause(40);
    check('Session replaces graph content, pass '+index, !(await text()).includes('Local Graph'));
    await clickText('Selection');
    await choose('empty',4);
    check('Selection replaces old parameters, pass '+index, (await text()).includes('No configurable parameters.') && !(await text()).includes('gain'));
  }
  await choose('sink',3,{transport:'zmq_sub'});
  check('Actionable binding warning stays visible', (await text()).includes('Studio display binding:'));
  await choose('gain',1,{gain:2,large_default:''});
  await clickText('Edit parameters');
  await waitFor(`[...document.querySelectorAll('button')].some(b=>b.textContent==='Apply' && !b.disabled)`);
  await clickText('Apply');
  check('Applying properties drops a saved optional placeholder from the store', await evaluate(
    "!('large_default' in inspectorTest.useEditorStore.getState().nodes[0].parameters)"));
  await clickText('OK');
  await choose('gain',1,{gain:2,step_size:'0.2'});
  await screenshot('after-dark');
  await clickText('Edit parameters');
  await waitFor(`!!document.querySelector('button') && [...document.querySelectorAll('label')].some(el => el.textContent.trim() === 'gain')`);
  check('Unavailable boolean starts unset', await evaluate(`document.querySelector('select[aria-label="gain_mode"]').selectedOptions[0].text === 'Unset'`));
  check('Declared UI constraints are editable', await evaluate(`document.body.innerText.includes('ui_constraints')`));
  await evaluate(`window.propertyRow = name => [...document.querySelectorAll('label')]
    .find(el => el.textContent.trim() === name)?.parentElement`);
  check('An omitted optional setting permits edits and the correct float32 option is selected', await evaluate(`(() => {
    const step = propertyRow('step_size').querySelectorAll('select')[1];
    return !propertyRow('large_default').querySelector('input').value &&
      [...document.querySelectorAll('button')].filter(b=>['OK','Apply'].includes(b.textContent)).every(b=>!b.disabled) &&
      step.options.length === 2 && step.value === String(Math.fround(0.2));
  })()`));
  check('Properties show units, documentation and a strict bound', await evaluate(
    "propertyRow('gain').parentElement.innerText.includes('dB · Linear gain · > 0')"));
  check('Graph choices preserve the permitted subset and exact spelling', await evaluate(
    "[...propertyRow('mode').querySelectorAll('select')[1].options].map(o=>o.value).join(',') === 'fast,Precise'"));
  check('General includes gain and excludes the advanced stride',
    await evaluate("!!propertyRow('gain') && !propertyRow('stride')"));
  await clickText('Advanced');
  await waitFor("!!propertyRow('stride')");
  check('Advanced values retain control authoring', await evaluate("!propertyRow('stride').querySelector('button').disabled"));
  await evaluate(`(() => { const kind = propertyRow('stride').querySelector('select');
    kind.value = 'expression'; kind.dispatchEvent(new Event('change',{bubbles:true})); })()`);
  await waitFor("!!propertyRow('stride').querySelector('input')");
  await evaluate(`(() => { const input = propertyRow('stride').querySelector('input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'1 + 1');
    input.dispatchEvent(new Event('input',{bubbles:true})); })()`);
  await clickText('General');
  await waitFor("!!propertyRow('gain')");
  await evaluate(`(() => { const input = [...document.querySelectorAll('label')].find(el => el.textContent.trim() === 'gain').parentElement.querySelector('input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'3.5');
    input.dispatchEvent(new Event('input',{bubbles:true})); })()`);
  await clickText('OK');
  await waitFor(`window.inspectorTest.useEditorStore.getState().nodes[0].parameters.gain.value === '3.5'`);
  check('Existing properties editor applies document values');
  check('OK leaves unavailable defaults absent', await evaluate(`(() => {
    const {parameters} = window.inspectorTest.useEditorStore.getState().nodes[0];
    return !('gain_mode' in parameters) && !('rx_gains' in parameters);
  })()`));
  check('Saving an unrelated edit preserves omissions and float spelling on reload', await evaluate(`(async () => {
    const {serializeEditorSnapshot, deserializeDocumentText} = await import('/src/features/document-file/document-serialization.ts');
    const {editorGraphFromDocument} = await import('/src/features/graph-document/model/toEditor.ts');
    const saved = serializeEditorSnapshot(inspectorTest.useEditorStore.getState().getGraphSnapshot());
    const {parameters} = editorGraphFromDocument(deserializeDocumentText(saved.content).document).nodes[0];
    return !('large_default' in parameters) && parameters.step_size.value === '0.2';
  })()`));
  check('Sparse choices allow graph expressions', await evaluate(`(() => {
    const stride = inspectorTest.useEditorStore.getState().nodes[0].parameters.stride;
    return stride.bindingKind === 'expression' && stride.value === '1 + 1';
  })()`));
  await evaluate(`(async () => {
    const {useRuntimeSessionStore,useEditorStore,tabId} = window.inspectorTest;
    const {graphDocumentFromEditor} = await import('/src/features/graph-document/model/fromEditor.ts');
    const {getBlockDetails} = await import('/src/lib/api/block-details.ts');
    window.sessionResponse = {id:'fixture-session',execution_id:'exec',name:'Fixture runtime',state:'running',last_error:null,
      created_at:'2026-11-15T15:00:00Z',updated_at:'2026-11-15T15:00:00Z'};
    useEditorStore.getState().updateNodeParameterBinding('gain','x_min',{kind:'expression',expr:'1 - 1'});
    useEditorStore.getState().updateNodeParameterBinding('gain','width',{kind:'expression',expr:'1 + 1'});
    const snapshot = useEditorStore.getState().getGraphSnapshot();
    const type = snapshot.nodes[0].blockTypeId;
    useRuntimeSessionStore.getState().setActiveTab(tabId);
    const result = await useRuntimeSessionStore.getState().runTab(tabId, graphDocumentFromEditor(snapshot),
      {editorNodes:snapshot.nodes, blockDetailsByType:new Map([[type, await getBlockDetails(type)]])});
    if (!result.ok) throw Error(result.error);
  })()`);
  await evaluate(`window.runtimeInput = name => [...document.querySelectorAll('.inspector label')]
    .find(label => label.querySelector('p')?.textContent === name)?.querySelector('input,select')`);
  await waitFor(`runtimeInput('gain')?.value === '2'`);
  check('Runtime gain stays outside the advanced disclosure', await evaluate("!runtimeInput('gain').closest('details')"));
  check('Runtime enum omits the excluded value', await evaluate(
    "[...runtimeInput('mode').options].map(o=>o.value).join(',') === 'fast,Precise'"));
  check('Runtime shows the same bounds and units', await evaluate(
    "runtimeInput('gain').closest('label').innerText.includes('dB · Linear gain · > 0')"));
  await evaluate(`(() => { const input = runtimeInput('gain');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'0');
    input.dispatchEvent(new Event('input',{bubbles:true})); })()`);
  await evaluate("runtimeInput('gain').dispatchEvent(new FocusEvent('focusout',{bubbles:true}))");
  await waitFor("document.querySelector('.inspector').innerText.includes('must be greater than 0')");
  check('Excluded endpoint sends no patch', await evaluate('!settingsPatches.length'));
  const editList = async (field, value) => {
    await evaluate(`(() => { const input = ${field};
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(value)});
      input.dispatchEvent(new Event('input',{bubbles:true})); })()`);
    await evaluate(`${field}.dispatchEvent(new FocusEvent('focusout',{bubbles:true}))`);
  };
  await editList("runtimeInput('counters')", '[9007199254740993]');
  await waitFor("document.querySelector('.inspector').innerText.includes('Quote large integers')");
  check('Inspector rejects unsafe list entries before posting', await evaluate('!settingsPatches.length'));
  await editList("runtimeInput('counters')", '["9007199254740993"]');
  await waitFor("settingsPatches[0]?.counters[0] === '9007199254740993' && !runtimeInput('counters').disabled");
  const editFloatList = async (field, label) => {
    await waitFor(`${field}?.value === JSON.stringify([Math.fround(1e20),3]) && !${field}.disabled`);
    const readback = await evaluate(`${field}.value`);
    await editList(field, readback.replace(',3]', ',4]'));
    await waitFor('settingsPatches.some(p=>p.taps?.[1]===4)');
    check(label + ' preserves the large float while editing its neighbor', await evaluate(
      'settingsPatches.find(p=>p.taps).taps[0] === Math.fround(1e20)'));
  };
  await editFloatList("runtimeInput('taps')", 'Inspector');
  await waitFor("!runtimeInput('stride').disabled");
  await evaluate("runtimeInput('stride').closest('details').open = true");
  check('Advanced runtime choices include numeric zero', await evaluate(
    "[...runtimeInput('stride').options].map(o=>o.value).join(',') === '0,2,4'"));
  await evaluate(`(() => { const select = runtimeInput('stride');
    select.value = '0'; select.dispatchEvent(new Event('change',{bubbles:true})); })()`);
  await waitFor("settingsPatches.some(p=>p.stride===0) && !runtimeInput('stride').disabled");
  check('Runtime choice posts a number and preserves the authored expression', await evaluate(
    "inspectorTest.useEditorStore.getState().nodes[0].parameters.stride.value === '1 + 1'"));
  for (const name of ['period', 'width', 'status', 'future', 'unlisted']) {
    check(name + ' remains visible and disabled', await evaluate(`runtimeInput('${name}')?.disabled`));
  }
  for (const [next, expected] of [[11, 0], [12, 12]]) {
    await evaluate(`(() => { const input = runtimeInput('x_min');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'${next}');
      input.dispatchEvent(new Event('input',{bubbles:true})); })()`);
    await evaluate(`runtimeInput('x_min').dispatchEvent(new FocusEvent('focusout',{bubbles:true}))`);
    await waitFor(`window.settingsPatches.some(p => p.x_min === ${next}) &&
      !runtimeInput('x_min').disabled && runtimeInput('x_min').value === '${expected}'`);
    check('Readback after live edit ' + next + ' preserves expression', await evaluate(`(() => {
      const draft = window.inspectorTest.useEditorStore.getState().nodes[0].parameters.x_min;
      return draft.bindingKind === 'expression' && draft.value === '1 - 1';
    })()`));
  }
  await screenshot('runtime-dark');
  await noOverflow('Runtime controls fit at 300px');
  await evaluate(`(() => { const input = runtimeInput('gain');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'4.5');
    input.dispatchEvent(new Event('input',{bubbles:true})); })()`);
  await evaluate(`runtimeInput('gain').dispatchEvent(new FocusEvent('focusout',{bubbles:true}))`);
  await waitFor(`window.settingsPatches.some(patch => patch.gain === 4.5)`);
  check('Runtime edit uses existing settings patch API');
  check('Runtime-only edit preserves document value', await evaluate(`window.inspectorTest.useEditorStore.getState().nodes[0].parameters.gain.value === '3.5'`));
  await clickText('Apply to graph');
  await waitFor(`window.inspectorTest.useEditorStore.getState().nodes[0].parameters.gain.value === '4.5'`);
  check('Explicit Apply to graph updates document');
  check('Apply keeps restricted expressions and copies only eligible values', await evaluate(`(() => {
    const params = window.inspectorTest.useEditorStore.getState().nodes[0].parameters;
    return params.width?.bindingKind === 'expression' && params.width.value === '1 + 1' &&
      params.x_min?.bindingKind === 'literal' && params.x_min.value === '12';
  })()`));
  await evaluate(`document.querySelector('details.inspector-section').open = false; document.querySelector('details.inspector-section > summary').focus()`);
  await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r',unmodifiedText:'\r'});
  await call('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
  await waitFor(`document.querySelector('details.inspector-section').open`);
  check('Advanced disclosure supports keyboard activation');
  await evaluate(`document.querySelector('#root').style.width = '240px'`);
  await noOverflow('Expanded runtime and advanced metadata fit at 240px');
  await runGraphSessionChecks({evaluate,waitFor,clickText,call,check,screenshot,noOverflow,pause});
  await runInspectorEditingChecks({evaluate,waitFor,clickText,call,check,screenshot,noOverflow,pause,origin});
  await checkReopenedDisplay({evaluate, waitFor, call, check, origin});
  await call('Page.navigate', { url: origin + '/scripts/fixtures/inspector.html' });
  await waitFor('!!window.inspectorTest');
  // Keep a POST in flight while a second slider edit queues and the setting becomes restricted.
  await choose('gain', 1, { gain: 2 });
  await evaluate(`(async () => {
    const {useRuntimeSessionStore,useEditorStore,tabId} = window.inspectorTest;
    const {graphDocumentFromEditor} = await import('/src/features/graph-document/model/fromEditor.ts');
    const {getBlockDetails} = await import('/src/lib/api/block-details.ts');
    window.sessionResponse = {id:'fixture-session',execution_id:'exec',name:'Fixture runtime',state:'running',last_error:null,
      created_at:'2026-11-15T15:00:00Z',updated_at:'2026-11-15T15:00:00Z'};
    const snapshot = useEditorStore.getState().getGraphSnapshot();
    const type = snapshot.nodes[0].blockTypeId;
    useRuntimeSessionStore.getState().setActiveTab(tabId);
    const result = await useRuntimeSessionStore.getState().runTab(tabId, graphDocumentFromEditor(snapshot),
      {editorNodes:snapshot.nodes, blockDetailsByType:new Map([[type, await getBlockDetails(type)]])});
    if (!result.ok) throw Error(result.error);
  })()`);
  await evaluate(`(() => {
    window.showSlider = updatePolicy => inspectorTest.showControl({
      id:'slider', label:'Gain', inputKind:'slider', slider:{min:0,max:10,step:1},
      binding:{kind:'parameter',nodeId:'gain',parameterName:'gain'},
      nodeBlockTypeId:acceptanceCatalog[1].id,runtimeSessionId:'fixture-session',state:'ready',currentValue:'0',
      parameterMeta:{name:'gain',label:'Gain',valueKind:'scalar',valueType:'float',mutable:true,readOnly:false,updatePolicy,
        minimum:0,minimumExcluded:true,unit:'dB'}
    });
    window.slide = value => {
      const input = document.querySelector('#test-control input[type=range]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,String(value));
      input.dispatchEvent(new Event('input',{bubbles:true}));
    };
    showSlider();
  })()`);
  await waitFor(`document.querySelector('#test-control input[type=range]')?.disabled === false`);
  await evaluate('slide(0)');
  await waitFor(`document.querySelector('#test-control label')?.title.includes('greater than 0')`);
  check('Control rejects a strict endpoint before dispatch', await evaluate('!settingsPatches.length'));
  await evaluate('slide(8)');
  await waitFor('!!window.releaseSlider');
  await evaluate('slide(9)');
  await evaluate("showSlider('topology')");
  await waitFor(`document.querySelector('#test-control input[type=range]').disabled`);
  await evaluate('releaseSlider()');
  await pause(200);
  check('Revoked slider permission discards queued writes', await evaluate(
    'window.settingsPatches.some(p=>p.gain===8) && !window.settingsPatches.some(p=>p.gain===9)'));
  await evaluate(`inspectorTest.showControl({
    id:'list',label:'Counters',inputKind:'text',binding:{kind:'parameter',nodeId:'gain',parameterName:'counters'},
    nodeBlockTypeId:acceptanceCatalog[1].id,runtimeSessionId:'fixture-session',state:'ready',currentValue:'',
    parameterMeta:{name:'counters',label:'Counters',valueKind:'scalar',valueType:'int_vector',
      declaredType:'uint64_vector',mutable:true,readOnly:false}
  })`);
  const list = "document.querySelector('#test-control input[type=text]')";
  await waitFor(`${list}?.value === JSON.stringify(['1','2']) && !${list}.disabled`);
  await editList(list, '[9007199254740993]');
  await waitFor("document.querySelector('#test-control label')?.title.includes('Quote large integers')");
  check('Direct control rejects unsafe list entries before posting', await evaluate('!settingsPatches.some(p=>p.counters)'));
  await editList(list, '["9007199254740993"]');
  await waitFor("settingsPatches.some(p=>p.counters?.[0]==='9007199254740993')");
  await evaluate(`inspectorTest.showControl({
    id:'taps',label:'Taps',inputKind:'text',binding:{kind:'parameter',nodeId:'gain',parameterName:'taps'},
    nodeBlockTypeId:acceptanceCatalog[1].id,runtimeSessionId:'fixture-session',state:'ready',currentValue:'',
    parameterMeta:{name:'taps',label:'Taps',valueKind:'scalar',valueType:'float32_vector',
      declaredType:'float32_vector',mutable:true,readOnly:false}
  })`);
  await editFloatList(list, 'Direct control');
  if (browserErrors.length > 0) console.error(browserErrors);
  check('No React duplicate keys or browser errors', browserErrors.length === 0);
  evidence.browserErrors = browserErrors;
  await writeFile(path.join(output,'acceptance.json'),JSON.stringify(evidence,null,2)+'\n');
  console.log('PASS: '+evidence.checks.length+' Inspector browser checks; screenshots: '+output);
} finally {
  socket?.close();
  browser.kill('SIGTERM');
  await pause(300);
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
