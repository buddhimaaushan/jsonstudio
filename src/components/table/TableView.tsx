import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, Columns3, CopyPlus, ChevronRight, Plus, Trash2 } from 'lucide-react';
import type { TreeNode } from '../../model/TreeNode';
import type { TreeModel } from '../../model/TreeModel';
import { useAppStore } from '../../store/app';
import { useTreeModel } from '../../model/useTreeModel';
import { useVirtualRows } from '../../hooks/useVirtualRows';
import { formatCount, formatNumber } from '../../lib/utils';
import { Spinner, EmptyState, Toggle } from '../ui/Controls';
import { Button } from '../ui/Button';
import { Tip } from '../ui/Tooltip';
import { Filter as FilterIcon } from 'lucide-react';
import { parseNumericText } from '../../lib/numbers';
import { compareDecimalText, isJsonNumberText, isRawNumber } from '../../lib/json/rawNumber';

/** Display text of a primitive token; cloned RawNumber objects have no toString(). */
function tokenText(value: unknown): string {
  return isRawNumber(value) ? value.raw : String(value);
}
import { toast } from 'sonner';
import { LIMITS } from '../../lib/limits';

const ROW_HEIGHT = 34;
const KEY_COLUMN = '(key)';
const VALUE_COLUMN = '(value)';
const SCAN_LIMIT = LIMITS.tableScanRows;
const SORT_LIMIT = LIMITS.tableSortRows;
/** Chunk size for the opt-in full-table column scan so the UI stays responsive. */
const FULL_SCAN_CHUNK = 10_000;

function childValue(model: TreeModel, node: TreeNode, index: number): unknown {
  if (node.isArray) return (node.value as unknown[])[index];
  return (node.value as Record<string, unknown>)[model.objectKeys(node)[index]];
}

function isAttached(model: TreeModel, node: TreeNode): boolean {
  for (let current: TreeNode | null = node; current; current = current.parent) if (current === model.root) return true;
  return false;
}

