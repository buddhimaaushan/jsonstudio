import { lazy, Suspense, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { Columns2, X, AlertTriangle, WandSparkles, Loader2, Braces } from 'lucide-react';
import { useAppStore, type Doc, type Mode } from '../../store/app';
import { TreeView } from '../tree/TreeView';
import { FormView } from '../form/FormView';
import { TableView } from '../table/TableView';
import { Segmented } from '../ui/Controls';
import { Button } from '../ui/Button';
import { Tip } from '../ui/Tooltip';
import { runCommand } from '../../commandList';
import { repairDocument, replaceDocumentText, switchMode, openFile } from '../../commands';
import { cn } from '../../lib/utils';

/** CodeMirror is the biggest dependency – load it only when the code view is shown. */
const CodeEditor = lazy(() => import('../code/CodeEditor').then((module) => ({ default: module.CodeEditor })));

const modeLabels: { value: Mode; label: string }[] = [
  { value: 'code', label: 'Code' },
  { value: 'tree', label: 'Tree' },
  { value: 'form', label: 'Form' },
  { value: 'table', label: 'Table' },
];

function ViewFor({ mode, docId }: { mode: Mode; docId: string }): ReactNode {
  switch (mode) {
    case 'tree':
      return <TreeView docId={docId} />;
    case 'form':
      return <FormView key={docId} docId={docId} />;
    case 'table':
      return <TableView docId={docId} />;
    default:
      return (
        <Suspense
          fallback={
            <div className="flex h-full items-center justify-center gap-2 text-sm text-fg-muted">
              <Loader2 className="h-4 w-4 animate-spin text-accent" /> Loading editor…
            </div>
          }
        >
          <CodeEditor docId={docId} />
        </Suspense>
      );
  }
}

/** Shown when a visual view is requested for a document that is not valid JSON. */
function InvalidDocument({ doc, mode }: { doc: Doc; mode: Mode }) {
  const error = doc.parse.error;
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 p-8 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-err/10 text-err">
        <AlertTriangle className="h-6 w-6" />
      </div>
      <div>
        <h2 className="text-sm font-semibold text-fg">This document is not valid JSON</h2>
        <p className="mt-1 max-w-md text-xs text-fg-muted">
          The {mode} view needs valid JSON. Fix the error in the code view, or let <b>Repair</b> try to correct it automatically.
        </p>
      </div>
      {error && (
        <button
          type="button"
          onClick={() => {
            useAppStore.getState().setMode('code');
            useAppStore.getState().requestGoTo(doc.id, error.line, error.column);
          }}
          className="max-w-lg rounded-lg border border-err/30 bg-err/10 px-3 py-2 font-mono text-xs text-err hover:bg-err/15"
        >
          {error.message} · line {error.line}, column {error.column}
        </button>
      )}
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button variant="primary" onClick={() => useAppStore.getState().setMode('code')}>
          Fix in code view
        </Button>
        <Button variant="secondary" icon={<WandSparkles />} onClick={() => void repairDocument()}>
          Repair document
        </Button>
      </div>
    </div>
  );
}

function GuardedView({ mode, docId }: { mode: Mode; docId: string }) {
  const doc = useAppStore((state) => state.docs.find((entry) => entry.id === docId));
  if (!doc) return null;
  if (mode !== 'code' && !doc.text.trim()) return <EmptyDocument onInsert={(text) => replaceDocumentText(doc.id, text)} onCode={() => useAppStore.getState().setMode('code')} />;
  if (mode !== 'code' && doc.parse.status === 'error') return <InvalidDocument doc={doc} mode={mode} />;
  return <ViewFor mode={mode} docId={docId} />;
}

function EmptyDocument({ onInsert, onCode }: { onInsert: (text: string) => void; onCode: () => void }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 p-8 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-accent-soft text-accent">
        <Braces className="h-6 w-6" />
      </div>
      <div>
        <h2 className="text-sm font-semibold text-fg">This document is empty</h2>
        <p className="mt-1 max-w-sm text-xs text-fg-muted">Start with an object or an array, then add properties here or switch to the code view to type JSON.</p>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button variant="primary" onClick={() => onInsert('{\n  \n}')}>
          Start with an object
        </Button>
        <Button variant="secondary" onClick={() => onInsert('[\n  \n]')}>
          Start with an array
        </Button>
        <Button variant="ghost" onClick={onCode}>
          Type JSON
        </Button>
      </div>
    </div>
  );
}

