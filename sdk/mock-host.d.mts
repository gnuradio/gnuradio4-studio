// SPDX-License-Identifier: MIT
import type { Frame, PanelContext, PanelState, VisualizationModule } from './index.js';

type Fixture<T> = T extends Frame ? Omit<T, 'signal' | 'receivedAt' | 'dropped' | 'reportSequence'> &
  Partial<Pick<T, 'receivedAt' | 'dropped' | 'reportSequence'>> : never;
export type FixtureFrame = Fixture<Frame>;
export function mockState(overrides?: Partial<PanelState>): PanelState;
export function mountMock(module: VisualizationModule, root: HTMLElement,
  context?: Partial<Omit<PanelContext, 'signal' | 'subscribe'>>, state?: PanelState): {
    update(next: PanelState): void;
    publish(frame: FixtureFrame): Promise<PromiseSettledResult<void>[]>;
    publishOrThrow(frame: FixtureFrame): Promise<void>;
    destroy(): void;
  };
