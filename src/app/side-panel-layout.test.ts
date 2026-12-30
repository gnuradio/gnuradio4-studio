import { describe, expect, it } from 'vitest';
import { getStudioShellGridTemplate } from './side-panel-layout';

describe('Studio side panel layout', () => {
  it('builds every expanded and collapsed column combination', () => {
    expect(getStudioShellGridTemplate(false, false)).toBe('min(18rem, 30vw) minmax(0, 1fr) min(20rem, 34vw)');
    expect(getStudioShellGridTemplate(true, false)).toBe('2.25rem minmax(0, 1fr) min(20rem, 34vw)');
    expect(getStudioShellGridTemplate(false, true)).toBe('min(18rem, 30vw) minmax(0, 1fr) 2.25rem');
    expect(getStudioShellGridTemplate(true, true)).toBe('2.25rem minmax(0, 1fr) 2.25rem');
  });
});
