import { handleNavigationKey } from '../../components/navigation-scroll';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { BlockCatalogItem } from '../../lib/api/blocks';
import { ApiClientError } from '../../lib/api/client';
import { PanelHeader } from '../../components/panel-header';
import { extractDoxygenBrief } from '../documentation/model/doxygen';
import { toEditorCatalogBlock } from '../graph-editor/model/nodeFactory';
import { getVirtualRoutingCatalogBlocks } from '../graph-editor/model/virtual-routing';
import { useEditorStore } from '../graph-editor/store/editorStore';
import {
  abbreviateTypeExpr,
  buildCategoryTree,
  collectCategoryPaths,
  collectSingleKindCategoryPaths,
  countCategoryNode,
  normalizeCategoryPath,
  parseTypeId,
  type CatalogTypeGroup,
  type CategoryTreeNode,
} from './catalog-tree';
import { useBlockCatalogQuery } from './hooks/use-block-catalog-query';
import { config } from '../../lib/config';
import { CATALOG_BLOCK_DRAG_MIME } from '../graph-editor/model/catalog-drag';
import { SidePanelToggleButton } from '../../components/side-panel-toggle-button';
import { getPortTypeColor } from '../ports/model/typeColors';

function BlockVariantButton({ block }: { block: BlockCatalogItem }) {
  const addNodeFromCatalogItem = useEditorStore((state) => state.addNodeFromCatalogItem);
  const parsed = parseTypeId(block.blockTypeId);

  return (
    <button
      className="block w-full px-2 py-1 text-left"
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData(
          CATALOG_BLOCK_DRAG_MIME,
          JSON.stringify(toEditorCatalogBlock(block)),
        );
        event.dataTransfer.effectAllowed = 'copy';
      }}
      onClick={() => addNodeFromCatalogItem(toEditorCatalogBlock(block))}
      title={block.blockTypeId}
      type="button"
    >
      <div className="text-sm font-medium text-slate-100">
        {parsed.familyName} {parsed.variantLabel}
      </div>
      {block.description && (
        <div className="text-xs font-normal text-slate-400 line-clamp-2">
          {extractDoxygenBrief(block.description) ?? block.description}
        </div>
      )}
    </button>
  );
}

