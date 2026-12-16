import { memo, useCallback, useContext, useEffect, useMemo, useRef, useState, createContext } from 'react';
import { ChevronRight, CopyPlus, Plus, Trash2, ArrowUp, ArrowDown, Filter as FilterIcon } from 'lucide-react';
import type { TreeNode } from '../../model/TreeNode';
import { defaultValueForType, type TreeModel } from '../../model/TreeModel';
import { useAppStore } from '../../store/app';
import { useTreeModel } from '../../model/useTreeModel';
import { insertItems } from '../../model/treeActions';
import { formatCount } from '../../lib/utils';
import { parseNumericText } from '../../lib/numbers';
import { isRawNumber } from '../../lib/json/rawNumber';
import { ActionMenu, type MenuItem } from '../ui/Menu';
import { Button } from '../ui/Button';
import { Toggle, Spinner } from '../ui/Controls';

const actionButton =
  'inline-flex h-6 w-6 items-center justify-center rounded text-fg-subtle transition-opacity hover:bg-surface-3 hover:text-fg focus-ring [&>svg]:h-3.5 [&>svg]:w-3.5';
const inputClass =
  'h-8 w-full rounded-lg border border-line bg-bg px-2.5 text-sm text-fg transition-colors focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/30';

interface FormEditApi {
  editId: number | null;
  begin: (id: number) => void;
  end: () => void;
}
const FormEditContext = createContext<FormEditApi | null>(null);
const FormDepthContext = createContext<(depth: number) => void>(() => {});

function KeyInput({ model, node, onDone }: { model: TreeModel; node: TreeNode; onDone: () => void }) {
  const [value, setValue] = useState(String(node.key));
  const [invalid, setInvalid] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // The menu that opened this editor may restore focus to its trigger; win it back.
    const timer = setTimeout(() => ref.current?.focus(), 30);
    return () => clearTimeout(timer);
  }, []);
  const commit = () => {
    const key = value.trim();
    const parent = node.parent;
    if (!key || !parent || (key !== node.key && Object.prototype.hasOwnProperty.call(parent.value, key))) {
      setInvalid(true);
      ref.current?.focus();
      return;
    }
    if (key !== node.key) model.renameKey(node, key);
    onDone();
  };
  return (
    <input
      ref={ref}
      autoFocus
      value={value}
      onChange={(event) => {
        setValue(event.target.value);
        setInvalid(false);
      }}
      onBlur={commit}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Enter') commit();
        if (event.key === 'Escape') onDone();
      }}
      className={`h-7 w-40 rounded-md border bg-bg px-2 font-mono text-xs text-fg outline-none ring-2 ${
        invalid ? 'border-err ring-err/30' : 'border-accent ring-accent/30'
      }`}
      style={{ width: Math.max(120, value.length * 8 + 24) }}
      spellCheck={false}
      aria-label="Property name"
      aria-invalid={invalid}
    />
  );
}

