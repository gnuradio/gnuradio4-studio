// SPDX-License-Identifier: MIT
export type Samples = Float32Array | Float64Array | number[];
export type Range = readonly [min: number, max: number];
export interface WaterfallFrame {
  columns: number;
  rows: number;
  values: Samples | Uint8Array;
  /** Bin centers in display order. Stored at double precision. */
  frequencies?: Float64Array | number[];
  range?: Range;
}

export function validateRange(range: Range) {
  if (!Number.isFinite(range[0]) || !Number.isFinite(range[1]) || range[0] > range[1]) {
    throw new RangeError('Expected a finite, ordered range');
  }
}

// The top row is the oldest. Physical storage wraps without shifting history.
export class Matrix {
  values: Float32Array;
  readonly columns: number;
  readonly rows: number;
  readonly frequencies?: Float64Array;
  first = 0;
  private borrowed: boolean;

  constructor(frame: WaterfallFrame, borrow: boolean) {
    const { columns, rows, values, frequencies } = frame;
    if (!Number.isSafeInteger(columns) || !Number.isSafeInteger(rows) || columns < 1 || rows < 1 ||
        columns * rows !== values.length || (frequencies && frequencies.length !== columns)) {
      throw new RangeError('Invalid waterfall dimensions');
    }
    this.columns = columns;
    this.rows = rows;
    this.borrowed = borrow && values instanceof Float32Array;
    this.values = borrow && values instanceof Float32Array ? values : new Float32Array(values);
    if (frequencies) {
      this.frequencies = borrow && frequencies instanceof Float64Array ? frequencies : new Float64Array(frequencies);
      if (!this.frequencies.every(Number.isFinite)) throw new RangeError('Invalid bin center');
    }
  }

  append(data: Float32Array) {
    if (data.length % this.columns) throw new RangeError('Expected complete rows');

    if (data.length >= this.values.length) {
      const newest = data.subarray(data.length - this.values.length);
      if (this.borrowed) this.values = new Float32Array(newest);
      else this.values.set(newest);
      this.borrowed = false;
      this.first = 0;
      return this.rows;
    }
    if (this.borrowed) {
      this.values = new Float32Array(this.values);
      this.borrowed = false;
    } else if (data.buffer === this.values.buffer) {
      data = data.slice();
    }
    const offset = this.first * this.columns;
    const count = Math.min(data.length, this.values.length - offset);
    this.values.set(data.subarray(0, count), offset);
    if (count < data.length) this.values.set(data.subarray(count));
    const added = data.length / this.columns;
    this.first = (this.first + added) % this.rows;
    return added;
  }

  sample(column: number, row: number) {
    if (!Number.isInteger(column) || !Number.isInteger(row) || column < 0 || row < 0 ||
        column >= this.columns || row >= this.rows) return;
    const index = ((row + this.first) % this.rows) * this.columns + column;
    return { value: this.values[index], frequency: this.frequencies?.[column] };
  }
}