function BlockFamilyCard({ name, variants }: { name: string; variants: BlockCatalogItem[] }) {
  const addNodeFromCatalogItem = useEditorStore((state) => state.addNodeFromCatalogItem);
  const description = variants.find((block) => block.description)?.description;

  return (
    <div className="px-2 py-1">
      <div className="text-sm font-medium text-slate-100">{name}</div>
      {description && (
        <div className="text-xs font-normal text-slate-400 line-clamp-2">
          {extractDoxygenBrief(description) ?? description}
        </div>
      )}
      <div className="mt-1 flex flex-wrap gap-1">
        {variants.map((block) => {
          const { templateArgs } = parseTypeId(block.blockTypeId);
          return (
            <button
              key={block.blockTypeId}
              className="catalog-variant inline-flex min-h-6 max-w-full overflow-hidden rounded-sm bg-slate-800 text-xs text-slate-200"
              draggable
              onDragStart={(event) => {
                event.dataTransfer.setData(
                  CATALOG_BLOCK_DRAG_MIME,
                  JSON.stringify(toEditorCatalogBlock(block)),
                );
                event.dataTransfer.effectAllowed = 'copy';
              }}
              onClick={() => addNodeFromCatalogItem(toEditorCatalogBlock(block))}
              title={block.blockTypeId}
              type="button"
            >
              {templateArgs.length === 0 ? (
                <span className="px-1.5 py-1">(default)</span>
              ) : templateArgs.map((typeArg, index) => {
                const typeColor = getPortTypeColor(typeArg);
                return (
                  <span
                    key={index}
                    className="border-r px-1.5 py-1 last:border-r-0"
                    style={{
                      backgroundColor: typeColor.background,
                      borderColor: typeColor.border,
                      color: typeColor.text,
                    }}
                  >
                    {abbreviateTypeExpr(typeArg)}{index < templateArgs.length - 1 ? ', ' : ''}
                  </span>
                );
              })}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function TypeGroupList({ types, pathKey }: { types: CatalogTypeGroup; pathKey: string }) {
  const typeNames = Array.from(types.keys()).sort((a, b) => a.localeCompare(b));

  return (
    <div>
      {typeNames.map((typeName) => {
        const variants = (types.get(typeName) ?? [])
          .slice()
          .sort((a, b) => a.blockTypeId.localeCompare(b.blockTypeId));

        if (variants.length === 1) {
          return <BlockVariantButton key={`${pathKey}:${typeName}`} block={variants[0]} />;
        }

        return <BlockFamilyCard key={`${pathKey}:${typeName}`} name={typeName} variants={variants} />;
      })}
    </div>
  );
}

function CategoryTreeView({
  node,
  openPaths,
  onTogglePath,
  path = [],
}: {
  node: CategoryTreeNode;
  openPaths: Set<string>;
  onTogglePath: (pathKey: string, open: boolean) => void;
  path?: string[];
}) {
  const childNames = Array.from(node.children.keys()).sort((a, b) => a.localeCompare(b));

  return (
    <div>
      {childNames.map((name) => {
        const child = node.children.get(name);
        if (!child) {
          return null;
        }

        const childPath = [...path, name];
        const pathKey = childPath.join('/');
        const count = countCategoryNode(child);

        return (
          <details
            key={pathKey}
            open={openPaths.has(pathKey)}
            onToggle={(event) => onTogglePath(pathKey, event.currentTarget.open)}
          >
            <summary className="flex min-h-[26px] cursor-pointer list-none items-center gap-1.5 px-2 text-sm font-medium">
              <svg viewBox="0 0 12 12" className="h-3 w-3 shrink-0 text-slate-300" fill="none" aria-hidden="true">
                <path d="M4 2l4 4-4 4" stroke="currentColor" strokeWidth="1.5" />
              </svg>
              <span>{name}</span>
              <span className="ml-auto text-xs font-normal tabular-nums text-slate-400">{count}</span>
            </summary>

            <div className="pl-4">
              <CategoryTreeView
                node={child}
                openPaths={openPaths}
                onTogglePath={onTogglePath}
                path={childPath}
              />
              {child.types.size > 0 && (
                <TypeGroupList types={child.types} pathKey={pathKey} />
              )}
            </div>
          </details>
        );
      })}

      {path.length === 0 && node.types.size > 0 && (
        <TypeGroupList types={node.types} pathKey="root" />
      )}
    </div>
  );
}

export function BlockCatalogPanel({
  onCollapse,
  searchFocusToken = 0,
}: {
  onCollapse?: () => void;
  /** Increment to focus and select the search input. */
  searchFocusToken?: number;
}) {
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (searchFocusToken > 0) {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    }
  }, [searchFocusToken]);

  const { data, isPending, isError, error } = useBlockCatalogQuery();
  const [searchQuery, setSearchQuery] = useState('');
  const catalogBlocks = useMemo(
    () => [...getVirtualRoutingCatalogBlocks(), ...(data ?? [])],
    [data],
  );
  const loadingMessage =
    config.backendMode === 'local'
      ? 'Connecting to local gr4cp...'
      : config.backendMode === 'remote'
        ? 'Connecting to remote gr4cp...'
        : 'Connecting to backend...';

  const filteredBlocks = useMemo(() => {
    if (!data) {
      return [];
    }

    const query = searchQuery.trim().toLowerCase();
    if (!query) {
      return catalogBlocks;
    }

    return catalogBlocks.filter((block) => {
      const parsed = parseTypeId(block.blockTypeId);
      const normalizedCategory = normalizeCategoryPath(block);
      return (
        block.blockTypeId.toLowerCase().includes(query) ||
        block.displayName.toLowerCase().includes(query) ||
        normalizedCategory.toLowerCase().includes(query) ||
        parsed.moduleName.toLowerCase().includes(query) ||
        parsed.familyName.toLowerCase().includes(query)
      );
    });
  }, [catalogBlocks, data, searchQuery]);

  const categoryTree = useMemo(() => buildCategoryTree(filteredBlocks), [filteredBlocks]);
  const allCategoryPaths = useMemo(() => collectCategoryPaths(categoryTree), [categoryTree]);
  const [openCategoryPaths, setOpenCategoryPaths] = useState<Set<string>>(new Set());
  const initializedOpenStateRef = useRef(false);
  const allExpanded = allCategoryPaths.length > 0 && openCategoryPaths.size === allCategoryPaths.length;

  const hasSearchQuery = searchQuery.trim().length > 0;
  const singleKindCategoryPaths = useMemo(
    () => (hasSearchQuery ? collectSingleKindCategoryPaths(categoryTree) : []),
    [categoryTree, hasSearchQuery],
  );

  useEffect(() => {
    setOpenCategoryPaths((current) => {
      const next = new Set<string>();
      for (const path of allCategoryPaths) {
        if (current.has(path)) {
          next.add(path);
        }
      }
      // Categories holding only one block kind (one family, any types) are expanded so matches are visible
      for (const path of singleKindCategoryPaths) {
        next.add(path);
      }

      if (next.size > 0 || allCategoryPaths.length === 0 || initializedOpenStateRef.current) {
        return next;
      }

      initializedOpenStateRef.current = true;
      return new Set(allCategoryPaths.filter((path) => !path.includes('/')));
    });
  }, [allCategoryPaths, singleKindCategoryPaths]);

  function handleToggleCategoryPath(pathKey: string, open: boolean) {
    setOpenCategoryPaths((current) => {
      const next = new Set(current);
      if (open) {
        next.add(pathKey);
      } else {
        next.delete(pathKey);
      }
      return next;
    });
  }

  function handleToggleAllCategories() {
    if (allExpanded) {
      setOpenCategoryPaths(new Set());
      return;
    }

    setOpenCategoryPaths(new Set(allCategoryPaths));
  }

  return (
    <div className="h-full min-h-0 flex flex-col" onKeyDown={handleNavigationKey}>
      <PanelHeader title="Block Catalog">
        <div className="flex items-center">
          <button
            type="button"
            onClick={handleToggleAllCategories}
            disabled={allCategoryPaths.length === 0}
            aria-label={allExpanded ? 'Collapse all categories' : 'Expand all categories'}
            title={allExpanded ? 'Collapse all categories' : 'Expand all categories'}
            className="toolbar-button toolbar-icon text-slate-300"
          >
            <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
              <path d="M3 8h10" />
              {!allExpanded && <path d="M8 3v10" />}
            </svg>
          </button>
          {onCollapse ? (
            <SidePanelToggleButton direction="left" label="Collapse block catalog" onClick={onCollapse} />
          ) : null}
        </div>
      </PanelHeader>

      <div className="catalog-tree min-h-0 flex-1 overflow-y-auto scroll-pt-12 px-1 pb-2 [overflow-wrap:anywhere]">
        <div className="sticky top-0 z-10 bg-panel px-1 py-2">
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && searchQuery) {
                event.preventDefault();
                event.stopPropagation();
                setSearchQuery('');
              }
            }}
            aria-label="Search blocks"
            placeholder="Search blocks..."
            className="h-7 w-full rounded-sm border border-border bg-panelAlt px-2 text-sm text-slate-100 placeholder:text-slate-500"
          />
        </div>

        {isPending && <p className="text-base text-slate-400">{loadingMessage} Loading blocks...</p>}

        {isError && (
          <div className="rounded-md border border-rose-900 bg-rose-950/40 p-3 text-sm text-rose-200">
            Failed to load blocks: {error instanceof Error ? error.message : 'Unknown error'}
            {error instanceof ApiClientError && error.details && (
              <p className="mt-2 text-xs text-rose-300 break-words">{error.details}</p>
            )}
            <p className="mt-2 text-xs text-rose-300/90">
              Catalog loads use the app-owned `app-api` route surface. Check backend reachability and the `/api` proxy path if this persists.
            </p>
          </div>
        )}

        {!isPending && !isError && filteredBlocks.length === 0 && (
          <p className="text-base text-slate-400">
            No blocks match &quot;{searchQuery.trim()}&quot;.
          </p>
        )}

        {!isPending && !isError && filteredBlocks.length > 0 && (
          <CategoryTreeView
            node={categoryTree}
            openPaths={openCategoryPaths}
            onTogglePath={handleToggleCategoryPath}
          />
        )}
      </div>
    </div>
  );
}
