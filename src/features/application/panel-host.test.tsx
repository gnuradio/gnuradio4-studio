import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { StudioDataPanelSpec } from '../graph-document/model/studio-workspace';
import { defaultStream } from '../graph-editor/runtime/producer-contracts';
import { visualizationsFor } from '../workspace/model/visualization-registry';
import type { WorkspacePanelViewModel } from '../workspace/workspace-view';
import { executionKey } from '../runtime-session/model/stream-identity';
import { displayWriteExecution, rebindDisplay } from './runtime/rebind-display';
import { PanelHost } from './panel-host';
import { planPanel } from './panel-plan';
import { derivePlotPanelSpec } from './plotting/model/panel-spec';

const spectrum = 'gr::studio::StudioPowerSpectrumSink<float32>';
function entry(panel: Partial<StudioDataPanelSpec> = {}): WorkspacePanelViewModel {
  return {
    panel: {
      id: 'a', nodeId: 'fft', visible: true, previewOnCanvas: false,
      kind: 'series2d', visualizationId: 'builtin.spectrum', ...panel,
    },
    nodeBlockTypeId: spectrum, producerStream: defaultStream(spectrum),
    bindingSessionId: 's1', bindingStatus: 'configured', bindingTransport: 'websocket',
    bindingEndpoint: '/api/sessions/s1/streams/fft/ws',
  };
}

describe('static panel host', () => {
  it('rebuilds detached sources from fresh descriptors and fails closed on ambiguous or changed routes', () => {
    const row = { id: 'fft', blockInstanceName: 'fft', transport: 'websocket', payloadFormat: 'dataset-xy-json-v1',
      path: '/sessions/s1/streams/fft/ws', ready: true };
    const prior = { ...entry(), bindingParameters: { transport: 'websocket', stream_id: 'fft' } };
    const bind = (streams: typeof row[], executionId = 'first') => rebindDisplay([prior], {
      id: 's1', name: 'demo', createdAt: 'date', updatedAt: '', lastError: null, state: 'running', executionId, streams,
    })[0];
    const first = bind([row]);
    expect(first.source?.streamId).toBe('fft');
    expect(bind([row], 'restart').source?.execution).not.toBe(first.source?.execution);
    for (const changed of [[row, { ...row }], [{ ...row, ready: false }], [{ ...row, path: '/sessions/s2/streams/fft/ws' }],
      [{ ...row, blockInstanceName: 'other' }], [{ ...row, id: 'other', path: '/sessions/s1/streams/other/ws' }]]) {
      expect(bind(changed).source).toBeUndefined();
    }
  });

  it('selects exact associations including phosphor and different decoders for the same descriptor format', () => {
    expect(visualizationsFor(spectrum).map(row => row.visualizationId)).toEqual(['builtin.spectrum', 'builtin.phosphor']);
    expect(visualizationsFor(spectrum + 'Extra')).toEqual([]);
    const phosphor = entry({ kind: 'histogram', visualizationId: 'builtin.phosphor' });
    expect(derivePlotPanelSpec(phosphor)?.kind).toBe('histogram');
    expect(derivePlotPanelSpec({ ...entry(), nodeParameters: { persistence: true } })?.kind).toBe('timeseries');
    expect(planPanel(phosphor, new Set())).toMatchObject({ rendererId: 'plot', decoderId: 'spectrum-binary-v1', wire: 'binary' });
    const http = { ...entry(), bindingTransport: 'http_poll' };
    const owners = new Set<string>();
    for (let i = 0; i < 2; i++) {
      expect(planPanel(http, owners)).toMatchObject({ rendererId: 'plot', decoderId: 'dataset-xy-json-v1', wire: 'json' });
    }
  });

  it('admits duplicate snapshots and different views on the same stream', () => {
    const owners = new Set<string>();
    expect(planPanel(entry(), owners)).toHaveProperty('rendererId');
    expect(planPanel(entry({ id: 'b' }), owners)).toHaveProperty('rendererId');
    expect(planPanel(entry({ id: 'c', kind: 'histogram', visualizationId: 'builtin.phosphor' }), owners))
      .toHaveProperty('rendererId');
    expect(planPanel({ ...entry(), bindingSessionId: 's2' }, owners)).toHaveProperty('rendererId');
    expect(planPanel(entry({ id: 'b' }), new Set())).toHaveProperty('rendererId');
  });

  it('renders recoverable placeholders without claiming the socket', () => {
    const owners = new Set<string>();
    const mismatch = entry();
    mismatch.producerStream!.contracts[1].wire = 'json';
    for (const item of [
      mismatch, entry({ visualizationId: undefined }), entry({ visualizationId: 'other.fft' }),
      entry({ invalidPlotStyle: false }), entry({ configVersion: 77, config: { color: 42 } }),
    ]) {
      const html = renderToStaticMarkup(<PanelHost entry={item} plan={planPanel(item, owners)} />);
      expect(html).toContain('role="status"');
    }
    expect(owners.size).toBe(0);
    expect(planPanel(entry(), owners)).toHaveProperty('rendererId');
  });
});

it('keeps whole-display controls read-only after restart or an unverified launch', () => {
  const session = { id: 's', createdAt: 't', serverInstanceId: 'server', executionId: 'a',
    state: 'running' as const, name: 'test', updatedAt: 't', lastError: null };
  const run = executionKey(session);
  const control: WorkspacePanelViewModel = {
    panel: { kind: 'control', id: 'c', visible: true, widgets: [] },
    controlWidgets: [{ id: 'w', label: 'Gain', binding: { kind: 'variable', variableName: 'gain' },
      inputKind: 'number', currentValue: '1', state: 'ready', runtimeSessionId: 's' }],
  };
  expect(displayWriteExecution(session, run)).toBe(run);
  expect(rebindDisplay([control], session, run)[0]).toBe(control);
  expect(displayWriteExecution(session)).toBeUndefined();
  for (const next of [{ ...session, executionId: 'b' }, { ...session, serverInstanceId: 'other' },
    { ...session, executionId: undefined }, { ...session, state: 'stopped' as const }]) {
    expect(displayWriteExecution(next, run)).toBeUndefined();
    expect(rebindDisplay([control], next, run)[0].controlWidgets?.[0].runtimeSessionId).toBeNull();
  }
});
