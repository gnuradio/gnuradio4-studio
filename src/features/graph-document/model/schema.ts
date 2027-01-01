import { hasOverlap } from './studio-workspace';
import { z } from 'zod';
import {
  GRAPH_DOCUMENT_FORMAT,
  GRAPH_DOCUMENT_VERSION,
  type GraphDocument,
  type MetadataValue,
} from './types';
import { collectLayoutPaneIds, EMPTY_LAYOUT_PANEL_ID } from './studio-layout';
import type {
  StudioControlWidgetSpec,
  StudioLayoutNode,
  StudioLayoutSpec,
} from './studio-workspace';
import type { ExpressionBinding } from '../../variables/model/types';

const studioPlotPaletteSchema = z.union([
  z.object({
    kind: z.literal('builtin'),
    id: z.string().min(1),
  }),
  z.object({
    kind: z.literal('studio'),
    id: z.string().min(1),
  }),
  z.object({
    kind: z.literal('custom'),
    colors: z.array(z.string().min(1)).min(1),
  }),
]);

const studioPlotStyleConfigSchema = z.object({
  xLabel: z.string().optional(),
  yLabel: z.string().optional(),
  equalAspect: z.boolean().optional(),
  decayMs: z.number().finite().positive().optional(),
  intensity: z.number().finite().positive().optional(),
  colorMap: z.enum(['turbo', 'viridis', 'grayscale']).optional(),
  assignmentMode: z.literal('byIndex').optional(),
  palette: studioPlotPaletteSchema.optional(),
}).strict();

const jsonPrimitiveSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);

const studioControlWidgetBindingSchema = z.union([
  z.object({
    kind: z.literal('parameter'),
    nodeId: z.string().min(1),
    parameterName: z.string().min(1),
  }),
  z.object({
    kind: z.literal('variable'),
    variableName: z.string().min(1),
  }),
]);

const expressionBindingSchema: z.ZodType<ExpressionBinding> = z.union([
  z.object({
    kind: z.literal('literal'),
    value: jsonPrimitiveSchema,
  }),
  z.object({
    kind: z.literal('expression'),
    expr: z.string(),
  }),
]) as z.ZodType<ExpressionBinding>;

const studioControlWidgetSpecSchema: z.ZodType<StudioControlWidgetSpec> = z.object({
  id: z.string().min(1),
  kind: z.literal('parameter'),
  binding: studioControlWidgetBindingSchema,
  label: z.string().optional(),
  inputKind: z.enum(['text', 'number', 'slider', 'boolean', 'enum']),
  enumOptions: z.array(z.string().min(1)).optional(),
  enumLabels: z.record(z.string(), z.string()).optional(),
  slider: z
    .object({
      min: z.number().finite().optional(),
      max: z.number().finite().optional(),
      step: z.number().finite().positive().optional(),
    })
    .optional(),
  mode: z.enum(['staged', 'immediate']).optional(),
});

const dataPanelKind = z.enum(['series', 'series2d', 'histogram', 'waterfall', 'image', 'audio', 'scalar', 'status', 'visualization']);

const studioDataPanelSpecSchema = z.object({
  id: z.string().min(1),
  nodeId: z.string(),
  bindings: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,95}$/), z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('parameter'), nodeId: z.string().min(1), name: z.string().min(1) }).strict(),
    z.object({ kind: z.literal('measurement'), nodeId: z.string().min(1) }).strict(),
    z.object({ kind: z.literal('variable'), variableId: z.string().min(1) }).strict(),
  ])).refine(rows => Object.keys(rows).length <= 32).optional(),
  kind: dataPanelKind,
  linkGroup: z.string().regex(/^[A-H]$/).optional(),
  title: z.string().optional(),
  visible: z.boolean(),
  previewOnCanvas: z.boolean().default(false),
  visualizationId: z.string().min(1),
  bindingId: z.string().min(1).optional(),
  config: z.unknown().optional(),
  configVersion: z.unknown().optional(),
  invalidPlotStyle: z.unknown().optional(),
  plotStyle: z.unknown().optional(),
});

const studioLayoutNodeSchema: z.ZodType<StudioLayoutNode> = z.lazy(() =>
  z.union([
    z.object({
      kind: z.literal('pane'),
      panelId: z.string().min(1),
    }),
    z.object({
      kind: z.literal('split'),
      direction: z.enum(['row', 'column']),
      children: z.array(studioLayoutNodeSchema).min(2),
      sizes: z.array(z.number().finite().positive()).optional(),
    }).refine(node => !node.sizes || node.sizes.length === node.children.length, 'Split sizes must match its children'),
  ]) as z.ZodType<StudioLayoutNode>,
);

const studioLayoutSpecSchema: z.ZodType<StudioLayoutSpec> = z.object({
  version: z.literal(2),
  root: studioLayoutNodeSchema,
  activePanelId: z.string().min(1).optional(),
});

