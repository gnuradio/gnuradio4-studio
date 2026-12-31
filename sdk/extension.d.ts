// SPDX-License-Identifier: MIT
export type { Json } from './index.js';
import type { Frame, Json, MountedPanel, PanelState, Transport, Values } from './index.js';

export type ControlConstraints = Pick<ControlDescriptor, 'unit' | 'minimum' | 'maximum' | 'step'>;

export type BindingDeclaration =
  | { kind: 'measurement'; optional?: boolean; format: string; self?: true }
  | ControlConstraints & { kind: 'parameter'; optional?: boolean; access: 'read' | 'write'; type?: string; self?: string }
  | ControlConstraints & { kind: 'variable'; optional?: boolean; access: 'read' | 'write'; type?: 'number' | 'boolean' | 'string' };

export interface ControlDescriptor {
  readonly label: string;
  readonly type?: string;
  readonly writable: boolean;
  readonly choices?: readonly string[];
  readonly unit?: string;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly step?: number;
}

export interface ControlState {
  /** Source of effective values. Stopped transient editors edit graph literals. */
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

export interface ExtensionManifest {
  schemaVersion: 3;
  studioApi: { major: 1; minMinor: 4 | 5 };
  id: string;
  version: string;
  panels: readonly {
    id: string;
    title: string;
    blockTypes?: readonly string[];
    bindings: Readonly<Record<string, BindingDeclaration>>;
    configVersion: number;
    entry: string;
  }[];
}

export interface ExtensionModule {
  mount(root: HTMLElement, context: ExtensionContext, state: PanelState): MountedPanel;
  migrateConfig?(from: number, original: Values): Values;
}
