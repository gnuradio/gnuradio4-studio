// SPDX-License-Identifier: MIT
export type { Json } from './index.js';
import type { Frame, Json, MountedPanel, PanelState, Transport, Values } from './index.js';

export type ControlConstraints = Pick<ControlDescriptor, 'unit' | 'minimum' | 'maximum' | 'step'>;

export interface BlockRole {
  title: string;
  blockTypes: readonly string[];
  /** Map binding names to reflected parameter names. All members share optionality. */
  parameters: Readonly<Record<string, string>>;
}
export interface MeasurementSource {
  blockType: string;
  /** Exact resolved setting text, e.g. dimensions, ordered channel IDs, units or schema version. */
  settings?: Readonly<Record<string, string>>;
}
export type BindingDeclaration =
  | { kind: 'measurement'; optional?: boolean; format: string; self?: true; sources?: readonly MeasurementSource[] }
  | ControlConstraints & { kind: 'parameter'; optional?: boolean; access: 'read' | 'write'; type?: string; declaredType?: string; self?: string }
  | ControlConstraints & { kind: 'variable'; optional?: boolean; access: 'read' | 'write'; type?: 'number' | 'boolean' | 'string' };

export interface ControlDescriptor {
  readonly label: string;
  readonly type?: string;
  readonly writable: boolean;
  readonly declaredType?: string;
  readonly defaultValue?: string;
  readonly minimumExcluded?: boolean;
  readonly maximumExcluded?: boolean;
  readonly updatePolicy?: string;
  readonly choices?: readonly string[];
  readonly unit?: string;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly step?: number;
}

export interface ControlState {
  /** Source of effective values. Graph values include resolved expressions. Check descriptor.writable before offering edits. */
  readonly source?: 'graph' | 'runtime' | 'variable';
  readonly requested?: Json;
  /** Last staged value for this execution. Scheduler application is observed separately. */
  readonly accepted?: Json;
  readonly effective?: Json;
  /** A discrete command would currently be refused by this block's queue. */
  readonly saturated?: boolean;
  readonly pending: boolean;
  /** No trustworthy readback for the current execution. */
  readonly stale: boolean;
  readonly unconfirmed: boolean;
  readonly error?: string;
}

export interface ControlBinding {
  readonly kind: 'parameter' | 'variable';
  readonly descriptor: ControlDescriptor;
  state(): ControlState;
  observe(listener: (state: ControlState) => void): () => void;
  refresh(): Promise<void>;
  /** Ordered staging. Gesture supersession applies only within a single gesture. */
  write(value: Json): Promise<void>;
  gesture(): { sample(value: Json): Promise<void>; finish(value: Json): Promise<void> };
}

export interface MeasurementBinding {
  readonly kind: 'measurement';
  readonly format: string;
  readonly transport?: Transport;
  subscribe(consume: (frame: Frame) => void | Promise<void>): () => void;
}

export type ExtensionBinding = ControlBinding | MeasurementBinding;

export interface ExtensionContext {
  /** Private preview. One zero-based cell location per named measurement panel.
   * Same source, execution, authored group, versioned space and dimensions only.
   * Apply incoming locations locally. Call the returned function only on user input.
   * Return any asynchronous work. Publication from this mount is suppressed until
   * pending callbacks settle. Do not schedule independent echoes.
   * Undefined clears the shared highlight on disconnection or unlink. */
  coordinateCells?(binding: string, space: string, columns: number, rows: number,
    receive: (cell?: Readonly<{ column: number; row: number }>) => void): (column: number, row: number) => void;
  readonly panelId: string;
  readonly extensionId: string;
  readonly signal: AbortSignal;
  /** Optional unresolved targets are absent. Observe each named measurement independently. */
  readonly bindings: Readonly<Record<string, ExtensionBinding | undefined>>;
  /** Stage a single patch by binding name. All targets must be writable parameters of one block. */
  writePatch(values: Values): Promise<void>;
  saveConfig(values: Values): void;
  report(level: 'warning' | 'error', message: string): void;
}

/** Content box in CSS pixels. No host chrome, device pixels or persisted geometry. */
export interface InstrumentSizing {
  minWidth: number;
  minHeight: number;
  preferredWidth: number;
  preferredHeight: number;
  expandX?: boolean;
  expandY?: boolean;
  aspectRatio?: number;
}

export interface ExtensionManifest {
  schemaVersion: 3;
  studioApi: { major: 1; minMinor: 4 | 5 | 6 | 7 };
  id: string;
  version: string;
  panels: readonly {
    id: string;
    title: string;
    blockTypes?: readonly string[];
    sizing?: InstrumentSizing;
    roles?: Readonly<Record<string, BlockRole>>;
    bindings: Readonly<Record<string, BindingDeclaration>>;
    configVersion: number;
    entry: string;
  }[];
}

export interface ExtensionModule {
  mount(root: HTMLElement, context: ExtensionContext, state: PanelState): MountedPanel;
  migrateConfig?(from: number, original: Values): Values;
}