function PrimitiveField({ model, node, label }: { model: TreeModel; node: TreeNode; label: string }) {
  switch (node.type) {
    case 'string': {
      const text = node.value as string;
      if (text.length > 100 || /\n/.test(text)) {
        return (
          <textarea
            defaultValue={text}
            key={`${node.id}:${model.editVersion}`}
            rows={3}
            aria-label={label}
            onBlur={(event) => model.setValue(node, event.target.value)}
            className={`${inputClass} resize-y py-1.5 font-mono text-[13px] leading-relaxed`}
          />
        );
      }
      return (
        <input
          key={`${node.id}:${model.editVersion}`}
          defaultValue={text}
          aria-label={label}
          onBlur={(event) => model.setValue(node, event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') (event.target as HTMLInputElement).blur();
          }}
          className={`${inputClass} font-mono text-[13px]`}
          spellCheck={false}
        />
      );
    }
    case 'number':
      return (
        <input
          key={`${node.id}:${model.editVersion}`}
          type={typeof node.value === 'number' ? 'number' : 'text'}
          defaultValue={isRawNumber(node.value) ? node.value.raw : String(node.value)}
          aria-label={label}
          onBlur={(event) => {
            const parsed = parseNumericText(event.target.value);
            if (parsed !== null) model.setValue(node, parsed);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') (event.target as HTMLInputElement).blur();
          }}
          className={`${inputClass} w-48 font-mono text-[13px]`}
          spellCheck={false}
        />
      );
    case 'boolean':
      return <Toggle checked={node.value as boolean} onChange={(checked) => model.setValue(node, checked)} label={label || 'boolean'} />;
    default:
      return (
        <span className="flex items-center gap-2 text-sm text-fg-subtle">
          <span className="j-null italic">null</span>
          <span className="text-xs">→</span>
          {(['string', 'number', 'boolean'] as const).map((type) => (
            <button
              key={type}
              type="button"
              className="inline-flex min-h-6 items-center rounded-md border border-line px-2 py-0.5 text-[11px] text-fg-muted hover:border-accent hover:text-accent"
              onClick={() => model.setValue(node, defaultValueForType(type))}
            >
              {type}
            </button>
          ))}
        </span>
      );
  }
}

