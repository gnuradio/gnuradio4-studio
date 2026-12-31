import { expect, it } from 'vitest';
import { constrain, place } from '../../graph-document/model/placement';
import { intersects } from '../../graph-document/model/studio-workspace';
import { initialPlacements, duplicateInstrument } from './placements';
import type { InstrumentWorkspace, StudioControlPanelSpec } from '../../graph-document/model/studio-workspace';

const p = { panelId: 'one', x: 16, y: 16, width: 480, height: 320, hidden: true };
const board: InstrumentWorkspace = { id: 'a', name: 'A', overlap: false, snap: true, placements: [p] };

it('snaps and clamps in CSS pixels, allowing single pixel adjustments', () => {
  const tiny = { ...p, x: -25, y: 23, width: 3, height: 2 };
  expect(constrain(tiny,true)).toMatchObject({ x:0, y:16, width:240, height:160 });
  expect(constrain(tiny,false).y).toBe(23);
  expect(constrain({ ...p, x: 42000, width: 10000 },false)).toMatchObject({ x:32768, width:8192 });
});
it('reserves a hidden position and restores its exact geometry', () => {
  const second = place(board, 'two', { x: 16, y: 16 });
  expect(intersects(second.placements[1],p)).toBe(false);
  expect(place(second,'one').placements[1]).toEqual({ ...p, hidden: false });
  expect(board.placements).toEqual([p]);
});
it('supports deliberate overlap and raises a moved instrument only once', () => {
  const second = place({ ...board, overlap:true }, 'two', { x:p.x, y:p.y });
  expect(intersects(p,second.placements[1])).toBe(true);
  expect(place(second,'one').placements.map(row => row.panelId)).toEqual(['two','one']);
});
it('copies control bindings with fresh nested widget and layout keys', () => {
  const panel: StudioControlPanelSpec = { id:'panel', kind:'control', visible:true,
    widgets:[{ id:'original', kind:'parameter', inputKind:'number', binding:{ kind:'parameter', nodeId:'a', parameterName:'gain' } }],
    widgetLayout:{ version:2, root:{kind:'pane',panelId:'original'}, activePanelId:'original' } };
  const copy = duplicateInstrument(panel,[panel]) as StudioControlPanelSpec;
  expect(copy.id).not.toEqual(panel.id);
  const id = copy.widgets[0].id;
  expect(id).not.toEqual('original');
  expect(copy.widgetLayout).toMatchObject({ activePanelId:id, root:{panelId:id} });
  expect(copy.widgets[0].binding).toEqual(panel.widgets[0].binding);
});

it('uses the viewport for new rows and keeps narrow layouts reachable', () => {
  const panels = ['a','b','c','d'].map(id => ({ id, kind: 'control' as const, widgets: [], visible: true }));
  const app = { id: 'app', kind: 'visualization' as const, nodeId: '', bindings: {}, visible: true,
    visualizationId: 'example/view', previewOnCanvas: false };
  const rows = initialPlacements([app, ...panels], 1280);
  expect(rows[0].width).toBe(1248);
  expect(rows[1].y).toBe(rows[3].y);
  expect(rows.every(a => !rows.some(b => intersects(a, b)))).toBe(true);
  expect(initialPlacements(panels, 380).every(p => p.x === 16 && p.width <= 348)).toBe(true);
});
