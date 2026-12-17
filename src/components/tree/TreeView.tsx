import { useCallback, useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { toast } from 'sonner';
import { Copy, CopyPlus, Scissors, Trash2, X, Filter as FilterIcon, Search, Plus, ChevronsDown, ChevronsUp } from 'lucide-react';
import { useAppStore } from '../../store/app';
import { useSettingsStore } from '../../store/settings';
import { useTreeModel } from '../../model/useTreeModel';
import { useVirtualRows } from '../../hooks/useVirtualRows';
import { useCoarsePointer } from '../../hooks/useCoarsePointer';
import { defaultValueForType, isNode, type Row, type TreeModel } from '../../model/TreeModel';
import { TreeNode } from '../../model/TreeNode';

import { copyNodes, cutNodes, insertRelative, pasteNodes } from '../../model/treeActions';
import { formatCount, matchShortcut } from '../../lib/utils';
import { stringifySync } from '../../lib/json/format';
import { ROW_HEIGHT, TOUCH_ROW_HEIGHT, TreeRow, buildNodeMenu } from './TreeRow';
import { RowContextMenu } from '../ui/Menu';
import { TreeSearchBar } from './TreeSearchBar';
import { Button } from '../ui/Button';
import { Tip } from '../ui/Tooltip';
import { Spinner } from '../ui/Controls';

type DropMode = 'before' | 'after' | 'inside';

export function TreeView({ docId }: { docId: string }) {
  const doc = useAppStore((state) => state.docs.find((entry) => entry.id === docId));
  const searchRequest = useAppStore((state) => state.searchRequest);
  const openStringEditor = useAppStore((state) => state.openStringEditor);
  const naturalSort = useSettingsStore((state) => state.naturalSort);
  const model = useTreeModel(doc);
  const version = model?.version ?? 0;
  const coarse = useCoarsePointer();
  const rowHeight = coarse ? TOUCH_ROW_HEIGHT : ROW_HEIGHT;

  const rowCount = model?.rowCount ?? 0;
  const virtual = useVirtualRows(rowCount, rowHeight, 12);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const setScrollerRef = useCallback(
    (node: HTMLDivElement | null) => {
      scrollerRef.current = node;
      virtual.ref(node);
    },
    [virtual.ref],
  );
  const [editing, setEditing] = useState<{ node: TreeNode; target: 'key' | 'value' } | null>(null);
  const [drop, setDrop] = useState<{ index: number; mode: DropMode } | null>(null);
  const [dragging, setDragging] = useState<Set<number> | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [hoverId, setHoverId] = useState<number | null>(null);
  const [pinnedMenuId, setPinnedMenuId] = useState<number | null>(null);
  const [contextNode, setContextNode] = useState<TreeNode | null>(null);
  const dragNodes = useRef<TreeNode[]>([]);
  const dropRef = useRef<{ index: number; mode: DropMode } | null>(null);
  const endTouchDrag = useRef<(() => void) | null>(null);
  const lastSearchRequest = useRef(searchRequest);
  const pendingAlignDepth = useRef<number | null>(null);

  useEffect(() => {
    if (searchRequest === lastSearchRequest.current) return;
    lastSearchRequest.current = searchRequest;
    const state = useAppStore.getState();
    if (state.activeId === docId && state.mode === 'tree') setSearchOpen(true);
  }, [searchRequest, docId]);

  const applyPendingAlign = useCallback(() => {
    const depth = pendingAlignDepth.current;
    const scroller = scrollerRef.current;
    if (depth === null || !scroller) return;
    const base = rowHeight >= TOUCH_ROW_HEIGHT ? 390 : 350;
    const needed = depth > 6 ? depth * 16 + 8 + base : 0;
    // Wait until the virtualizer has rendered the target row and the pane has its scroll width.
    if (needed > 0 && scroller.scrollWidth < needed - 1) return;
    scroller.scrollLeft = depth > 6 ? Math.max(0, needed - scroller.clientWidth) : 0;
    pendingAlignDepth.current = null;
  }, [rowHeight]);

  const alignHorizontal = useCallback(
    (depth: number) => {
      pendingAlignDepth.current = depth;
      requestAnimationFrame(applyPendingAlign);
    },
    [applyPendingAlign],
  );

  // The target row may only be mounted after the virtualizer reacts to the vertical scroll.
  useEffect(() => {
    if (pendingAlignDepth.current !== null) applyPendingAlign();
  }, [virtual.start, virtual.end, applyPendingAlign]);

  // Panels and the command palette can ask the tree to scroll to a row.
  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<number | { index: number; depth?: number }>).detail;
      const index = typeof detail === 'number' ? detail : detail?.index;
      if (typeof index === 'number') virtual.scrollToIndex(index, 'center');
      const depth = typeof detail === 'object' && detail ? detail.depth : undefined;
      if (typeof depth === 'number') alignHorizontal(depth);
    };
    document.addEventListener('json-studio:reveal-row', handler as EventListener);
    return () => document.removeEventListener('json-studio:reveal-row', handler as EventListener);
  }, [virtual.scrollToIndex, alignHorizontal]);

  // Drop the inline editor if its node disappeared (undo, removal, re-parse).
  useEffect(() => {
    if (editing && model && model.viewRowOf(editing.node) < 0) setEditing(null);
  }, [version, editing, model]);

  const ensureVisible = useCallback(
    (node: TreeNode) => {
      const index = model?.viewRowOf(node) ?? -1;
      if (index >= 0) {
        virtual.scrollToIndex(index);
        alignHorizontal(node.depth);
      }
    },
    [model, virtual.scrollToIndex, alignHorizontal],
  );

  const startEdit = useCallback(
    (node: TreeNode, target: 'key' | 'value') => {
      if (!model || model.readOnly) return;
      if (target === 'value' && node.type === 'string') {
        const text = node.value as string;
        if (text.length > 120 || /\n/.test(text)) {
          openStringEditor({ docId, path: model.pathOf(node), value: text });
          return;
        }
      }
      if (target === 'key' && node.parent?.type !== 'object') return;
      setEditing({ node, target });
    },
    [model, docId, openStringEditor],
  );

  const handleSelect = useCallback(
    (node: TreeNode, event: MouseEvent) => {
      if (!model) return;
      if (event.shiftKey) model.selectRange(node);
      else if (event.ctrlKey || event.metaKey) model.selectToggle(node);
      else model.selectOnly(node);
      ensureVisible(node);
      // Rows are plain divs; focus the tree so arrow keys work right after a click.
      scrollerRef.current?.focus({ preventScroll: true });
    },
    [model, ensureVisible],
  );

  const handleToggle = useCallback(
    (node: TreeNode) => {
      if (!model) return;
      model.toggle(node);
      model.selectOnly(node);
    },
    [model],
  );

  const handleEditNext = useCallback(
    (node: TreeNode) => {
      if (!model) return;
      const index = model.viewRowOf(node);
      for (let i = index + 1; i < model.rowCount; i++) {
        const row = model.getRow(i);
        if (row instanceof TreeNode && !row.isContainer && row.parent?.type === 'object') {
          model.selectOnly(row);
          setEditing({ node: row, target: 'value' });
          ensureVisible(row);
          return;
        }
      }
      setEditing(null);
    },
    [model, ensureVisible],
  );

  const handleDragStart = useCallback((event: DragEvent, node: TreeNode) => {
    if (!model) return;
    event.stopPropagation();
    const nodes = model.isSelected(node) ? [...model.selection] : [node];
    if (nodes.includes(model.root)) {
      event.preventDefault();
      return;
    }
    dragNodes.current = nodes;
    setDragging(new Set(nodes.map((entry) => entry.id)));
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('application/x-json-studio', 'nodes');
    event.dataTransfer.setData('text/plain', nodes.map((entry) => stringifySync(entry.value, { indent: 2 })).join('\n'));
  }, [model]);

  const handleDragEnd = useCallback(() => {
    dragNodes.current = [];
    dropRef.current = null;
    setDragging(null);
    setDrop(null);
  }, []);

  // Clean up a pointer-driven drag if the view unmounts mid-gesture.
  useEffect(() => () => endTouchDrag.current?.(), []);

  /** Which row and drop zone lie under this viewport Y coordinate, or null when the drop is invalid. */
  const locateDrop = (clientY: number): { index: number; mode: DropMode } | null => {
    const element = scrollerRef.current;
    if (!model || !element || !dragNodes.current.length) return null;
    const y = clientY - element.getBoundingClientRect().top + element.scrollTop;
    const index = Math.floor(y / rowHeight);
    const row = model.getRow(index);
    if (!(row instanceof TreeNode)) return null;
    const within = (y - index * rowHeight) / rowHeight;
    let mode: DropMode = within < 0.3 ? 'before' : within > 0.7 ? 'after' : 'inside';
    if (mode === 'inside' && !row.isContainer) mode = within < 0.5 ? 'before' : 'after';
    const invalid = (mode !== 'inside' && !row.parent) || dragNodes.current.some((node) => model.isDescendantOf(row, node) || node === row);
    return invalid ? null : { index, mode };
  };

  const applyDrop = (state: { index: number; mode: DropMode }) => {
    if (!model) return;
    const target = model.getRow(state.index);
    const nodes = dragNodes.current;
    dragNodes.current = [];
    if (!(target instanceof TreeNode) || !nodes.length) return;
    model.history.beginBatch('Move');
    const moved: TreeNode[] = [];
    for (const node of nodes.slice().sort((a, b) => model.indexOf(b) - model.indexOf(a))) {
      if (model.isDescendantOf(target, node) || node === target) continue;
      const parent = state.mode === 'inside' ? target : target.parent;
      if (!parent) continue;
      const index = state.mode === 'inside' ? parent.childCount : model.indexOf(target) + (state.mode === 'after' ? 1 : 0);
      if (model.move(node, parent, index)) moved.push(node);
    }
    model.history.endBatch();
    if (moved.length) model.selectOnly(moved[0], moved);
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!model || event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    if (!dragNodes.current.length) {
      dropRef.current = null;
      setDrop(null);
      return;
    }
    const next = locateDrop(event.clientY);
    if (next) event.dataTransfer.dropEffect = 'move';
    dropRef.current = next;
    setDrop(next);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    const state = dropRef.current;
    dropRef.current = null;
    setDrop(null);
    setDragging(null);
    if (state) applyDrop(state);
    else dragNodes.current = [];
  };

  /** Touch/pen drag from a row's grip handle (HTML5 drag-and-drop does not work on touch screens). */
  const handleDragHandlePointerDown = useCallback(
    (event: ReactPointerEvent, node: TreeNode) => {
      if (!model || event.pointerType === 'mouse') return;
      event.stopPropagation();
      event.preventDefault();
      const nodes = model.isSelected(node) ? [...model.selection].filter((entry) => entry !== model.root) : [node];
      if (!nodes.length || node === model.root) return;
      endTouchDrag.current?.();
      dragNodes.current = nodes;
      setDragging(new Set(nodes.map((entry) => entry.id)));
      const pointerId = event.pointerId;
      let lastY = event.clientY;
      let scrollTimer: number | null = null;

      const update = (clientY: number) => {
        const next = locateDrop(clientY);
        dropRef.current = next;
        setDrop(next);
      };

      const autoScroll = () => {
        const element = scrollerRef.current;
        if (!element) return;
        const rect = element.getBoundingClientRect();
        const edge = 48;
        let delta = 0;
        if (lastY < rect.top + edge) delta = -Math.ceil((rect.top + edge - lastY) / 4);
        else if (lastY > rect.bottom - edge) delta = Math.ceil((lastY - (rect.bottom - edge)) / 4);
        if (delta === 0) return;
        const before = element.scrollTop;
        element.scrollTop = before + Math.max(-20, Math.min(20, delta));
        if (element.scrollTop !== before) update(lastY);
      };

      const onMove = (moveEvent: PointerEvent) => {
        if (moveEvent.pointerId !== pointerId) return;
        moveEvent.preventDefault();
        lastY = moveEvent.clientY;
        update(lastY);
        if (scrollTimer === null) scrollTimer = window.setInterval(autoScroll, 50);
      };

      const finish = (endEvent: { pointerId: number }, commit: boolean) => {
        if (endEvent.pointerId !== pointerId) return;
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
        if (scrollTimer !== null) window.clearInterval(scrollTimer);
        endTouchDrag.current = null;
        const state = dropRef.current;
        dropRef.current = null;
        setDragging(null);
        setDrop(null);
        if (commit && state) applyDrop(state);
        else dragNodes.current = [];
      };
      const onUp = (upEvent: PointerEvent) => finish(upEvent, true);
      const onCancel = (cancelEvent: PointerEvent) => finish(cancelEvent, false);

      endTouchDrag.current = () => finish({ pointerId }, false);
      window.addEventListener('pointermove', onMove, { passive: false });
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
    },
    // locateDrop/applyDrop read the current model and row height from this closure; a drag
    // never spans an edit, so capturing them once per gesture is safe.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [model, rowHeight],
  );

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!model || editing) return;
    if (matchShortcut(event, 'Mod+f')) {
      event.preventDefault();
      setSearchOpen(true);
      return;
    }
    const rows = model.rowCount;
    const nodeAt = (index: number): TreeNode | null => {
      const row = index >= 0 && index < rows ? model.getRow(index) : undefined;
      return row instanceof TreeNode ? row : null;
    };
    const from = model.focus ? model.viewRowOf(model.focus) : -1;
    const step = (delta: number): TreeNode | null => {
      if (from < 0) return nodeAt(0);
      let index = from;
      for (let guard = 0; guard < rows; guard++) {
        index += delta;
        if (index < 0) index = 0;
        if (index > rows - 1) index = rows - 1;
        const node = nodeAt(index);
        if (node) return node;
      }
      return null;
    };
    const select = (node: TreeNode | null, extend = false) => {
      if (!node) return;
      if (extend) model.selectRange(node);
      else model.selectOnly(node);
      ensureVisible(node);
    };
    const focus = model.focus;
    const selected = [...model.selection].filter((node) => node.parent);
    const nav = (key: string) => event.key === key && !event.altKey && !event.ctrlKey && !event.metaKey;

    if (nav('ArrowDown')) {
      event.preventDefault();
      select(step(1), event.shiftKey);
    } else if (nav('ArrowUp')) {
      event.preventDefault();
      select(step(-1), event.shiftKey);
    } else if (nav('PageDown')) {
      event.preventDefault();
      select(step(Math.max(1, Math.floor(virtual.viewportHeight / rowHeight) - 1)), event.shiftKey);
    } else if (nav('PageUp')) {
      event.preventDefault();
      select(step(-Math.max(1, Math.floor(virtual.viewportHeight / rowHeight) - 1)), event.shiftKey);
    } else if (nav('Home')) {
      event.preventDefault();
      select(nodeAt(0), event.shiftKey);
    } else if (nav('End')) {
      event.preventDefault();
      select(nodeAt(rows - 1), event.shiftKey);
    } else if (nav('ArrowRight')) {
      event.preventDefault();
      if (focus?.isContainer && !focus.expanded) model.expand(focus);
      else select(step(1));
    } else if (nav('ArrowLeft')) {
      event.preventDefault();
      if (focus?.isContainer && focus.expanded) model.collapse(focus);
      else if (focus?.parent) select(focus.parent);
    } else if (nav(' ')) {
      event.preventDefault();
      if (focus?.isContainer) model.toggle(focus);
    } else if (nav('Enter')) {
      event.preventDefault();
      if (focus) {
        if (focus.isContainer) model.toggle(focus);
        else startEdit(focus, 'value');
      }
    } else if (matchShortcut(event, 'F2')) {
      event.preventDefault();
      if (focus) startEdit(focus, focus.parent?.type === 'object' ? 'key' : 'value');
    } else if (matchShortcut(event, 'Delete') || matchShortcut(event, 'Backspace')) {
      event.preventDefault();
      model.remove(selected);
    } else if (matchShortcut(event, 'Mod+d')) {
      event.preventDefault();
      model.duplicate(selected);
    } else if (matchShortcut(event, 'Mod+c')) {
      event.preventDefault();
      void copyNodes(model, selected.length ? selected : [model.root]);
    } else if (matchShortcut(event, 'Mod+x')) {
      event.preventDefault();
      cutNodes(model, selected);
    } else if (matchShortcut(event, 'Mod+v')) {
      event.preventDefault();
      const target = focus ?? model.root;
      const where = target.isContainer && (target === model.root || target.expanded) ? 'inside' : 'after';
      void pasteNodes(model, target, where);
    } else if (matchShortcut(event, 'Mod+a')) {
      event.preventDefault();
      model.selectAll();
    } else if (matchShortcut(event, 'Alt+ArrowUp') || matchShortcut(event, 'Alt+ArrowDown')) {
      event.preventDefault();
      if (focus?.parent) {
        const parent = focus.parent;
        // Same-parent move indices refer to the list before removal: -1 moves up, +2 moves down.
        model.move(focus, parent, model.indexOf(focus) + (event.key === 'ArrowUp' ? -1 : 2));
        model.selectOnly(focus);
        ensureVisible(focus);
      }
    } else if (matchShortcut(event, 'Insert')) {
      event.preventDefault();
      const target = focus ?? model.root;
      const added = insertRelative(model, target, target === model.root ? 'inside' : 'after', defaultValueForType('string'));
      if (added) {
        model.selectOnly(added);
        setEditing({ node: added, target: 'value' });
        ensureVisible(added);
      }
    } else if (matchShortcut(event, 'Escape')) {
      model.clearSelection();
    }
  };

  const rootLabel = doc?.name ?? 'root';
  const start = virtual.start;
  const end = virtual.end;
  const rendered: Array<{ row: Row; index: number }> = [];
  if (model) {
    for (let index = start; index < end; index++) rendered.push({ row: model.getRow(index) as Row, index });
  }

  if (!model) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-fg-muted">
        <Spinner />
        <span className="ml-2">Preparing tree…</span>
      </div>
    );
  }

  const focusedId = model.focus?.id ?? -1;
  const readOnly = model.readOnly;

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      {searchOpen && (
        <TreeSearchBar
          model={model}
          docText={doc?.text ?? ''}
          docTreeDirty={!!doc?.treeDirty}
          onReveal={(node) => {
            const index = model.viewRowOf(node);
            if (index >= 0) {
              virtual.scrollToIndex(index, 'center');
              alignHorizontal(node.depth);
            }
          }}
          onClose={() => {
            setSearchOpen(false);
            model.setFilter(null);
            model.setMatches(new Set());
          }}
        />
      )}
      {readOnly && (
        <div className="flex items-center gap-2 border-b border-line bg-accent-soft px-4 py-1.5 text-xs text-accent">
          <FilterIcon className="h-3.5 w-3.5" />
          <span className="flex-1">Filtered view – only matches and their parents are shown. Editing is disabled.</span>
          <Button size="xs" variant="subtle" onClick={() => model.setFilter(null)}>
            Clear filter
          </Button>
        </div>
      )}
      {!searchOpen && (
        <div className="absolute right-4 top-3 z-10 flex items-center gap-1 rounded-lg border border-line bg-surface-2/90 p-0.5 shadow-soft backdrop-blur max-sm:static max-sm:mx-2 max-sm:my-1.5 max-sm:self-end">
          <Tip content="Expand all (up to 20,000 rows)">
            <button
              type="button"
              aria-label="Expand all"
              onClick={() => {
                const truncated = model.expandAll();
                if (truncated) toast.message('Expanded the first 20,000 rows', { description: 'Use the “Show more” rows to expand further.' });
              }}
              className="toolbar-btn flex h-7 w-7 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-surface-hover hover:text-fg"
            >
              <ChevronsDown className="h-3.5 w-3.5" />
            </button>
          </Tip>
          <Tip content="Collapse all">
            <button
              type="button"
              aria-label="Collapse all"
              onClick={() => model.collapseAll()}
              className="toolbar-btn flex h-7 w-7 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-surface-hover hover:text-fg"
            >
              <ChevronsUp className="h-3.5 w-3.5" />
            </button>
          </Tip>
          {!model.readOnly && (
            <Tip content={model.root.isArray ? 'Append item' : 'Add property'}>
              <button
                type="button"
                aria-label="Add root item"
                onClick={() => {
                  const node = insertRelative(model, model.root, 'inside', defaultValueForType('string'));
                  if (node) {
                    model.selectOnly(node);
                    setEditing({ node, target: 'value' });
                    ensureVisible(node);
                  }
                }}
                className="toolbar-btn flex h-7 w-7 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-surface-hover hover:text-fg"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </Tip>
          )}
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            className="toolbar-search flex h-7 items-center gap-2 rounded-md px-2 text-xs text-fg-muted transition-colors hover:bg-surface-hover hover:text-fg focus-ring"
          >
            <span className="sr-only">Search in document </span>
            <Search className="h-3.5 w-3.5" />
            <span className="hidden md:inline">Search</span>
            <span className="kbd hidden md:inline-flex">Ctrl F</span>
          </button>
        </div>
      )}
      <RowContextMenu items={contextNode ? buildNodeMenu(model, contextNode, naturalSort) : []}>
        <div
          ref={setScrollerRef}
          role="tree"
          tabIndex={0}
          aria-label="Document tree"
          aria-activedescendant={model.focus ? `node-${model.focus.id}` : undefined}
          className="min-h-0 flex-1 overflow-auto py-1 outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent/40"
          onScroll={virtual.onScroll}
          onKeyDown={handleKeyDown}
          onDragOver={handleDragOver}
          onDragLeave={(event) => {
            if (event.currentTarget === event.target) setDrop(null);
          }}
          onContextMenuCapture={(event) => {
            if (!(event.target as HTMLElement).closest('[role=treeitem]')) setContextNode(model.root);
          }}
          onDrop={handleDrop}
        >
        <div style={{ height: virtual.totalHeight, position: 'relative' }}>
          {rendered.map(({ row, index }) =>
            isNode(row) ? (
              <TreeRow
                key={row.id}
                model={model}
                node={row}
                index={index}
                rowHeight={rowHeight}
                depth={row.depth}
                selected={model.isSelected(row)}
                focused={row.id === focusedId}
                error={model.errors.get(row.id)}
                match={model.matches.has(row.id)}
                readOnly={readOnly}
                rootLabel={rootLabel}
                editing={editing?.node === row ? editing.target : null}
                dropMode={drop?.index === index ? drop.mode : null}
                dragging={dragging?.has(row.id) ?? false}
                naturalSort={naturalSort}
                onSelect={handleSelect}
                onToggle={handleToggle}
                onStartEdit={startEdit}
                onStartEditKey={(node) => startEdit(node, 'key')}
                onEndEdit={() => setEditing(null)}
                onEditNext={handleEditNext}
                onDragStart={handleDragStart}
                onDragEnd={handleDragEnd}
                onHandlePointerDown={handleDragHandlePointerDown}
                showActions={hoverId === row.id || model.isSelected(row) || pinnedMenuId === row.id}
                onHover={setHoverId}
                onMenuOpenChange={(nodeId, open) => setPinnedMenuId(open ? nodeId : null)}
                onContext={(node) => {
                  if (!model.isSelected(node)) model.selectOnly(node);
                  setContextNode(node);
                }}
              />
            ) : (
              <MoreRow key={`more-${row.node.id}`} index={index} rowHeight={rowHeight} depth={row.node.depth + 1} model={model} node={row.node} />
            ),
          )}
          {rowCount === 0 && (
            <div className="absolute inset-0 flex items-center justify-center text-sm text-fg-subtle">No matches in the document.</div>
          )}
        </div>
        </div>
      </RowContextMenu>
      {model.selection.size > 1 && (
        <div className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex justify-center">
          <div className="selection-bar pointer-events-auto flex animate-slide-up items-center gap-1 rounded-xl border border-line bg-surface-2/95 px-2 py-1.5 shadow-panel backdrop-blur">
            <span className="px-2 text-xs font-medium text-fg-muted tabular">{formatCount(model.selection.size)} selected</span>
            <Tip content="Copy">
              <Button size="icon-sm" variant="ghost" aria-label="Copy" onClick={() => void copyNodes(model, [...model.selection])}>
                <Copy />
              </Button>
            </Tip>
            <Tip content="Cut">
              <Button size="icon-sm" variant="ghost" aria-label="Cut" onClick={() => cutNodes(model, [...model.selection])}>
                <Scissors />
              </Button>
            </Tip>
            <Tip content="Duplicate">
              <Button size="icon-sm" variant="ghost" aria-label="Duplicate" onClick={() => model.duplicate([...model.selection])}>
                <CopyPlus />
              </Button>
            </Tip>
            <Tip content="Delete">
              <Button size="icon-sm" variant="ghost" className="hover:bg-err/10 hover:text-err" aria-label="Delete" onClick={() => model.remove(model.selection)}>
                <Trash2 />
              </Button>
            </Tip>
            <Tip content="Clear selection">
              <Button size="icon-sm" variant="ghost" aria-label="Clear selection" onClick={() => model.clearSelection()}>
                <X />
              </Button>
            </Tip>
          </div>
        </div>
      )}
    </div>
  );
}

