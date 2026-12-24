import type { MountedPanel, PanelContext, PanelState } from '@gnuradio/studio-visualization-sdk';

export function decode(bytes: ArrayBuffer) {
  const view = new DataView(bytes);
  if (bytes.byteLength !== 16 + 64 * 64 * 4 || view.getUint32(0, true) !== 0x534e4544 ||
      view.getUint16(4, true) !== 1 || view.getUint16(6, true) !== 64) throw Error('Invalid density v1 frame.');
  const total = view.getUint32(8, true);
  const sequence = view.getUint32(12, true);
  let counted = 0;
  let peak = 0;
  let populated = 0;
  for (let i = 16; i < bytes.byteLength; i += 4) {
    const count = view.getUint32(i, true);
    counted += count;
    if (count) ++populated;
    peak = Math.max(peak, count);
  }
  if (counted !== total) throw Error('Density cell counts do not match the window.');
  return { view, total, sequence, peak, populated };
}

export function mount(root: HTMLElement, ctx: PanelContext, initial: PanelState): MountedPanel {
  let state = initial;
  let frame: ReturnType<typeof decode> | undefined;
  const isDensity = ctx.visualizationId.endsWith('/density');
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-label', 'Constellation density histogram');
  const stats = document.createElement('output');
  stats.dataset.densityStats = ctx.panelId;
  const controls = document.createElement('div');
  controls.style.cssText = 'display:flex;align-items:center;flex-wrap:wrap;gap:.5rem;padding:.4rem';
  const select = document.createElement('select');
  select.ariaLabel = 'Density color map';
  for (const name of ['cyan', 'amber']) select.add(new Option(name, name));
  const log = document.createElement('input');
  log.type = 'checkbox';
  log.ariaLabel = 'Logarithmic scaling';
  const windowSize = document.createElement('input');
  windowSize.ariaLabel = 'Integration samples';
  windowSize.type = 'number';
  windowSize.min = '4';
  windowSize.max = '1048576';
  windowSize.value = '4096';
  const stage = document.createElement('button');
  stage.textContent = 'Stage integration';
  const read = document.createElement('button');
  read.textContent = 'Read integration';
  const status = document.createElement('output');
  status.setAttribute('role', 'status');
  const context2d = isDensity ? canvas.getContext('2d') : null;
  const legend = document.createElement('span');
  legend.textContent = 'Log';
  if (isDensity) controls.append(select, log, legend);
  controls.append(windowSize, stage, read, status);
  root.append(controls, stats);
  if (isDensity) root.append(canvas);

  function paint() {
    if (!context2d || !state.visible) return;
    const edge = Math.min(state.size.width - 12, state.size.height - controls.offsetHeight - stats.offsetHeight - 12);
    const size = Math.max(1, Math.round(edge * state.size.pixelRatio));
    if (canvas.width !== size || canvas.height !== size) {
      canvas.width = canvas.height = size;
      canvas.style.width = canvas.style.height = Math.max(1, edge) + 'px';
    }
    context2d.fillStyle = state.theme.surface;
    context2d.fillRect(0, 0, size, size);
    if (!frame) return;
    const factor = size / 64;
    for (let i = 0; i < 4096; ++i) {
      const count = frame.view.getUint32(16 + 4 * i, true);
      if (!count) continue;
      const ratio = log.checked ? Math.log1p(count) / Math.log1p(frame.peak) : count / frame.peak;
      context2d.fillStyle = 'hsla(' + (select.value === 'amber' ? 39 : 188) + ',95%,55%,' + ratio + ')';
      context2d.fillRect((i % 64) * factor, (63 - Math.floor(i / 64)) * factor, Math.ceil(factor), Math.ceil(factor));
    }
  }

  select.onchange = log.onchange = () => ctx.saveConfig({ colorMap: select.value, log: log.checked });
  const showResult = (error: unknown) => { if (!ctx.signal.aborted) status.textContent = String(error); };
  stage.onclick = () => {
    void ctx.stageSettings({ integration_samples: windowSize.valueAsNumber }).then(() => {
      if (!ctx.signal.aborted) status.textContent = 'Accepted for staged application';
    }).catch(showResult);
  };
  read.onclick = () => {
    void ctx.readSettings().then(values => {
      if (!ctx.signal.aborted) status.textContent = 'Applied integration ' + values.integration_samples;
    }).catch(showResult);
  };
  const stop = ctx.subscribe(incoming => {
    if (incoming.kind !== 'binary') throw Error('Expected density binary data.');
    frame = decode(incoming.bytes);
    incoming.reportSequence(frame.sequence);
    stats.textContent = 'Samples ' + frame.total + ' · populated ' + frame.populated + ' · peak ' + frame.peak;
    paint();
  });
  const update = (next: PanelState) => {
    state = next;
    if (state.config.values.colorMap !== undefined && !['cyan', 'amber'].includes(String(state.config.values.colorMap))) {
      throw Error('Unknown density color map.');
    }
    if (state.config.values.log !== undefined && typeof state.config.values.log !== 'boolean') throw Error('Expected boolean logarithmic mode.');
    select.value = state.config.values.colorMap === 'amber' ? 'amber' : 'cyan';
    log.checked = state.config.values.log === true;
    root.style.color = state.theme.text;
    stage.disabled = !state.canWriteSettings;
    read.disabled = !state.canReadSettings;
    paint();
  };
  update(initial);
  return {
    update,
    destroy() {
      stop();
      select.onchange = log.onchange = stage.onclick = read.onclick = null;
      canvas.width = canvas.height = 1;
      root.replaceChildren();
    },
  };
}
