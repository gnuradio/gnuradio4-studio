export const CATALOG_BLOCK_DRAG_MIME = 'application/x-gr4-studio-catalog-block';

// Drag data cannot be read until the drop, so the hover preview gets the block type from here.
export const catalogDrag: { blockTypeId: string | null } = { blockTypeId: null };