const studioControlPanelSpecSchema = z.object({
  id: z.string().min(1),
  kind: z.literal('control'),
  title: z.string().optional(),
  visible: z.boolean(),
  previewOnCanvas: z.literal(false).optional(),
  widgets: z.array(studioControlWidgetSpecSchema),
  widgetLayout: studioLayoutSpecSchema.optional(),
  nodeId: z.string().optional(),
});

const studioPanelSpecSchema = z.discriminatedUnion('kind', [
  studioDataPanelSpecSchema,
  studioControlPanelSpecSchema,
]).transform(panel => {
  if (panel.kind === 'control') return panel;
  const { plotStyle, ...fields } = panel;
  if (plotStyle === undefined) return fields;
  const style = studioPlotStyleConfigSchema.safeParse(plotStyle);
  return style.success ? { ...fields, plotStyle: style.data } : { ...fields, invalidPlotStyle: plotStyle };
});

const coordinate = z.number().int().min(0).max(32768);
const workspaces = z.object({
  autoShowSinks: z.boolean().optional(),
  version: z.literal(2).optional(),
  active: z.string().min(1).optional(),
  boards: z.array(z.object({
    id: z.string().min(1),
    name: z.string().trim().min(1).max(80),
    mode: z.enum(['docked', 'floating']).optional(),
    autoShowSinks: z.boolean().optional(),
    dockedLayout: studioLayoutSpecSchema.optional(),
    snap: z.boolean(),
    overlap: z.boolean(),
    placements: z.array(z.object({
      panelId: z.string().min(1),
      x: coordinate, y: coordinate,
      width: z.number().int().min(240).max(8192),
      height: z.number().int().min(160).max(8192),
      hidden: z.boolean(),
    }).strict()),
  }).strict()),
}).strict();

const studioWorkspaceMetadataSchema = z.object({
  workspaces: workspaces.optional(),
  panels: z.array(studioPanelSpecSchema),
  variables: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string().min(1),
      binding: expressionBindingSchema,
      argument: z.object({
        description: z.string().optional(), unit: z.string().optional(),
        minimum: z.number().finite().optional(), maximum: z.number().finite().optional(),
        choices: z.array(z.union([z.string(), z.number().finite(), z.boolean()])).optional(),
      }).strict().optional(),
    }),
  ).default([]),
  layout: studioLayoutSpecSchema.optional(),
  plotPalettes: z
    .array(
      z.object({
        id: z.string().min(1),
        colors: z.array(z.string().min(1)).min(1),
      }),
    )
    .optional(),
});

const applicationSpecSchema = z.object({
  mode: z.enum(['in_app', 'new_tab', 'popout', 'external']),
  renderer: z.enum(['react', 'webgl', 'imgui', 'custom']),
  title: z.string().optional(),
});

const metadataValueSchema: z.ZodType<MetadataValue> = z.lazy(() =>
  z.union([jsonPrimitiveSchema, z.array(metadataValueSchema), z.record(z.string(), metadataValueSchema)]),
);

const graphNodeSchema = z.object({
  meta_information: z.record(z.string(), metadataValueSchema).optional(),
  id: z.string().min(1),
  blockType: z.string().min(1),
  stream: z.object({
    contracts: z.array(z.object({
      transport: z.enum(['http_poll', 'http_snapshot', 'websocket']),
      payloadFormat: z.string().trim().min(1),
      wire: z.enum(['json', 'binary', 'text']),
    })).min(1).refine(rows => new Set(rows.map(row => row.transport)).size === rows.length, 'Duplicate transport'),
  }).optional(),
  title: z.string().optional(),
  executionMode: z.enum(['active', 'disabled', 'bypassed']).optional(),
  rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).optional(),
  position: z.object({
    x: z.number(),
    y: z.number(),
  }),
  parameters: z.record(z.string(), expressionBindingSchema).default({}),
});

const graphEdgeEndpointSchema = z.object({
  nodeId: z.string().min(1),
  portId: z.string().optional(),
});

const graphEdgeSchema = z.object({
  id: z.string().min(1),
  source: graphEdgeEndpointSchema,
  target: graphEdgeEndpointSchema,
});

