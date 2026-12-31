import { describe, expect, it } from 'vitest';
import type { SessionRecord } from '../../../lib/api/sessionsApi';
import type { WorkspacePanelViewModel } from '../../workspace/workspace-view';
import { derivePlotPanelSpec } from './model/panel-spec';
import { plotDisplayValues, plotTarget } from './use-runtime-plot-settings';

const session: SessionRecord = {
  id: 'run', executionId: 'exec', state: 'running', name: 'Example', createdAt: '', updatedAt: '', lastError: null,
};
const entry: WorkspacePanelViewModel = {
  panel: { id: 'plot', nodeId: 'sink', kind: 'series', visualizationId: 'builtin.series', visible: true, previewOnCanvas: false },
  submittedPlot: true, bindingSessionId: session.id, nodeBlockTypeId: 'gr::studio::StudioSeriesSink<float32>',
  nodeParameters: { autoscale: 'true', y_min: '-5', y_max: '5' },
};

describe('confirmed plot settings', () => {
  it('limits runtime reads to the submitted target of a running session', () => {
    expect(plotTarget(entry, session)).toBe('sink');
    expect(plotTarget(entry, { ...session, executionId: undefined })).toBeUndefined();
    expect(plotTarget(entry, null)).toBeUndefined();
    expect(plotTarget(entry, { ...session, id: 'replacement' })).toBeUndefined();
    expect(plotTarget(entry, { ...session, state: 'stopped' })).toBeUndefined();
    expect(plotTarget(entry, { ...session, state: 'error' })).toBeUndefined();
    expect(plotTarget({ ...entry, submittedPlot: false }, session)).toBeUndefined();
  });

  it('preserves zero and false without overlaying transport, topology or unrelated values', () => {
    const display = plotDisplayValues({
      autoscale: false, x_min: 0, persistence: false, phosphor_decay_ms: 42,
      y_min: null, y_max: [7], n_inputs: 45, endpoint: 'other', transport: 'other', sample_rate: 10,
    });
    expect(display).toEqual({ autoscale: 'false', x_min: '0', persistence: 'false', phosphor_decay_ms: '42' });
    const live = { ...entry, nodeParameters: { ...entry.nodeParameters, ...display } };
    expect(derivePlotPanelSpec(live)?.view.yRange).toEqual({ auto: false, min: -5, max: 5 });
    expect(derivePlotPanelSpec(entry)?.view.yRange?.auto).toBe(true);
  });
});
