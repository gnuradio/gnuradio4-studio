// Leave room for execution controls with both sidebars open on small screens.
const LEFT_PANEL_WIDTH = 'min(18rem, 30vw)';
const RIGHT_PANEL_WIDTH = 'min(20rem, 34vw)';
const COLLAPSED_PANEL_WIDTH = '2.25rem';

export function getStudioShellGridTemplate(leftCollapsed: boolean, rightCollapsed: boolean): string {
  const leftWidth = leftCollapsed ? COLLAPSED_PANEL_WIDTH : LEFT_PANEL_WIDTH;
  const rightWidth = rightCollapsed ? COLLAPSED_PANEL_WIDTH : RIGHT_PANEL_WIDTH;
  return `${leftWidth} minmax(0, 1fr) ${rightWidth}`;
}
