// SPDX-License-Identifier: MIT
import type { ControlBinding, ControlDescriptor, ExtensionContext, ExtensionModule, Json, PanelState } from './index.js';

export function mockControl(initial: Json, descriptor?: ControlDescriptor): {
  handle: ControlBinding;
  observers(): number;
  delay(milliseconds: number): void;
  refuseNext(message: string): void;
  apply(value?: Json): void;
  disconnect(): void;
  reconnect(effective: Json): void;
};
export function mountExtension(module: ExtensionModule, root: HTMLElement, bindings: ExtensionContext['bindings'],
  initial?: PanelState): { update(state: PanelState): void; destroy(): void };
