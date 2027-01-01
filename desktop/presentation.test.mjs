import { expect, it } from 'vitest';
import { visibleBounds } from './presentation.mjs';

const main = { scaleFactor: 2, workArea: { x: 0, y: 24, width: 1280, height: 720 } };
const external = { scaleFactor: 1, workArea: { x: -1920, y: 0, width: 1920, height: 1080 } };
it('preserves reachable negative coordinates across scale factors and fits a missing monitor', () => {
  const saved = { x: -1200, y: 110, width: 920, height: 810 };
  expect(visibleBounds(saved, [main, external], main)).toEqual(saved);
  expect(visibleBounds(saved, [main], main)).toEqual({ x: 0, y: 24, width: 920, height: 720 });
  expect(visibleBounds({ ...saved, width: NaN }, [main], main)).toBeUndefined();
});