export const FormNode = memo(function FormNode({
  model,
  node,
  version,
  label,
  depth,
  hideLabel = false,
}: {
  model: TreeModel;
  node: TreeNode;
  version: number;
  label: string;
  depth: number;
  hideLabel?: boolean;
}) {
  void version;
  const isRoot = node === model.root;
  const edit = useContext(FormEditContext);
  const reportDepth = useContext(FormDepthContext);
  useEffect(() => {
    reportDepth(depth);
  }, [reportDepth, depth]);
  // Auto-expand the first levels of typical documents; extreme depth starts collapsed and can be
  // opened one level at a time. Real indentation is kept at every depth and the form pane scrolls
  // horizontally when the expanded tree grows wider than the viewport.
  const [open, setOpen] = useState((node.expanded || node.childCount <= 12) && depth <= 12);
  const nestIndent = 'ml-[7px] border-l border-line pl-4';

  // Ensure IDs are stable when the value is replaced but the node stays mounted.
  if (!node.isContainer) {
    return (
      <div className="flex flex-col gap-1">
        {!isRoot && !hideLabel && (
          edit?.editId === node.id ? (
            <KeyInput model={model} node={node} onDone={() => edit.end()} />
          ) : (
            <button
              type="button"
              onDoubleClick={() => edit?.begin(node.id)}
              onKeyDown={(event) => {
                if (event.key === 'F2') {
                  event.preventDefault();
                  edit?.begin(node.id);
                }
              }}
              aria-keyshortcuts="F2"
              className="flex min-h-6 w-fit items-center rounded px-0.5 text-left text-xs font-medium text-fg-muted hover:text-fg focus-ring"
              title="Double-click or press F2 to rename"
            >
              {label}
            </button>
          )
        )}
        <PrimitiveField model={model} node={node} label={hideLabel ? `Item ${label}` : label} />
      </div>
    );
  }

  const shown = open ? Math.min(Math.max(node.limit, model.pageSize), node.childCount) : 0;
  const toggle = () => {
    if (open) {
      setOpen(false);
      if (node.expanded) model.collapse(node);
    } else {
      setOpen(true);
      if (!node.expanded) model.expand(node);
    }
  };

  const header = (
    <div className="group flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={toggle}
          aria-label={open ? 'Collapse' : 'Expand'}
          className="flex h-6 w-6 items-center justify-center rounded text-fg-subtle hover:bg-surface-hover hover:text-fg focus-ring"
        >
          <ChevronRight className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-90' : ''}`} />
        </button>
        {!isRoot && !hideLabel && edit?.editId === node.id ? (
          <KeyInput model={model} node={node} onDone={() => edit.end()} />
        ) : (
          <button
            type="button"
            onClick={toggle}
            onDoubleClick={(event) => {
              event.stopPropagation();
              if (!isRoot) edit?.begin(node.id);
            }}
            onKeyDown={(event) => {
              if (event.key === 'F2' && !isRoot) {
                event.preventDefault();
                edit?.begin(node.id);
              }
            }}
            aria-keyshortcuts={!isRoot ? 'F2' : undefined}
            title={!isRoot ? 'Double-click or press F2 to rename' : undefined}
            className="inline-flex min-h-6 min-w-0 max-w-full items-center rounded-md px-1 py-0.5 text-left font-medium text-fg hover:bg-surface-hover focus-ring"
          >
            {hideLabel ? (
              <span className="j-bracket truncate">{node.isArray ? 'Array' : 'Object'}</span>
            ) : (
              <span className="truncate">{isRoot ? (node.isArray ? 'Array' : 'Object') : label}</span>
            )}
          </button>
        )}
        <span className="rounded bg-surface-3 px-1.5 text-[11px] font-normal text-fg-muted tabular">
          {formatCount(node.childCount)} {node.isArray ? 'items' : 'keys'}
        </span>
      </div>
      {!open && (
        <button type="button" className="inline-flex min-h-6 items-center text-xs text-accent hover:underline" onClick={toggle}>
          expand
        </button>
      )}
    </div>
  );

  if (!open) return <div className="flex flex-col gap-1 py-0.5">{header}</div>;

  const addItem: MenuItem[] = insertItems(model, node, 'inside', '', (inserted) => {
    if (inserted && node.type === 'object') edit?.begin(inserted.id);
  }).map((item) =>
    item.type === 'sub' || item.type === 'separator' || item.type === 'label' ? item : { ...item, label: item.label.replace(/\s+""|\s+0|\s+true|\s+null|\s+\{\}|\s+\[\]/, '') },
  );

  return (
    <div className="flex flex-col gap-1.5">
      {header}
      <div className={`${nestIndent} ${depth === 0 ? 'mt-2' : 'mt-1.5'}`}>
        {node.isArray ? (
          <div className="flex flex-col gap-2">
            {Array.from({ length: shown }, (_, index) => {
              const child = model.getChild(node, index);
              return (
                <div key={child.id} className="group flex flex-wrap items-start gap-x-2 gap-y-0.5">
                  <span className="mt-2 w-8 shrink-0 text-right font-mono text-[11px] text-fg-subtle tabular">{index}</span>
                  <div className="min-w-[160px] flex-1 sm:min-w-[300px]">
                    <FormNode model={model} node={child} version={version} label={String(index)} depth={depth + 1} hideLabel />
                  </div>
                  <span className="form-row-actions pointer-events-none ml-auto mt-1.5 flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100">
                    <button type="button" className={actionButton} aria-label="Move up" disabled={index === 0} onClick={() => model.move(child, node, index - 1)}>
                      <ArrowUp />
                    </button>
                    <button type="button" className={actionButton} aria-label="Move down" disabled={index === node.childCount - 1} onClick={() => model.move(child, node, index + 2)}>
                      <ArrowDown />
                    </button>
                    <button type="button" className={actionButton} aria-label="Duplicate" onClick={() => model.duplicate([child])}>
                      <CopyPlus />
                    </button>
                    <button type="button" className={actionButton} aria-label="Remove" onClick={() => model.remove([child])}>
                      <Trash2 />
                    </button>
                  </span>
                </div>
              );
            })}
            {shown < node.childCount && (
              <button
                type="button"
                className="inline-flex min-h-6 items-center self-start text-xs text-accent hover:underline"
                onClick={() => model.showMore(node, Math.min(200, node.childCount - shown))}
              >
                Show {Math.min(200, node.childCount - shown)} more of {formatCount(node.childCount - shown)}
              </button>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {Array.from({ length: shown }, (_, index) => {
              const child = model.getChild(node, index);
              return (
                <div key={child.id} className="group flex flex-wrap items-start gap-x-3 gap-y-0.5">
                  <div className="min-w-[160px] flex-1 sm:min-w-[300px]">
                    <FormNode model={model} node={child} version={version} label={String(child.key)} depth={depth + 1} />
                  </div>
                  <span className="form-row-actions pointer-events-none ml-auto mt-1 flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100">
                    <button type="button" className={actionButton} aria-label="Duplicate" onClick={() => model.duplicate([child])}>
                      <CopyPlus />
                    </button>
                    <button type="button" className={actionButton} aria-label="Remove" onClick={() => model.remove([child])}>
                      <Trash2 />
                    </button>
                  </span>
                </div>
              );
            })}
            {shown < node.childCount && (
              <button
                type="button"
                className="inline-flex min-h-6 items-center self-start text-xs text-accent hover:underline"
                onClick={() => model.showMore(node, Math.min(200, node.childCount - shown))}
              >
                Show {Math.min(200, node.childCount - shown)} more of {formatCount(node.childCount - shown)}
              </button>
            )}
          </div>
        )}
        <ActionMenu
          align="start"
          items={addItem}
          trigger={
            <button type="button" className="mt-1 inline-flex h-7 items-center gap-1 self-start rounded-md px-2 text-xs font-medium text-accent hover:bg-accent-soft focus-ring">
              <Plus className="h-3.5 w-3.5" /> {node.isArray ? 'Add item' : 'Add property'}
            </button>
          }
        />
      </div>
    </div>
  );
});


export function FormView({ docId }: { docId: string }) {
  const doc = useAppStore((state) => state.docs.find((entry) => entry.id === docId));
  const model = useTreeModel(doc);
  const [editKeyId, setEditKeyId] = useState<number | null>(null);
  const [maxDepth, setMaxDepth] = useState(0);
  const maxDepthRef = useRef(0);
  const reportDepth = useCallback((depth: number) => {
    if (depth > maxDepthRef.current) {
      maxDepthRef.current = depth;
      setMaxDepth(depth);
    }
  }, []);
  const editValue = useMemo(
    () => ({ editId: editKeyId, begin: setEditKeyId, end: () => setEditKeyId(null) }),
    [editKeyId],
  );
  if (!model) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-fg-muted">
        <Spinner />
        <span className="ml-2">Preparing form…</span>
      </div>
    );
  }
  // Deeper manual expansions keep their full indentation and widen the card; the pane scrolls
  // horizontally once the content no longer fits. Shallow forms stay at their normal width.
  const minWidth = maxDepth > 8 ? `${maxDepth * 24 + 372}px` : undefined;
  return (
    <FormEditContext.Provider value={editValue}>
      <FormDepthContext.Provider value={reportDepth}>
        <div className="flex h-full min-h-0 min-w-0 flex-col">
          {model.readOnly && (
            <div className="flex shrink-0 items-center gap-2 border-b border-line bg-accent-soft px-4 py-1.5 text-xs text-accent">
              <FilterIcon className="h-3.5 w-3.5" />
              <span className="flex-1">A tree filter is active, so this view is read-only.</span>
              <Button size="xs" variant="subtle" onClick={() => model.setFilter(null)}>
                Clear filter
              </Button>
            </div>
          )}
          <div className="min-h-0 min-w-0 flex-1 overflow-auto px-3 py-3 sm:px-6 sm:py-4">
            <div
              className="mx-auto max-w-4xl rounded-xl border border-line bg-surface-2/60 p-3 sm:p-4"
              style={minWidth ? { minWidth } : undefined}
            >
              <FormNode model={model} node={model.root} version={model.version} label={doc?.name ?? 'root'} depth={0} />
            </div>
            <div className="h-24" />
          </div>
        </div>
      </FormDepthContext.Provider>
    </FormEditContext.Provider>
  );
}
