import { memo, useEffect, useRef, type DragEvent, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { ArrowDown, ArrowUp, Braces, Brackets, CopyPlus, EllipsisVertical, GripVertical, Hash, Minus, Plus, ToggleRight, Trash2, Type } from 'lucide-react';
import type { TreeNode } from '../../model/TreeNode';
import { defaultValueForType, type TreeModel } from '../../model/TreeModel';
import { copyNodes, cutNodes, insertItems, insertRelative, pasteNodes, sortItems, typeItems } from '../../model/treeActions';
import { toPathString, toPointer } from '../../lib/json/types';
import { copyText } from '../../lib/utils';
import { isRawNumber } from '../../lib/json/rawNumber';
import { ActionMenu, type MenuItem } from '../ui/Menu';import { Tip } from '../ui/Tooltip';
import { KeyEditor, ValueEditor } from './inlineEditors';

export const ROW_HEIGHT = 28;
/** Comfortable touch row height (44 px minimum tap target). */
export const TOUCH_ROW_HEIGHT = 44;
const LONG_PRESS_MS = 480;
const LONG_PRESS_SLOP = 10;

export interface TreeRowProps {
  model: TreeModel;
  node: TreeNode;
  index: number;
  rowHeight: number;
  depth: number;
  selected: boolean;
  focused: boolean;
  error: string | undefined;
  match: boolean;
  readOnly: boolean;
  rootLabel: string;
  editing: 'key' | 'value' | null;
  dropMode: 'before' | 'after' | 'inside' | null;
  dragging: boolean;
  naturalSort: boolean;
  onSelect: (node: TreeNode, event: MouseEvent) => void;
  onToggle: (node: TreeNode) => void;
  onStartEdit: (node: TreeNode, target: 'key' | 'value') => void;
  onStartEditKey: (node: TreeNode) => void;
  onEndEdit: () => void;
  onEditNext: (node: TreeNode) => void;
  onDragStart: (event: DragEvent, node: TreeNode) => void;
  onDragEnd: () => void;
  /** Touch/pen drag initiated from the row's grip handle. */
  onHandlePointerDown: (event: ReactPointerEvent, node: TreeNode) => void;
  showActions: boolean;
  onHover: (id: number | null) => void;
  onContext: (node: TreeNode) => void;
  onMenuOpenChange: (id: number, open: boolean) => void;
}

const typeIcon = (node: TreeNode) => {
  const className = 'h-3.5 w-3.5 shrink-0';
  switch (node.type) {
    case 'object':
      return <Braces className={`${className} text-[var(--j-bracket)]`} />;
    case 'array':
      return <Brackets className={`${className} text-[var(--info)]`} />;
    case 'string':
      return <Type className={`${className} text-[var(--j-string)]`} />;
    case 'number':
      return <Hash className={`${className} text-[var(--j-number)]`} />;
    case 'boolean':
      return <ToggleRight className={`${className} text-[var(--j-boolean)]`} />;
    default:
      return <Minus className={`${className} text-[var(--j-null)]`} />;
  }
};

function expandBelow(model: TreeModel, node: TreeNode): void {
  if (!node.expanded) model.expand(node);
  const stack: TreeNode[] = [node];
  let count = 0;
  while (stack.length && count < 20000) {
    const current = stack.pop() as TreeNode;
    if (!current.isContainer) continue;
    if (!current.expanded) model.expand(current);
    const shown = Math.min(current.limit, current.childCount);
    count += shown;
    for (let i = 0; i < shown; i++) stack.push(model.getChild(current, i));
  }
  model.selectOnly(node);
}

function collapseBelow(model: TreeModel, node: TreeNode): void {
  const stack: TreeNode[] = [node];
  while (stack.length) {
    const current = stack.pop() as TreeNode;
    if (!current.expanded || !current.children) continue;
    model.collapse(current);
    for (const child of current.children) if (child) stack.push(child);
  }
  model.selectOnly(node);
}

export function buildNodeMenu(model: TreeModel, node: TreeNode, naturalSort: boolean, onRename?: (node: TreeNode) => void): MenuItem[] {
  const isRoot = node === model.root;
  const container = node.isContainer;
  const items: MenuItem[] = [];
  if (container) {
    items.push({
      type: 'sub',
      label: node.isArray ? 'Append item' : 'Add property',
      icon: <Plus />,
      items: insertItems(model, node, 'inside', ''),
    });
  }
  if (!isRoot) {
    const parent = node.parent;
    const siblingIndex = parent ? model.indexOf(node) : -1;
    const move = (delta: -1 | 2) => {
      if (!parent) return;
      // Same-parent move indices refer to the list before removal: -1 moves up, +2 moves down.
      model.move(node, parent, siblingIndex + delta);
      model.selectOnly(node);
    };
    items.push(
      { type: 'sub', label: 'Insert before', items: insertItems(model, node, 'before', 'before') },
      { type: 'sub', label: 'Insert after', items: insertItems(model, node, 'after', 'after') },
      { type: 'separator' },
      { label: 'Move up', icon: <ArrowUp />, disabled: !parent || siblingIndex <= 0, onSelect: () => move(-1) },
      { label: 'Move down', icon: <ArrowDown />, disabled: !parent || siblingIndex >= (parent?.childCount ?? 0) - 1, onSelect: () => move(2) },
      { type: 'separator' },
      { label: 'Duplicate', shortcut: 'Mod+D', onSelect: () => model.duplicate([node]) },
      { label: 'Copy', shortcut: 'Mod+C', onSelect: () => void copyNodes(model, [node]) },
      { label: 'Cut', shortcut: 'Mod+X', onSelect: () => cutNodes(model, [node]) },
      { label: 'Paste before', onSelect: () => void pasteNodes(model, node, 'before') },
      { label: 'Paste after', shortcut: 'Mod+V', onSelect: () => void pasteNodes(model, node, 'after') },
    );
  } else {
    items.push({ label: 'Copy', shortcut: 'Mod+C', onSelect: () => void copyNodes(model, [node]) });
  }
  if (container) items.push({ label: 'Paste inside', onSelect: () => void pasteNodes(model, node, 'inside') });
  if (!isRoot) items.push({ label: 'Replace with clipboard', onSelect: () => void pasteNodes(model, node, 'replace') });
  items.push({ type: 'separator' });
  if (container) {
    items.push(
      { type: 'sub', label: 'Sort', items: sortItems(model, node, naturalSort) },
      { label: 'Expand all below', onSelect: () => expandBelow(model, node) },
      { label: 'Collapse all below', onSelect: () => collapseBelow(model, node) },
    );
  }
  items.push({ type: 'sub', label: 'Type', items: typeItems(model, node) });
  if (node.parent?.type === 'object') items.push({ label: 'Rename key', shortcut: 'F2', onSelect: () => (onRename ? onRename(node) : model.selectOnly(node)) });
  items.push(
    { type: 'separator' },
    { label: 'Copy JSONPath', onSelect: () => void copyText(toPathString(model.pathOf(node))) },
    { label: 'Copy JSON Pointer', onSelect: () => void copyText(toPointer(model.pathOf(node))) },
  );
  if (!isRoot) {
    items.push({ type: 'separator' }, { label: 'Remove', shortcut: 'Del', danger: true, onSelect: () => model.remove([node]) });
  }
  return items;
}

function ValueDisplay({ node }: { node: TreeNode }) {
  switch (node.type) {
    case 'object':
    case 'array': {
      const open = node.isArray ? '[' : '{';
      const close = node.isArray ? ']' : '}';
      const unit = node.isArray ? 'item' : 'key';
      return (
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="j-bracket font-semibold">{open}</span>
          {!node.expanded && <span className="j-bracket">…{close}</span>}
          <span className="rounded bg-surface-3 px-1.5 text-[11px] leading-4 text-fg-muted tabular">
            {node.childCount} {unit}
            {node.childCount === 1 ? '' : 's'}
          </span>
        </span>
      );
    }
    case 'string': {
      const text = node.value as string;
      if (text.length === 0) return <span className="j-string italic opacity-60">""</span>;
      const long = text.length > 80 || /\n/.test(text);
      return (
        <span className="j-string truncate" title={long ? text : undefined}>
          {text.replace(/\n/g, ' ⏎ ')}
        </span>
      );
    }
    case 'number':
      return <span className="j-number tabular">{isRawNumber(node.value) ? node.value.raw : String(node.value)}</span>;
    case 'boolean':
      return <span className="j-boolean">{node.value ? 'true' : 'false'}</span>;
    default:
      return <span className="j-null italic">null</span>;
  }
}

function Caret() {
  return (
    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 4l4 4-4 4" />
    </svg>
  );
}

export const TreeRow = memo(function TreeRow(props: TreeRowProps) {
  const { model, node, depth, rowHeight, selected, focused, error, match, readOnly, rootLabel, editing, dropMode, dragging } = props;
  const isRoot = node.parent === null;
  const isObjectKey = node.parent?.type === 'object';
  const container = node.isContainer;
  const iconButton = 'row-action rounded p-0.5 text-fg-subtle hover:bg-surface-3 hover:text-fg [&>svg]:h-3.5 [&>svg]:w-3.5';
  const pressTimer = useRef<number | null>(null);
  const pressStart = useRef<{ x: number; y: number } | null>(null);
  const suppressClick = useRef(false);
  const lastPointerType = useRef('mouse');
  // Deep rows keep enough room for indentation, key/value content and row actions; the tree
  // pane scrolls horizontally when the widest rendered row exceeds the viewport.
  const minRowWidth = depth > 6 ? depth * 16 + 8 + (rowHeight >= TOUCH_ROW_HEIGHT ? 390 : 350) : undefined;

  const cancelLongPress = () => {
    if (pressTimer.current !== null) {
      window.clearTimeout(pressTimer.current);
      pressTimer.current = null;
    }
    pressStart.current = null;
  };

  useEffect(
    () => () => {
      if (pressTimer.current !== null) window.clearTimeout(pressTimer.current);
    },
    [],
  );

  return (
    <div
      id={`node-${node.id}`}
      role="treeitem"
      aria-level={depth + 1}
      aria-expanded={container ? node.expanded : undefined}
      aria-selected={selected}
      tabIndex={-1}
      className={`tree-row group ${selected ? 'is-selected' : ''} ${focused ? 'is-focused' : ''} ${
        dropMode === 'before' ? 'is-drop-before' : ''
      } ${dropMode === 'after' ? 'is-drop-after' : ''} ${dropMode === 'inside' ? 'is-drop-inside' : ''} ${
        dragging ? 'is-dragging' : ''
      } ${editing ? 'is-editing' : ''}`}
      style={{ top: props.index * rowHeight, height: rowHeight, minWidth: minRowWidth }}
      draggable={!readOnly && !editing}
      data-node-id={node.id}
      onClick={(event) => {
        if (suppressClick.current) {
          // The click synthesized after a long-press must not also toggle selection/edit.
          suppressClick.current = false;
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        props.onSelect(node, event);
      }}
      onMouseEnter={() => props.onHover(node.id)}
      onMouseLeave={() => {
        props.onHover(null);
        cancelLongPress();
      }}
      onContextMenu={(event) => {
        props.onContext(node);
        // Native long-press context menus on touch are replaced by our timer-driven one.
        if (lastPointerType.current === 'touch') event.preventDefault();
      }}
      onPointerDown={(event) => {
        lastPointerType.current = event.pointerType || 'mouse';
        if (event.pointerType !== 'touch' || readOnly || editing) return;
        const target = event.target as HTMLElement;
        if (target.closest('button, input, textarea, [role=menu]')) return;
        suppressClick.current = false;
        const { clientX, clientY } = event;
        // React clears currentTarget after the handler returns, so grab the row element now.
        const element = event.currentTarget as HTMLElement;
        pressStart.current = { x: clientX, y: clientY };
        pressTimer.current = window.setTimeout(() => {
          pressTimer.current = null;
          pressStart.current = null;
          suppressClick.current = true;
          window.setTimeout(() => {
            suppressClick.current = false;
          }, 700);
          navigator.vibrate?.(8);
          props.onContext(node);
          element.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX, clientY }));
        }, LONG_PRESS_MS);
      }}
      onPointerMove={(event) => {
        const start = pressStart.current;
        if (! start) return;
        if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > LONG_PRESS_SLOP) cancelLongPress();
      }}
      onPointerUp={cancelLongPress}
      onPointerCancel={cancelLongPress}
      onDoubleClick={(event) => {
        event.stopPropagation();
        if (readOnly) return;
        const target = (event.target as HTMLElement).dataset.editTarget === 'key' && isObjectKey ? 'key' : 'value';
        props.onStartEdit(node, target);
      }}
      onDragStart={(event) => props.onDragStart(event, node)}
      onDragEnd={props.onDragEnd}
    >
        <div className="indent-guides pointer-events-none absolute inset-y-0 left-0" style={{ width: depth * 16 + 8 }} />
        <div
          className="relative flex h-full min-w-0 flex-1 items-center gap-1 pr-2 font-mono text-[13px]"
          style={{ paddingLeft: depth * 16 + 8 }}
        >
          {container ? (
            <button
              type="button"
              tabIndex={-1}
              onClick={(event) => {
                event.stopPropagation();
                props.onToggle(node);
              }}
              onDoubleClick={(event) => event.stopPropagation()}
              aria-label={node.expanded ? 'Collapse' : 'Expand'}
              className={`tree-caret flex h-4 w-4 shrink-0 items-center justify-center rounded text-fg-subtle transition-transform duration-150 hover:bg-surface-3 hover:text-fg ${
                node.expanded ? 'rotate-90' : ''
              }`}
            >
              <Caret />
            </button>
          ) : (
            <span className={`tree-caret ${rowHeight >= TOUCH_ROW_HEIGHT ? 'w-6' : 'w-4'} shrink-0`} />
          )}
          <span className="flex w-4 shrink-0 items-center justify-center">{typeIcon(node)}</span>
          {isRoot ? (
            <span className="shrink-0 text-fg-muted">{rootLabel}</span>
          ) : isObjectKey ? (
            editing === 'key' ? (
              <KeyEditor model={model} node={node} onDone={props.onEndEdit} />
            ) : (
              <span data-edit-target="key" className={`max-w-[40%] shrink-0 cursor-text truncate text-fg ${match ? 'j-match' : ''}`}>
                {String(node.key)}
              </span>
            )
          ) : (
            <span className="shrink-0 text-fg-subtle tabular">{String(node.key)}</span>
          )}
          {!isRoot && <span className="shrink-0 text-fg-subtle">:</span>}
          {error && (
            <Tip content={error} side="top">
              <span className="flex h-4 w-4 shrink-0 items-center justify-center text-err" aria-label="Schema error">
                ⚠
              </span>
            </Tip>
          )}
          <span className={`min-w-0 flex-1 ${editing === 'value' ? 'flex items-center' : ''}`}>
            {editing === 'value' && !container ? (
              <ValueEditor model={model} node={node} onDone={props.onEndEdit} onNext={props.onEditNext} />
            ) : (
              <span className={`inline-block max-w-full truncate align-middle ${match ? 'j-match' : ''}`}>
                <ValueDisplay node={node} />
              </span>
            )}
          </span>
          {!readOnly && !editing && props.showActions && (
            <span className="row-actions relative z-10 flex shrink-0 items-center gap-0.5" onClick={(event) => event.stopPropagation()}>
              <button
                type="button"
                className={`${iconButton} drag-handle cursor-grab touch-none active:cursor-grabbing`}
                title="Drag to move"
                aria-label="Drag to move"
                draggable
                onPointerDown={(event) => props.onHandlePointerDown(event, node)}
                onDoubleClick={(event) => event.stopPropagation()}
              >
                <GripVertical />
              </button>
              {container && (
                <button
                  type="button"
                  className={iconButton}
                  title={node.isArray ? 'Append item' : 'Add property'}
                  aria-label="Add"
                  onClick={() => {
                    const added = insertRelative(model, node, 'inside', defaultValueForType('string'));
                    if (added) model.selectOnly(added);
                  }}
                >
                  <Plus />
                </button>
              )}
              {!isRoot && (
                <button type="button" className={iconButton} title="Duplicate" aria-label="Duplicate" onClick={() => model.duplicate([node])}>
                  <CopyPlus />
                </button>
              )}
              {!isRoot && (
                <button type="button" className={iconButton} title="Remove" aria-label="Remove" onClick={() => model.remove([node])}>
                  <Trash2 />
                </button>
              )}
              <ActionMenu
                align="end"
                items={buildNodeMenu(model, node, props.naturalSort, props.onStartEditKey)}
                onOpenChange={(open) => props.onMenuOpenChange(node.id, open)}
                trigger={
                  <button type="button" className={iconButton} aria-label="More actions">
                    <EllipsisVertical />
                  </button>
                }
              />
            </span>
          )}
        </div>
      </div>
  );
});