const graphDocumentSchema = z.object({
  format: z.literal(GRAPH_DOCUMENT_FORMAT),
  version: z.literal(GRAPH_DOCUMENT_VERSION),
  metadata: z.object({
    name: z.string().min(1),
    description: z.string().optional(),
    schedulerId: z.string().optional(),
    studio: studioWorkspaceMetadataSchema.default({ panels: [], variables: [] }),
    application: applicationSpecSchema.optional(),
  }),
  graph: z.object({
    nodes: z.array(graphNodeSchema),
    edges: z.array(graphEdgeSchema),
  }),
}).superRefine((document, ctx) => {
  const studio = document.metadata.studio;
  const path = ['metadata', 'studio'];
  const ids = new Set(studio.panels.map(panel => panel.id));
  if (ids.size !== studio.panels.length || ids.has(EMPTY_LAYOUT_PANEL_ID)) {
    ctx.addIssue({ code: 'custom', path: [...path, 'panels'], message: 'Panels must have unique, non-reserved IDs.' });
  }
  if (studio.workspaces) {
    const { boards, active } = studio.workspaces;
    const keys = new Set(boards.map(row => row.id));
    if (keys.size !== boards.length || (active === undefined ? studio.workspaces.version === 2 : !keys.has(active))) {
      ctx.addIssue({ code: 'custom', path: [...path, 'workspaces'], message: 'Invalid workspace identity.' });
    }
    boards.forEach(({ placements, overlap, dockedLayout }, i) => {
      if (dockedLayout) {
        const members = new Set(placements.map(p => p.panelId));
        validateLayout(dockedLayout, members, ctx, [...path, 'workspaces', 'boards', i, 'dockedLayout']);
      }
      if (!overlap && hasOverlap(placements)) {
        ctx.addIssue({ code: 'custom', path: [...path, 'workspaces', 'boards', i], message: 'Placements must not overlap.' });
      }
      if (new Set(placements.map(p => p.panelId)).size !== placements.length || placements.some(p => !ids.has(p.panelId))) {
        ctx.addIssue({ code: 'custom', path: [...path, 'workspaces', 'boards', i], message: 'Use distinct saved instruments.' });
      }
    });
  }
  if (studio.layout) validateLayout(studio.layout, ids, ctx, [...path, 'layout']);
  if (new Set(studio.variables.map(variable => variable.id)).size !== studio.variables.length) {
    ctx.addIssue({ code: 'custom', path: [...path, 'variables'], message: 'Variables must have unique IDs.' });
  }
  const widgetIds = new Set<string>();
  studio.panels.forEach((panel, index) => {
    if (panel.kind !== 'control') {
      if (panel.bindings && panel.kind !== 'visualization') {
        ctx.addIssue({ code: 'custom', path: [...path, 'panels', index], message: 'Named bindings require a visualization panel.' });
      }
      if (!panel.nodeId && (panel.kind !== 'visualization' || !panel.bindings)) {
        ctx.addIssue({ code: 'custom', path: [...path, 'panels', index], message: 'Missing visualization block.' });
      }
      return;
    }
    const panelPath = [...path, 'panels', index];
    panel.widgets.forEach((widget, widgetIndex) => {
      if (widgetIds.has(widget.id) || widget.id === EMPTY_LAYOUT_PANEL_ID) {
        ctx.addIssue({ code: 'custom', path: [...panelPath, 'widgets', widgetIndex, 'id'],
          message: 'Control widgets must have unique, non-reserved IDs within the document.' });
      }
      widgetIds.add(widget.id);
    });
    if (panel.widgetLayout) {
      validateLayout(panel.widgetLayout, new Set(panel.widgets.map(widget => widget.id)), ctx, [...panelPath, 'widgetLayout']);
    }
  });
});

function validateLayout(layout: StudioLayoutSpec, ids: Set<string>, ctx: z.RefinementCtx, path: (string | number)[]) {
  const panes = collectLayoutPaneIds(layout.root);
  const empty = layout.root.kind === 'pane' && layout.root.panelId === EMPTY_LAYOUT_PANEL_ID;
  if (!empty && (new Set(panes).size !== panes.length || panes.some(id => !ids.has(id)))) {
    ctx.addIssue({ code: 'custom', path: [...path, 'root'], message: 'Layout panes must reference distinct saved IDs.' });
  }
  if (layout.activePanelId !== undefined && (empty || !panes.includes(layout.activePanelId))) {
    ctx.addIssue({ code: 'custom', path: [...path, 'activePanelId'], message: 'Active ID must reference a layout pane.' });
  }
}

function makeIssueMessage(issues: z.ZodIssue[]): string {
  return issues
    .map((issue) => `${issue.path.join('.') || 'root'}: ${issue.message}`)
    .join('; ');
}

export function parseGraphDocument(input: unknown): GraphDocument {
  if (input && typeof input === 'object') {
    const maybeDoc = input as { format?: unknown; version?: unknown };

    if (typeof maybeDoc.format === 'string' && maybeDoc.format !== GRAPH_DOCUMENT_FORMAT) {
      throw new Error(
        `Unsupported graph document format: ${maybeDoc.format}. Expected ${GRAPH_DOCUMENT_FORMAT}.`,
      );
    }

    if (typeof maybeDoc.version === 'number' && maybeDoc.version !== GRAPH_DOCUMENT_VERSION) {
      throw new Error(
        `Unsupported graph document version: ${maybeDoc.version}. Open a .gr4s document saved in version ${GRAPH_DOCUMENT_VERSION}.`,
      );
    }
  }

  const parsed = graphDocumentSchema.safeParse(input);
  if (!parsed.success) {
    throw new Error(`Invalid GraphDocument: ${makeIssueMessage(parsed.error.issues)}`);
  }

  return parsed.data;
}
