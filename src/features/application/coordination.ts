import { createContext } from 'react';

export type Span = Readonly<{ min: number; max: number }>;
export type Cell = Readonly<{ column: number; row: number }>;
export type AxisState = { view: Span; cursor?: number; peers: number };

// One instance per presentation tree (including its React portals). No transport,
// graph or persistent store. A room disappears when its last participant leaves.
export class Coordination {
  private axes = new Map<string, {
    view: Span; cursor?: number; owner?: object; listeners: Set<(state: AxisState) => void>;
  }>();
  private cells = new Map<string, {
    value?: Cell; delivering?: boolean; listeners: Map<(cell: Cell) => void, (count: number) => void>;
  }>();

  axis(group: string, execution: string, grid: FrequencyGrid, callback: (state: AxisState) => void) {
    // Each join needs a unique token even when a callback is reused after leave.
    const receive = (state: AxisState) => callback(state);
    const key = JSON.stringify([group, execution, grid.coordinate, grid.unit, grid.min, grid.max, grid.count]);
    const room = this.axes.get(key) ?? { view: grid, listeners: new Set<(state: AxisState) => void>() };
    this.axes.set(key, room);
    const notify = () => {
      const state = { view: room.view, cursor: room.cursor, peers: room.listeners.size - 1 };
      for (const listener of room.listeners) listener(state);
    };
    room.listeners.add(receive);
    notify();
    return {
      zoom(span: Span) {
        if (!room.listeners.has(receive)) return;
        const view = constrain(span, grid);
        if (view.min === room.view.min && view.max === room.view.max) return;
        // Keep a pointer anchored to the same pixel during a pan or zoom.
        if (room.cursor !== undefined) {
          const position = (room.cursor - room.view.min) / (room.view.max - room.view.min);
          room.cursor = view.min + position * (view.max - view.min);
        }
        room.view = view;
        notify();
      },
      point(value?: number) {
        if (!room.listeners.has(receive) || (value === undefined && room.owner !== receive)) return;
        if (value !== undefined && (!Number.isFinite(value) || value < grid.min || value > grid.max)) return;
        room.owner = value === undefined ? undefined : receive;
        if (value === room.cursor) return;
        room.cursor = value;
        notify();
      },
      leave: () => {
        if (!room.listeners.delete(receive)) return;
        if (room.owner === receive) room.cursor = room.owner = undefined;
        if (!room.listeners.size) this.axes.delete(key);
        else notify();
      },
    };
  }

  // Cell identity is a location across successive frames of the SAME stream.
  // The approved extension assigns a versioned meaning to the ordered indices.
  selection(group: string, execution: string, stream: string, space: string,
            columns: number, rows: number, callback: (cell: Cell) => void, peers?: (count: number) => void) {
    const receive = (cell: Cell) => callback(cell);
    if (typeof space !== 'string' || !/^[a-z0-9][a-z0-9.-]{0,95}$/.test(space) || !Number.isSafeInteger(columns) ||
        !Number.isSafeInteger(rows) || columns < 1 || rows < 1 || !Number.isSafeInteger(columns * rows)) {
      throw Error('Invalid cell coordinates');
    }
    const key = JSON.stringify([group, execution, stream, space, columns, rows]);
    const room = this.cells.get(key) ?? { listeners: new Map<(cell: Cell) => void, (count: number) => void>() };
    this.cells.set(key, room);
    const membership = () => {
      for (const update of room.listeners.values()) update(room.listeners.size - 1);
    };
    room.listeners.set(receive, peers ?? (() => {}));
    membership();
    if (room.value) receive(room.value);
    return {
      select(column: number, row: number) {
        if (!room.listeners.has(receive) || room.delivering || !Number.isInteger(column) || column < 0 ||
            column >= columns || !Number.isInteger(row) || row < 0 || row >= rows ||
            (room.value?.column === column && room.value.row === row)) return;
        room.value = Object.freeze({ column, row });
        room.delivering = true;
        try {
          for (const listener of room.listeners.keys()) if (listener !== receive) listener(room.value);
        } finally { room.delivering = false; }
      },
      leave: () => {
        if (!room.listeners.delete(receive)) return;
        if (!room.listeners.size) this.cells.delete(key);
        else membership();
      },
    };
  }
}

export const LinkContext = createContext<{ links: Coordination; group?: string } | undefined>(undefined);

export type FrequencyGrid = Span & { count: number; coordinate: 'linear-frequency'; unit: 'Hz' };

// Admit only typed frequency frames. Exact grid matching is intentionally
// conservative. Axis captions, formatted ticks and extrema alone are insufficient.
export function frequencyGrid(coordinate: string, unit?: string, bins?: ArrayLike<number>): FrequencyGrid | undefined {
  if (coordinate !== 'linear-frequency' || unit !== 'Hz' || !bins || bins.length < 2) return;
  const count = bins.length;
  const step = (bins[count - 1] - bins[0]) / (count - 1);
  if (!(step > 0) || !Number.isFinite(step)) return;
  for (let i = 1; i < count; i++) {
    if (!(bins[i] > bins[i - 1]) || Math.abs(bins[i] - (bins[0] + step * i)) >
        Math.max(step * 1e-6, Math.abs(bins[i]) * Number.EPSILON * 2)) return;
  }
  const min = bins[0] - step / 2, max = bins[count - 1] + step / 2;
  if (Number.isFinite(max - min) && min < bins[0] && max > bins[count - 1]) return { min, max, count, coordinate, unit };
}

export function constrain(span: Span, grid: FrequencyGrid): Span {
  const width = span.max - span.min;
  if (!Number.isFinite(width) || width <= 0 || width >= grid.max - grid.min) return grid;
  const size = Math.max(width, (grid.max - grid.min) / grid.count);
  const min = Math.max(grid.min, Math.min(span.min, grid.max - size));
  return { min, max: min + size };
}