function MoreRow({ index, rowHeight, depth, model, node }: { index: number; rowHeight: number; depth: number; model: TreeModel; node: TreeNode }) {
  const remaining = node.childCount - node.limit;
  return (
    <div className="tree-row" style={{ top: index * rowHeight, height: rowHeight }}>
      <div className="indent-guides pointer-events-none absolute inset-y-0 left-0" style={{ width: depth * 16 + 8 }} />
      <div className="relative flex h-full items-center gap-2 pl-2 text-xs" style={{ paddingLeft: depth * 16 + 8 }}>
        <button
          type="button"
          className="touch-chip rounded-md border border-line bg-surface-2 px-2 py-0.5 text-fg-muted transition-colors hover:border-line-strong hover:text-fg"
          onClick={() => model.showMore(node, Math.min(100, remaining))}
        >
          Show {Math.min(100, remaining)} more
        </button>
        <button
          type="button"
          className="touch-chip rounded-md px-2 py-0.5 text-fg-subtle transition-colors hover:bg-surface-hover hover:text-fg"
          onClick={() => {
            if (remaining > 50000) {
              toast(`Show all ${formatCount(remaining)} rows?`, {
                description: 'Rendering many rows can be slow.',
                action: { label: 'Show all', onClick: () => model.showMore(node, 'all') },
              });
            } else model.showMore(node, 'all');
          }}
        >
          Show all ({formatCount(remaining)})
        </button>
      </div>
    </div>
  );
}
