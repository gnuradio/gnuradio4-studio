import { expect, it } from 'vitest';
import { constrain, place } from '../../graph-document/model/placement';
import { intersects } from '../../graph-document/model/studio-workspace';
import { arrangeVisible, arrangeBoard, initialPlacements, duplicateInstrument } from './placements';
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

it('auto-arranges only the current mode and preserves membership and custom floating positions', () => {
  const panels = ['one','two','three'].map(id => ({
    id, kind: 'series' as const, nodeId: id, visible: false, previewOnCanvas: false, visualizationId: 'builtin.series',
  }));
  const original = { ...board, mode: 'docked' as const, placements: [{ ...p, x: 84, y: 33 }] };
  const docked = arrangeBoard(original, panels, 960)!;
  expect(docked.placements[0]).toEqual({ ...original.placements[0], hidden: false });
  expect(docked.dockedLayout?.root).toMatchObject({ direction: 'column', children: [
    { direction: 'row', children: [{ panelId: 'one' }, { panelId: 'two' }] }, { panelId: 'three' },
  ] });
  expect(arrangeBoard(docked, panels, 960)).toEqual(docked);
  const floating = arrangeBoard({ ...docked, mode: 'floating' }, panels.slice(0, 2), 960)!;
  expect(floating.dockedLayout).toEqual(docked.dockedLayout);
  expect(floating.placements.map(p => p.hidden)).toEqual([false, false, true]);
  expect(floating.placements.every(a => !floating.placements.some(b => intersects(a, b)))).toBe(true);
  expect(original.placements).toEqual([{ ...p, x: 84, y: 33 }]);
});

it('uses the viewport for new rows and keeps narrow layouts reachable', () => {
  const panels = ['a','b','c','d'].map(id => ({ id, kind: 'control' as const, widgets: [], visible: true }));
  const app = { id: 'app', kind: 'visualization' as const, nodeId: '', bindings: {}, visible: true,
    visualizationId: 'example/view', previewOnCanvas: false };
  const rows = initialPlacements([app, ...panels], 1280);
  expect(rows[0].width).toBe(1248);
  expect(rows[1]).toMatchObject({ width: 352, height: 160 });
  const mixed = initialPlacements([panels[0], { ...app, nodeId: 'node' }, panels[1]], 1280);
  expect(mixed[1].width).toBeGreaterThan(mixed[0].width);
  expect(mixed[1].height).toBeGreaterThan(mixed[0].height);
  expect(mixed.every(a => !mixed.some(b => intersects(a, b)))).toBe(true);
  expect(rows[1].y).toBe(rows[3].y);
  expect(rows.every(a => !rows.some(b => intersects(a, b)))).toBe(true);
  expect(initialPlacements(panels, 380).every(p => p.x === 16 && p.width <= 348)).toBe(true);
});

it('arranges only visible members and preserves hidden, inactive and unplaced instruments', () => {
  const panels = ['one', 'two', 'other'].map(id => ({
    id, kind: 'series' as const, nodeId: id, visible: false, previewOnCanvas: false, visualizationId: 'builtin.series',
  }));
  const placements = [
    p, { ...p, x: 650, panelId: 'two', hidden: false },
    { ...p, y: 450, panelId: 'inactive', hidden: false },
  ];
  for (const mode of ['floating', 'docked'] as const) {
    const before = { ...board, mode, placements };
    const result = arrangeVisible(before, panels, 960)!;
    expect(result.placements.map(row => row.panelId)).toEqual(['one', 'two', 'inactive']);
    expect(result.placements[0]).toEqual(p);
    expect(result.placements[2]).toEqual(placements[2]);
    expect(result.placements[1].hidden).toBe(false);
    if (mode === 'docked') {
      expect(result.placements).toBe(placements);
      expect(result.dockedLayout).toBeDefined();
    } else {
      expect(result.placements[1].x).toBe(16);
      expect(result.placements.every(row => !result.placements.some(other => intersects(row, other)))).toBe(true);
    }
    expect(placements[1].x).toBe(650);
  }
});

it('keeps copies independently configurable and gives repeated copies distinct names', () => {
  const panel = { id: 'original', title: 'Display', nodeId: 'a', kind: 'visualization' as const,
    visible: true, visualizationId: 'pkg/view', previewOnCanvas: false, config: { level: 10 },
    bindings: { meter: { kind: 'measurement' as const, nodeId: 'b' } } };
  const first = duplicateInstrument(panel, [panel]) as typeof panel;
  const second = duplicateInstrument(first, [panel, first]);
  first.bindings.meter.nodeId = 'c';
  first.config.level = 20;
  expect(panel.config.level).toBe(10);
  expect(panel.bindings.meter.nodeId).toBe('b');
  expect(second.title).toBe('Display copy 2');
  expect(new Set([panel.id, first.id, second.id]).size).toBe(3);
});