function PaneHeader({ pane, mode }: { pane: 'main' | 'second'; mode: Mode }) {
  return (
    <div className="flex h-9 shrink-0 items-center gap-2 border-b border-line bg-surface/50 px-2">
      <Segmented
        size="xs"
        value={mode}
        onChange={(next) => (pane === 'main' ? runCommand(`view.${next}`) : void switchPaneMode('second', next))}
        options={modeLabels}
      />
      {pane === 'second' && <span className="text-[11px] text-fg-subtle">secondary view</span>}
      {pane === 'second' && (
        <Tip content="Close split view">
          <Button size="icon-xs" variant="ghost" aria-label="Close split" onClick={() => useAppStore.getState().setSplit(false)}>
            <X className="h-3.5 w-3.5" />
          </Button>
        </Tip>
      )}
    </div>
  );
}

async function switchPaneMode(pane: 'main' | 'second', mode: Mode): Promise<void> {
  await switchMode(mode, pane);
}

export function Workspace() {
  const activeId = useAppStore((state) => state.activeId);
  const mode = useAppStore((state) => state.mode);
  const secondMode = useAppStore((state) => state.secondMode);
  const split = useAppStore((state) => state.split);
  const ratio = useAppStore((state) => state.splitRatio);
  const setRatio = useAppStore((state) => state.setSplitRatio);
  const [dragging, setDragging] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  if (!activeId) return null;

  const startResize = (event: React.PointerEvent) => {
    event.preventDefault();
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const move = (moveEvent: PointerEvent) => {
      setRatio((moveEvent.clientX - rect.left) / rect.width);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return (
    <div
      ref={containerRef}
      className="relative flex min-h-0 min-w-0 flex-1"
      onDragOver={(event: DragEvent) => {
        if (event.dataTransfer.types.includes('Files')) {
          event.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(event) => {
        if (event.currentTarget === event.target) setDragging(false);
      }}
      onDrop={(event) => {
        setDragging(false);
        if (event.dataTransfer.files.length) {
          event.preventDefault();
          event.stopPropagation();
          const files = [...event.dataTransfer.files];
          void (async () => {
            for (const file of files) await openFile(file);
          })();
        }
      }}
    >
      {split ? (
        <>
          <div className="flex min-w-0 flex-col" style={{ flexBasis: `${ratio * 100}%` }}>
            <PaneHeader pane="main" mode={mode} />
            <div className="min-h-0 min-w-0 flex-1">
              <GuardedView mode={mode} docId={activeId} />
            </div>
          </div>
          <div
            role="separator"
            aria-orientation="vertical"
            onPointerDown={startResize}
            className="group relative w-px shrink-0 cursor-col-resize bg-line hover:bg-accent/60"
          >
            <div className="absolute inset-y-0 -left-1.5 -right-1.5" />
          </div>
          <div className="flex min-w-0 flex-1 flex-col border-l border-line">
            <PaneHeader pane="second" mode={secondMode} />
            <div className="min-h-0 min-w-0 flex-1">
              <GuardedView mode={secondMode} docId={activeId} />
            </div>
          </div>
        </>
      ) : (
        <div className={cn('flex min-w-0 flex-1 flex-col')}>
          <GuardedView mode={mode} docId={activeId} />
        </div>
      )}
      {dragging && (
        <div className="pointer-events-none absolute inset-3 z-30 flex items-center justify-center rounded-2xl border-2 border-dashed border-accent bg-accent-soft/70 backdrop-blur-sm animate-fade-in">
          <div className="flex items-center gap-2 rounded-xl bg-surface-2 px-4 py-2 text-sm font-medium text-fg shadow-panel">
            <Columns2 className="h-4 w-4 text-accent" /> Drop files to open them in a new tab
          </div>
        </div>
      )}
    </div>
  );
}
