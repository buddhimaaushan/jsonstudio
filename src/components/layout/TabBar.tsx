import { useRef, useState, type DragEvent } from 'react';
import { Plus, X, FileJson, AlertTriangle, CircleDot, Copy, Download, Trash2, Files, Ellipsis } from 'lucide-react';
import { useAppStore } from '../../store/app';
import { runCommand } from '../../commandList';
import { closeAllDocuments, closeDocument, closeOtherDocuments, duplicateDocument, downloadDocument, newDocument } from '../../commands';
import { ActionMenu, RowContextMenu, type MenuItem } from '../ui/Menu';
import { Tip } from '../ui/Tooltip';
import { MOD_LABEL, cn } from '../../lib/utils';

export function TabBar() {
  const docs = useAppStore((state) => state.docs);
  const activeId = useAppStore((state) => state.activeId);
  const setActive = useAppStore((state) => state.setActive);
  const renameDoc = useAppStore((state) => state.renameDoc);
  const moveDoc = useAppStore((state) => state.moveDoc);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef(new Map<string, HTMLDivElement>());

  if (!docs.length) return null;

  const focusSibling = (id: string, delta: -1 | 1) => {
    const list = useAppStore.getState().docs;
    const index = list.findIndex((doc) => doc.id === id);
    if (index < 0 || list.length < 2) return;
    const next = list[(index + delta + list.length) % list.length];
    setActive(next.id);
    requestAnimationFrame(() => tabRefs.current.get(next.id)?.focus());
  };

  const docMenu = (id: string): MenuItem[] => [
    { label: 'Duplicate', icon: <Copy />, onSelect: () => duplicateDocument(id) },
    { label: 'Download', icon: <Download />, onSelect: () => void downloadDocument(id) },
    { type: 'separator' },
    { label: 'Close', icon: <X />, shortcut: 'Alt+W', onSelect: () => closeDocument(id) },
    { label: 'Close others', icon: <Files />, onSelect: () => closeOtherDocuments(id) },
    { label: 'Close all', icon: <Trash2 />, danger: true, onSelect: () => closeAllDocuments() },
  ];

  const onDrop = (event: DragEvent, id: string) => {
    event.preventDefault();
    const source = dragId;
    setDragId(null);
    setOverId(null);
    if (!source || source === id) return;
    const list = useAppStore.getState().docs;
    moveDoc(source, list.findIndex((doc) => doc.id === id));
  };

  const statusDot = (id: string) => {
    const doc = docs.find((entry) => entry.id === id);
    if (!doc) return null;
    if (doc.parse.status === 'error') return <AlertTriangle className="h-3 w-3 text-err" />;
    const dirty = doc.text !== doc.savedText || doc.treeDirty;
    if (dirty) return <CircleDot className="h-2.5 w-2.5 text-warn" />;
    return <FileJson className="h-3 w-3 text-fg-subtle" />;
  };

  return (
    <div className="flex h-10 shrink-0 items-stretch border-b border-line bg-surface/60">
      <div ref={stripRef} className="scrollbar-none flex min-w-0 flex-1 items-stretch overflow-x-auto" role="tablist">
        {docs.map((doc) => {
          const active = doc.id === activeId;
          const dirty = doc.text !== doc.savedText || doc.treeDirty;
          return (
            <RowContextMenu key={doc.id} items={docMenu(doc.id)}>
              <div
                ref={(element) => {
                  if (element) tabRefs.current.set(doc.id, element);
                  else tabRefs.current.delete(doc.id);
                }}
                role="tab"
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                draggable={renaming !== doc.id}
                onDragStart={() => setDragId(doc.id)}
                onDragOver={(event) => {
                  event.preventDefault();
                  setOverId(doc.id);
                }}
                onDragLeave={() => setOverId((current) => (current === doc.id ? null : current))}
                onDrop={(event) => onDrop(event, doc.id)}
                onDragEnd={() => {
                  setDragId(null);
                  setOverId(null);
                }}
                onClick={() => setActive(doc.id)}
                onDoubleClick={() => setRenaming(doc.id)}
                onKeyDown={(event) => {
                  if (renaming === doc.id || (event.target as HTMLElement).closest('button')) return;
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    setActive(doc.id);
                  } else if (event.key === 'F2') {
                    event.preventDefault();
                    setRenaming(doc.id);
                  } else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
                    event.preventDefault();
                    focusSibling(doc.id, event.key === 'ArrowRight' ? 1 : -1);
                  }
                }}
                onAuxClick={(event) => {
                  if (event.button === 1) closeDocument(doc.id);
                }}
                className={cn(
                  'group relative flex h-full min-w-[120px] max-w-[240px] shrink-0 cursor-default items-center gap-2 border-r border-line px-3 text-[13px] transition-colors',
                  active ? 'bg-bg text-fg' : 'text-fg-muted hover:bg-surface-hover hover:text-fg',
                  overId === doc.id && dragId && dragId !== doc.id && 'bg-accent-soft/60',
                )}
                title={doc.name}
              >
                {active && <span className="absolute inset-x-0 top-0 h-0.5 bg-accent" />}
                <span className="shrink-0">{statusDot(doc.id)}</span>
                {renaming === doc.id ? (
                  <input
                    autoFocus
                    defaultValue={doc.name}
                    onBlur={(event) => {
                      renameDoc(doc.id, event.target.value);
                      setRenaming(null);
                    }}
                    onKeyDown={(event) => {
                      event.stopPropagation();
                      if (event.key === 'Enter') (event.target as HTMLInputElement).blur();
                      if (event.key === 'Escape') setRenaming(null);
                    }}
                    className="h-6 w-full min-w-0 rounded border border-accent bg-bg px-1 text-[13px] text-fg outline-none ring-2 ring-accent/30"
                    spellCheck={false}
                  />
                ) : (
                  <span className="truncate">{doc.name}</span>
                )}
                <button
                  type="button"
                  aria-label={`Close ${doc.name}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    closeDocument(doc.id);
                  }}
                  className={cn(
                    'tab-close ml-auto flex h-6 w-6 shrink-0 items-center justify-center rounded text-fg-subtle hover:bg-surface-3 hover:text-fg focus-visible:opacity-100 focus-ring',
                    active ? 'opacity-100' : 'opacity-0 group-hover:opacity-100',
                    dirty && 'group-hover:bg-transparent',
                  )}
                >
                  {dirty && active ? (
                    <>
                      <CircleDot className="tab-close-dot h-2.5 w-2.5 text-warn group-hover:hidden" />
                      <X className="tab-close-x hidden h-3.5 w-3.5 group-hover:block" />
                    </>
                  ) : (
                    <X className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </RowContextMenu>
          );
        })}
      </div>
      <div className="flex items-center gap-0.5 px-1.5">
        <Tip content={`New document (Alt+N)`}>
          <button
            type="button"
            onClick={() => newDocument()}
            aria-label="New document"
            className="flex h-7 w-7 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-surface-hover hover:text-fg focus-ring"
          >
            <Plus className="h-4 w-4" />
          </button>
        </Tip>
        <ActionMenu
          align="end"
          items={[
            { type: 'label', label: 'Documents' },
            ...docs.map((doc) => ({
              label: doc.name,
              checked: doc.id === activeId,
              onSelect: () => setActive(doc.id),
            })) as MenuItem[],
            { type: 'separator' },
            { label: 'New document', icon: <Plus />, onSelect: () => newDocument() },
            ...(activeId ? [{ label: 'Close others', onSelect: () => closeOtherDocuments(activeId) } as MenuItem] : []),
            { label: 'Keyboard shortcuts', shortcut: '?', onSelect: () => runCommand('app.shortcuts') },
          ]}
          trigger={
            <button type="button" aria-label="All documents" className="flex h-7 w-7 items-center justify-center rounded-md text-fg-muted hover:bg-surface-hover hover:text-fg focus-ring">
              <Ellipsis className="h-4 w-4" />
            </button>
          }
        />
      </div>
      <span className="hidden" aria-hidden>
        {MOD_LABEL}
      </span>
    </div>
  );
}
