import type { ExpressionBinding } from '../../variables/model/types';

// StudioPanelSpec describes one panel definition (what exists).
// It is panel identity + source + display intent, independent of arrangement.
export type StudioPanelKind = 'series' | 'series2d' | 'histogram' | 'waterfall' | 'image' | 'audio' | 'scalar' | 'status' | 'visualization' | 'control';

export type StudioPlotPaletteRef = {
  kind: 'builtin' | 'studio';
  id: string;
};

export type StudioPlotCustomPalette = {
  kind: 'custom';
  colors: string[];
};

export type StudioPlotPalette = StudioPlotPaletteRef | StudioPlotCustomPalette;

export type StudioPlotStyleConfig = {
  xLabel?: string;
  yLabel?: string;
  equalAspect?: boolean;
  decayMs?: number;
  intensity?: number;
  colorMap?: 'turbo' | 'viridis' | 'grayscale';
  assignmentMode?: 'byIndex';
  palette?: StudioPlotPalette;
};

export type StudioPlotPaletteSpec = {
  id: string;
  colors: string[];
};

export type StudioControlWidgetBinding =
  | {
      kind: 'parameter';
      nodeId: string;
      parameterName: string;
    }
  | {
      kind: 'variable';
      variableName: string;
    };

export type StudioControlWidgetInputKind = 'text' | 'number' | 'slider' | 'boolean' | 'enum';

export type StudioControlWidgetSliderConfig = {
  min?: number;
  max?: number;
  step?: number;
};

export type StudioControlWidgetSpec = {
  id: string;
  kind: 'parameter';
  binding: StudioControlWidgetBinding;
  label?: string;
  inputKind: StudioControlWidgetInputKind;
  enumOptions?: string[];
  enumLabels?: Record<string, string>;
  slider?: StudioControlWidgetSliderConfig;
  mode?: 'staged' | 'immediate';
};

export type StudioControlPanelSpec = {
  id: string;
  kind: 'control';
  title?: string;
  visible: boolean;
  previewOnCanvas?: false;
  nodeId?: string;
  plotStyle?: StudioPlotStyleConfig;
  widgets: StudioControlWidgetSpec[];
  widgetLayout?: StudioLayoutSpec;
};

export type SavedPanelBinding =
  | { kind: 'parameter'; nodeId: string; name: string }
  | { kind: 'measurement'; nodeId: string }
  | { kind: 'variable'; variableId: string };

export type StudioDataPanelSpec = {
  linkGroup?: string;
  bindings?: Record<string, SavedPanelBinding>;
  id: string;
  nodeId: string;
  kind: Exclude<StudioPanelKind, 'control'>;
  visualizationId: string;
  bindingId?: string;
  config?: unknown;
  configVersion?: unknown;
  invalidPlotStyle?: unknown;
  title?: string;
  visible: boolean;
  previewOnCanvas: boolean;
  plotStyle?: StudioPlotStyleConfig;
};

export type StudioPanelSpec = StudioDataPanelSpec | StudioControlPanelSpec;

export type StudioVariable = {
  argument?: { description?: string; unit?: string; minimum?: number; maximum?: number; choices?: (string | number | boolean)[] };
  id: string;
  name: string;
  binding: ExpressionBinding;
};

export type StudioLayoutNode =
  | {
      kind: 'pane';
      panelId: string;
    }
  | {
      kind: 'split';
      direction: 'row' | 'column';
      children: StudioLayoutNode[];
      sizes?: number[];
    };

// StudioLayoutSpec describes arrangement only (how panels are placed together)
// using a split tree.
export type StudioLayoutSpec = {
  version: 2;
  root: StudioLayoutNode;
  activePanelId?: string;
};

// Back to front. A missing placement is distinct from a hidden instrument.
export type Placement = {
  panelId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  hidden: boolean;
};
export function intersects(a: Placement, b: Placement) {
  return a.panelId !== b.panelId && a.x < b.x + b.width && b.x < a.x + a.width &&
    a.y < b.y + b.height && b.y < a.y + a.height;
}

export function hasOverlap(placements: readonly Placement[]) {
  const ordered = [...placements].sort((a, b) => a.y - b.y);
  return ordered.some((a, i) => {
    for (let j = i + 1; j < ordered.length && ordered[j].y < a.y + a.height; j++) {
      if (intersects(a, ordered[j])) return true;
    }
    return false;
  });
}

export type WorkspaceMode = 'docked' | 'floating';
export type InstrumentWorkspace = {
  autoShowSinks?: boolean;
  mode?: WorkspaceMode; // Existing canvases default to floating.
  dockedLayout?: StudioLayoutSpec;
  id: string;
  name: string;
  snap: boolean;
  overlap: boolean;
  placements: Placement[];
};
export type InstrumentWorkspaces = {
  // Legacy preference retained for round trips. Insertion never places instruments.
  autoShowSinks?: boolean;
  // In v2 the original split layout has become a regular named board.
  version?: 2;
  active?: string;
  boards: InstrumentWorkspace[];
};

export type StudioWorkspaceMetadata = {
  workspaces?: InstrumentWorkspaces;
  panels: StudioPanelSpec[];
  variables?: StudioVariable[];
  layout?: StudioLayoutSpec;
  plotPalettes?: StudioPlotPaletteSpec[];
};

export function allocateWorkspaceId(prefix: string, entries: readonly { id: string }[]): string {
  let id: string;
  do {
    id = prefix + '-' + crypto.getRandomValues(new Uint32Array(4)).join('-');
  } while (entries.some(entry => entry.id === id));
  return id;
}

// ApplicationSpec describes runtime application presentation intent.
// It is separate from panel definitions and layout arrangement.
export type ApplicationMode = 'in_app' | 'new_tab' | 'popout' | 'external';
export type ApplicationRenderer = 'react' | 'webgl' | 'imgui' | 'custom';

export type ApplicationSpec = {
  mode: ApplicationMode;
  renderer: ApplicationRenderer;
  title?: string;
};
