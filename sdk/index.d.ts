// SPDX-License-Identifier: MIT

export type * from './extension.js';
export type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };
/** JSON object. See the SDK README for the limits on configuration and settings patches. */
export type Values = Readonly<Record<string, Json>>;
export type Transport = 'http_snapshot' | 'http_poll' | 'websocket';
export type Connection = 'none' | 'connecting' | 'open' | 'retrying' | 'error';

export interface BlockInfo {
  readonly typeId: string;
  readonly instanceName: string;
  readonly parameters: readonly {
    readonly name: string;
    readonly type?: string;
    readonly defaultText?: string;
    readonly choices?: readonly string[];
    readonly readable: boolean;
    readonly writable: boolean;
  }[];
}

export interface PanelState {
  readonly size: { readonly width: number; readonly height: number; readonly pixelRatio: number };
  readonly visible: boolean;
  readonly execution: 'idle' | 'ready' | 'running' | 'stopped' | 'error';
  /** Connection for this panel's active subscriptions, or 'none' when it has none. */
  readonly connection: Connection;
  /** Optional transport detail when a connection has failed or is retrying. */
  readonly connectionReason?: string;
  readonly canReadSettings: boolean;
  readonly canWriteSettings: boolean;
  readonly theme: { readonly id: string; readonly surface: string; readonly text: string; readonly accent: string };
  readonly config: { readonly version: number; readonly values: Values; readonly persistent: boolean };
}

export type Frame = {
  readonly receivedAt: number;
  readonly dropped: number;
  readonly signal: AbortSignal;
  reportSequence(sequence: number): void;
} & (
  { readonly kind: 'binary'; readonly bytes: ArrayBuffer } |
  { readonly kind: 'text'; readonly text: string } |
  { readonly kind: 'json'; readonly value: Json }
);

export interface PanelContext {
  readonly panelId: string;
  readonly visualizationId: string;
  readonly bindingId: string;
  readonly block: BlockInfo;
  readonly run?: { readonly sessionId: string; readonly executionId: string };
  readonly source?: { readonly streamId: string; readonly transport: Transport; readonly payloadFormat: string };
  readonly signal: AbortSignal;
  subscribe(consume: (frame: Frame) => void | Promise<void>): () => void;
  readSettings(): Promise<Values>;
  stageSettings(patch: Values): Promise<{ readonly accepted: true }>;
  saveConfig(values: Values): void;
  report(level: 'warning' | 'error', message: string): void;
}

export interface MountedPanel {
  update(state: PanelState): void;
  destroy(): void;
}
export interface VisualizationModule {
  mount(root: HTMLElement, context: PanelContext, initial: PanelState): MountedPanel;
  migrateConfig?(fromVersion: number, original: Values): Values;
}
