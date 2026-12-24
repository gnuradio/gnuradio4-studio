// SPDX-License-Identifier: MIT
export type Palette = 'turbo' | 'viridis' | 'grayscale';
type Stop = readonly [position: number, red: number, green: number, blue: number];
const stops: Record<Palette, Stop[]> = {
  // Compact display ramps. Keep the dark floor and warm ceiling of Studio's scale.
  turbo: [
    [0, 8, 17, 32], [.16, 35, 42, 111], [.32, 45, 94, 182], [.5, 21, 162, 160],
    [.64, 66, 191, 108], [.8, 252, 181, 52], [1, 238, 70, 61],
  ],
  viridis: [
    [0, 68, 1, 84], [.2, 68, 52, 126], [.36, 58, 82, 139], [.5, 47, 106, 141],
    [.67, 33, 151, 137], [.82, 87, 198, 101], [1, 253, 231, 37],
  ],
  grayscale: [[0, 0, 0, 0], [1, 255, 255, 255]],
};

export function paletteGradient(palette: Palette) {
  return 'linear-gradient(to right, ' + stops[palette].map(([p, r, g, b]) =>
    `rgb(${r}, ${g}, ${b}) ${p * 100}%`).join(', ') + ')';
}

const tables = new Map<Palette, Uint32Array>();
export const LEVELS = 4096;
export function colorTable(palette: Palette) {
  const cached = tables.get(palette);
  if (cached) return cached;
  const ramp = stops[palette];
  const bytes = new Uint8Array(LEVELS * 4);
  let segment = 0;
  for (let i = 0; i < LEVELS; i++) {
    const position = i / (LEVELS - 1);
    while (position > ramp[segment + 1][0]) segment++;
    const a = ramp[segment], b = ramp[segment + 1];
    const f = (position - a[0]) / (b[0] - a[0]);
    for (let j = 1; j <= 3; j++) bytes[4 * i + j - 1] = Math.round(a[j] + (b[j] - a[j]) * f);
    bytes[4 * i + 3] = 255;
  }
  const table = new Uint32Array(bytes.buffer);
  tables.set(palette, table);
  return table;
}