export function TableView({ docId }: { docId: string }) {
  const doc = useAppStore((state) => state.docs.find((entry) => entry.id === docId));
  const model = useTreeModel(doc);
  const version = model?.version ?? 0;
  const [trail, setTrail] = useState<TreeNode[]>([]);
  const [sort, setSort] = useState<{ column: string; direction: 'asc' | 'desc' } | null>(null);
  const [editing, setEditing] = useState<{ row: number; column: string } | null>(null);
  /** Result of an explicit “scan all rows” pass, tied to the root + model version it was computed for. */
  const [fullScan, setFullScan] = useState<{ rootId: number; version: number; keys: string[]; sawPrimitive: boolean } | null>(null);
  const [scanProgress, setScanProgress] = useState<number | null>(null);
  const scanToken = useRef(0);
  const trailRef = useRef<HTMLDivElement>(null);

  // Keep the newest breadcrumb visible when drilling deeply; the trail scrolls horizontally.
  useEffect(() => {
    const element = trailRef.current;
    if (element) element.scrollLeft = element.scrollWidth;
  }, [trail]);

  const root = trail.length && model ? (trail[trail.length - 1] as TreeNode) : (model?.root ?? null);

  useEffect(() => {
    if (model && root && !isAttached(model, root)) setTrail([]);
  }, [model, root, version]);

  // Any edit or navigation invalidates an in-flight or completed full scan.
  useEffect(() => {
    scanToken.current++;
    setScanProgress(null);
    setFullScan(null);
  }, [model, root, version]);

  const baseData = useMemo(() => {
    if (!model || !root || !root.isContainer) return null;
    const count = root.childCount;
    const keys = new Set<string>();
    let sawObject = false;
    let sawPrimitive = false;
    const scan = Math.min(count, SCAN_LIMIT);
    for (let index = 0; index < scan; index++) {
      const value = childValue(model, root, index);
      if (value && typeof value === 'object' && !Array.isArray(value) && !isRawNumber(value)) {
        sawObject = true;
        for (const key of Object.keys(value as Record<string, unknown>)) keys.add(key);
      } else sawPrimitive = true;
    }
    return { keys, sawObject, sawPrimitive, count };
  }, [model, root, version]);

  const scanned = root && fullScan && fullScan.rootId === root.id && fullScan.version === version ? fullScan : null;

  const data = useMemo(() => {
    if (!model || !root || !baseData) return null;
    const columns: string[] = [];
    if (root.type === 'object') columns.push(KEY_COLUMN);
    const keys = new Set(baseData.keys);
    if (scanned) for (const key of scanned.keys) keys.add(key);
    if (baseData.sawObject || (scanned && keys.size > 0)) columns.push(...keys);
    if (baseData.sawPrimitive || scanned?.sawPrimitive || columns.length === 0) columns.push(VALUE_COLUMN);
    return { columns, count: baseData.count };
  }, [model, root, baseData, scanned]);

  const runFullScan = async () => {
    if (!model || !root || !root.isContainer) return;
    const count = root.childCount;
    if (count > SORT_LIMIT) {
      toast.error('Too many rows to scan every row', { description: `Scanning all columns is limited to ${formatCount(SORT_LIMIT)} rows.` });
      return;
    }
    const token = ++scanToken.current;
    const keys = new Set(baseData?.keys ?? []);
    let sawPrimitive = baseData?.sawPrimitive ?? false;
    setScanProgress(0);
    let index = SCAN_LIMIT;
    while (index < count) {
      const end = Math.min(count, index + FULL_SCAN_CHUNK);
      for (; index < end; index++) {
        const value = childValue(model, root, index);
        if (value && typeof value === 'object' && !Array.isArray(value) && !isRawNumber(value)) {
          for (const key of Object.keys(value as Record<string, unknown>)) keys.add(key);
        } else sawPrimitive = true;
      }
      if (token !== scanToken.current) return;
      setScanProgress(index / count);
      if (index < count) await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    if (token !== scanToken.current) return;
    setFullScan({ rootId: root.id, version, keys: [...keys], sawPrimitive });
    setScanProgress(null);
  };

  const order = useMemo(() => {
    const count = data?.count ?? 0;
    const indices = Array.from({ length: count }, (_, index) => index);
    if (!sort || !model || !root || !data || count > SORT_LIMIT) return indices;
    const column = sort.column;
    const token = (index: number): string => {
      if (column === KEY_COLUMN) {
        const child = model.getChild(root, index);
        return String(child.key ?? '');
      }
      const value = childValue(model, root, index);
      if (column === VALUE_COLUMN) return value === null || (typeof value === 'object' && !isRawNumber(value)) ? '' : tokenText(value);
      if (!value || typeof value !== 'object' || Array.isArray(value) || isRawNumber(value)) return '';
      const cell = (value as Record<string, unknown>)[column];
      return cell === null || (typeof cell === 'object' && !isRawNumber(cell)) ? '' : tokenText(cell);
    };
    // Numeric columns are detected and ordered with exact decimal comparison, so
    // high-precision decimals differing past 16 digits still sort correctly.
    const numeric = indices.every((index) => {
      const text = token(index);
      return text === '' || isJsonNumberText(text);
    });
    indices.sort((a, b) => {
      const left = token(a);
      const right = token(b);
      if (left === right) return 0;
      const compared = numeric ? (compareDecimalText(left || '0', right || '0') ?? 0) : left.localeCompare(right);
      return sort.direction === 'asc' ? compared : -compared;
    });
    return indices;
  }, [sort, data, model, root, version]);

  const virtual = useVirtualRows(order.length, ROW_HEIGHT, 8, 36);

  if (!model) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-fg-muted">
        <Spinner />
        <span className="ml-2">Preparing table…</span>
      </div>
    );
  }
  if (!root) return null;

  if (!root.isContainer) {
    return (
      <EmptyState icon={<ChevronRight />} title="This value is not a table" description="Tables show the children of an object or an array. Open an object or array to display it as a table.">
        <Button size="sm" variant="primary" onClick={() => setTrail([])}>
          Back to root
        </Button>
      </EmptyState>
    );
  }

  const columns = data?.columns ?? [];
  const drill = (node: TreeNode) => setTrail((current) => [...current, node]);
  const addRow = () => {
    const objectish = columns.some((column) => column !== KEY_COLUMN && column !== VALUE_COLUMN);
    const node = model.insert(root, root.childCount, objectish ? {} : '', root.type === 'object' ? 'newKey' : undefined);
    if (node) {
      model.selectOnly(node);
      const index = root.childCount - 1;
      virtual.scrollToIndex(index, 'center');
      // Adding a property should immediately let the user name it. For array
      // items there is no key cell, so start without an inline editor.
      setEditing(root.type === 'object' ? { row: index, column: KEY_COLUMN } : null);
    }
  };

  const applyOrder = () => {
    if (!sort) return;
    if (model.reorder(root, order)) {
      setSort(null);
      toast.success('Row order saved');
    }
  };

  const header = (
    <div className="sticky top-0 z-10 flex border-b border-line-strong bg-surface-2/95 backdrop-blur">
      {columns.map((column) => {
        const active = sort?.column === column;
        return (
          <button
            key={column}
            type="button"
            onClick={() => setSort(active ? null : { column, direction: 'asc' })}
            onDoubleClick={() => active && setSort({ column, direction: sort?.direction === 'asc' ? 'desc' : 'asc' })}
            className={`flex h-9 min-w-[140px] flex-1 items-center gap-1.5 border-r border-line px-3 text-left text-xs font-semibold text-fg-muted transition-colors hover:bg-surface-hover hover:text-fg focus-ring ${
              active ? 'text-accent' : ''
            }`}
            title={active ? 'View sort — click the header to unsort, double-click to reverse' : 'Sort this view (use “Apply order” to save it)'}
          >
            <span className="truncate">{column === KEY_COLUMN ? '(key)' : column === VALUE_COLUMN ? '(value)' : column}</span>
            {active ? sort?.direction === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" /> : <ArrowUpDown className="h-3 w-3 opacity-40" />}
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="flex h-full min-w-0 min-h-0 flex-col">
      {model.readOnly && (
        <div className="flex shrink-0 items-center gap-2 border-b border-line bg-accent-soft px-3 py-1.5 text-xs text-accent">
          <FilterIcon className="h-3.5 w-3.5" />
          <span className="flex-1">A tree filter is active, so this table is read-only.</span>
          <Button size="xs" variant="subtle" onClick={() => model.setFilter(null)}>
            Clear filter
          </Button>
        </div>
      )}
      <div className="flex min-w-0 items-center gap-2 border-b border-line px-3 py-1.5 text-xs">
        <nav ref={trailRef} aria-label="Table path" className="scrollbar-none flex min-w-0 flex-1 items-center gap-1 overflow-x-auto whitespace-nowrap">
          <button type="button" className="shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 text-fg-muted hover:bg-surface-hover hover:text-fg" onClick={() => setTrail([])}>
            {doc?.name ?? 'root'}
          </button>
          {trail.map((node, index) => (
            <span key={node.id} className="flex shrink-0 items-center gap-1">
              <ChevronRight className="h-3 w-3 shrink-0 text-fg-subtle" />
              <button type="button" className="shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 text-fg-muted hover:bg-surface-hover hover:text-fg" onClick={() => setTrail(trail.slice(0, index + 1))}>
                {String(node.key)}
              </button>
            </span>
          ))}
        </nav>
        <span className="ml-auto flex shrink-0 items-center gap-2 text-fg-subtle tabular">
          {sort && <span className="rounded bg-accent-soft px-1.5 py-0.5 text-accent">view sort</span>}
          {sort && (
            <Button size="xs" variant="subtle" onClick={applyOrder}>
              Apply order
            </Button>
          )}
          <span className="hidden sm:inline">
            {formatNumber(order.length)} rows · {columns.length} columns
          </span>
          {root.childCount > SCAN_LIMIT && !scanned && scanProgress === null && (
            <span className="flex items-center gap-1.5 text-warn">
              <span className="hidden md:inline">· columns from first {formatCount(SCAN_LIMIT)} rows</span>
              <Button size="xs" variant="subtle" icon={<Columns3 />} onClick={() => void runFullScan()} title="Scan every row to discover columns that appear later in the data">
                Scan all columns
              </Button>
            </span>
          )}
          {scanProgress !== null && (
            <span className="flex items-center gap-1.5 text-accent tabular">
              <Spinner className="h-3 w-3" />
              Scanning columns… {Math.round(scanProgress * 100)}%
              <button type="button" className="rounded px-1 text-fg-subtle hover:bg-surface-hover hover:text-fg" onClick={() => { scanToken.current++; setScanProgress(null); }}>
                cancel
              </button>
            </span>
          )}
          {scanned && root.childCount > SCAN_LIMIT && <span className="text-ok">· columns scanned from all {formatNumber(root.childCount)} rows</span>}
        </span>
      </div>
      <div ref={virtual.ref} className="min-h-0 min-w-0 flex-1 overflow-auto" onScroll={virtual.onScroll}>
        <div className="min-w-max">
          {header}
          <div className="relative" style={{ height: virtual.totalHeight }}>
            {order.length === 0 && (
              <div className="absolute inset-x-0 top-4 flex justify-center">
                <Button size="sm" variant="subtle" icon={<Plus />} onClick={addRow}>
                  Add {root.isArray ? 'item' : 'property'}
                </Button>
              </div>
            )}
          {Array.from({ length: Math.max(0, virtual.end - virtual.start) }, (_, offset) => {
            const index = virtual.start + offset;
            const childIndex = order[index];
            const child = model.getChild(root, childIndex);
            return (
              <div
                key={child.id}
                className="group absolute inset-x-0 flex border-b border-line hover:bg-surface-hover"
                style={{ top: index * ROW_HEIGHT, height: ROW_HEIGHT }}
              >
                {columns.map((column) => (
                  <TableCell
                    key={column}
                    model={model}
                    child={child}
                    column={column}
                    editing={editing?.row === index && editing.column === column}
                    onStartEdit={() => setEditing({ row: index, column })}
                    onEndEdit={() => setEditing(null)}
                    onDrill={drill}
                  />
                ))}
                <span className="table-row-actions absolute right-0 top-0 flex h-full w-28 items-center justify-end gap-0.5 bg-gradient-to-l from-surface via-surface/90 to-transparent pr-2 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                  <Tip content="Move up">
                    <button type="button" className="inline-flex h-6 w-6 items-center justify-center rounded text-fg-subtle hover:bg-surface-3 hover:text-fg focus-ring disabled:opacity-30" disabled={childIndex === 0} onClick={() => model.move(child, root, childIndex - 1)} aria-label="Move up">
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                  </Tip>
                  <Tip content="Move down">
                    <button type="button" className="inline-flex h-6 w-6 items-center justify-center rounded text-fg-subtle hover:bg-surface-3 hover:text-fg focus-ring disabled:opacity-30" disabled={childIndex === root.childCount - 1} onClick={() => model.move(child, root, childIndex + 2)} aria-label="Move down">
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                  </Tip>
                  <Tip content="Duplicate">
                    <button type="button" className="inline-flex h-6 w-6 items-center justify-center rounded text-fg-subtle hover:bg-surface-3 hover:text-fg focus-ring" onClick={() => model.duplicate([child])} aria-label="Duplicate">
                      <CopyPlus className="h-3.5 w-3.5" />
                    </button>
                  </Tip>
                  <Tip content="Remove row">
                    <button type="button" className="inline-flex h-6 w-6 items-center justify-center rounded text-fg-subtle hover:bg-err/10 hover:text-err focus-ring" onClick={() => model.remove([child])} aria-label="Remove">
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </Tip>
                </span>
              </div>
            );
          })}
          </div>
        </div>
      </div>
      <div className="flex items-center gap-2 border-t border-line px-3 py-1.5">
        <Button size="xs" variant="subtle" icon={<Plus />} onClick={addRow}>
          Add {root.isArray ? 'item' : 'property'}
        </Button>
        {root.childCount > 0 && <span className="min-w-0 flex-1 truncate text-[11px] text-fg-subtle">Click a cell to edit · click a nested value to open it</span>}
      </div>
    </div>
  );
}

function CellValue({ value, onDrill, drillLabel }: { value: unknown; onDrill?: () => void; drillLabel?: string }) {
  if (value === null) return <span className="j-null italic">null</span>;
  if (isRawNumber(value)) return <span className="j-number tabular">{value.raw}</span>;
  if (typeof value === 'object') {
    const count = Array.isArray(value) ? value.length : Object.keys(value as object).length;
    return (
      <button
        type="button"
        onClick={onDrill}
        aria-label={drillLabel ? `Open ${drillLabel}` : 'Open nested value'}
        className="inline-flex min-h-6 items-center gap-1 rounded-md bg-accent-soft px-1.5 py-0.5 text-[12px] text-accent hover:bg-accent-soft-strong focus-ring"
      >
        <span className="j-bracket">{Array.isArray(value) ? '[' : '{'}</span>
        <span className="tabular">{formatCount(count)}</span>
        <span className="j-bracket">{Array.isArray(value) ? ']' : '}'}</span>
      </button>
    );
  }
  if (typeof value === 'string') return <span className="j-string truncate">{value === '' ? <span className="italic opacity-50">""</span> : value}</span>;
  if (typeof value === 'number' || typeof value === 'bigint') return <span className="j-number tabular">{String(value)}</span>;
  if (typeof value === 'boolean') return <span className="j-boolean">{String(value)}</span>;
  return <span className="text-fg-subtle">–</span>;
}

function CellEditor({ model, node, onDone }: { model: TreeModel; node: TreeNode; onDone: () => void }) {
  const [text, setText] = useState(node.type === 'string' ? (node.value as string) : tokenText(node.value));
  const [invalid, setInvalid] = useState(false);
  const commit = () => {
    if (node.type === 'number') {
      const parsed = parseNumericText(text);
      if (parsed === null) {
        setInvalid(true);
        return;
      }
      if (parsed !== node.value) model.setValue(node, parsed);
    } else if (text !== node.value) model.setValue(node, text);
    onDone();
  };
  if (node.type === 'boolean') {
    return (
      <span className="flex items-center gap-2">
        <Toggle checked={node.value as boolean} onChange={(checked) => model.setValue(node, checked)} label="boolean" />
        <button type="button" className="text-[11px] text-fg-subtle hover:text-fg" onClick={onDone}>
          done
        </button>
      </span>
    );
  }
  return (
    <input
      autoFocus
      aria-label="Cell value"
      value={text}
      onChange={(event) => {
        setText(event.target.value);
        setInvalid(false);
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Enter' || event.key === 'Escape') commit();
        if (event.key === 'Tab') {
          event.preventDefault();
          commit();
        }
      }}
      onBlur={commit}
      className={`h-7 w-full rounded-md border bg-bg px-2 font-mono text-[13px] text-fg outline-none ring-2 ${
        invalid ? 'border-err ring-err/30' : 'border-accent ring-accent/30'
      }`}
      spellCheck={false}
    />
  );
}

function TableCell({
  model,
  child,
  column,
  editing,
  onStartEdit,
  onEndEdit,
  onDrill,
}: {
  model: TreeModel;
  child: TreeNode;
  column: string;
  editing: boolean;
  onStartEdit: () => void;
  onEndEdit: () => void;
  onDrill: (node: TreeNode) => void;
}) {
  let content: ReactNode;
  let node: TreeNode | null = null;
  if (column === KEY_COLUMN) {
    content = editing ? (
      <input
        autoFocus
        aria-label="Property name"
        defaultValue={String(child.key)}
        onBlur={(event) => {
          model.renameKey(child, event.target.value.trim() || String(child.key));
          onEndEdit();
        }}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === 'Enter' || event.key === 'Escape') (event.target as HTMLInputElement).blur();
        }}
        className="h-7 w-full rounded-md border border-accent bg-bg px-2 text-[13px] outline-none ring-2 ring-accent/30"
      />
    ) : (
      <span className="truncate font-medium text-fg">{String(child.key)}</span>
    );
  } else if (column === VALUE_COLUMN) {
    node = child;
    content = editing ? (
      <CellEditor model={model} node={child} onDone={onEndEdit} />
    ) : (
      <CellValue
        value={child.value}
        onDrill={child.isContainer ? () => onDrill(child) : undefined}
        drillLabel={String(child.key)}
      />
    );
  } else if (child.type === 'object') {
    const index = model.indexOfKey(child, column);
    if (index < 0) {
      content = (
        <button
          type="button"
          className="inline-flex h-6 w-6 items-center justify-center rounded text-fg-subtle opacity-0 hover:bg-surface-3 hover:text-accent group-hover:opacity-100 focus-visible:opacity-100 focus-ring"
          onClick={() => model.insert(child, child.childCount, '', column)}
          aria-label={`Add ${column}`}
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      );
    } else {
      const found = model.getChild(child, index);
      node = found;
      content = editing ? (
        <CellEditor model={model} node={found} onDone={onEndEdit} />
      ) : (
        <CellValue
          value={found.value}
          onDrill={found.isContainer ? () => onDrill(found) : undefined}
          drillLabel={`${String(child.key)}.${column}`}
        />
      );
    }
  } else {
    content = <span className="text-fg-subtle">–</span>;
  }

  const editable = node ? !node.isContainer : column === KEY_COLUMN;
  const editLabel = column === KEY_COLUMN ? 'Edit property name' : column === VALUE_COLUMN ? 'Edit value' : `Edit ${column}`;
  const visibleValue = (value: unknown): string => {
    if (value === null) return 'null';
    if (typeof value === 'string') return value === '' ? '""' : value.slice(0, 120);
    if (typeof value === 'object' && !isRawNumber(value)) return '';
    return tokenText(value).slice(0, 120);
  };
  const cellText =
    column === KEY_COLUMN
      ? String(child.key)
      : column === VALUE_COLUMN
        ? visibleValue(child.value)
        : node
          ? visibleValue(node.value)
          : '';
  return (
    <div
      role={editable ? 'button' : undefined}
      tabIndex={editable ? 0 : undefined}
      aria-label={editable && !editing ? `${editLabel}: ${cellText}` : undefined}
      className={`flex min-w-[140px] flex-1 items-center overflow-hidden border-r border-line px-3 font-mono text-[13px] ${
        editable ? 'cursor-text focus-ring' : ''
      } ${column === KEY_COLUMN ? 'font-sans' : ''}`}
      onClick={(event) => {
        event.stopPropagation();
        if (editable && !editing) onStartEdit();
      }}
      onKeyDown={(event) => {
        if (!editable || editing) return;
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onStartEdit();
        }
      }}
      title={editable && !editing ? 'Click to edit' : undefined}
    >
      {content}
    </div>
  );
}
