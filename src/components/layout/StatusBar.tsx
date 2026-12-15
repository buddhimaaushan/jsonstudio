import { AlertTriangle, CheckCircle2, CircleDot, Clock, FileJson, MapPin } from 'lucide-react';
import { useAppStore } from '../../store/app';
import { useEditorMeta } from '../../store/editorMeta';
import { useTreeModel } from '../../model/useTreeModel';
import { runCommand } from '../../commandList';
import { parseDocument } from '../../commands';
import { formatBytes, formatNumber } from '../../lib/utils';
import { Tip } from '../ui/Tooltip';
import { toPathString } from '../../lib/json/types';

/** Status bar with parse state, size, cursor, and view controls. */
export function StatusBar() {
  const doc = useAppStore((state) => state.docs.find((entry) => entry.id === state.activeId));
  const mode = useAppStore((state) => state.mode);
  const model = useTreeModel(doc ?? null);
  const cursor = useEditorMeta((state) => (doc ? state.cursors[doc.id] : undefined));

  if (!doc) {
    return (
      <footer className="flex h-7 shrink-0 items-center justify-between border-t border-line bg-surface/60 px-3 text-[11px] text-fg-subtle">
        <span>Ready – everything stays in your browser</span>
        <span className="flex items-center gap-3">
          <button type="button" className="hover:text-fg" onClick={() => runCommand('app.shortcuts')}>
            Shortcuts
          </button>
          <span>v1.0</span>
        </span>
      </footer>
    );
  }

  const size = new TextEncoder().encode(doc.text).length;
  const lines = doc.text ? doc.text.split('\n').length : 0;
  const parse = doc.parse;
  const dirty = doc.text !== doc.savedText || doc.treeDirty;

  const jumpToError = () => {
    if (parse.status === 'error' && parse.error) {
      runCommand('view.code');
      useAppStore.getState().requestGoTo(doc.id, parse.error.line, parse.error.column);
    }
  };

  return (
    <footer className="scrollbar-none flex h-7 shrink-0 items-center gap-3 overflow-x-auto whitespace-nowrap border-t border-line bg-surface/60 px-3 text-[11px] text-fg-subtle">
      <span className="flex items-center gap-1.5">
        {parse.status === 'valid' && <CheckCircle2 className="h-3.5 w-3.5 text-ok" />}
        {parse.status === 'error' && <AlertTriangle className="h-3.5 w-3.5 text-err" />}
        {parse.status === 'idle' && <Clock className="h-3.5 w-3.5" />}
        {parse.status === 'valid' ? (
          <span className="text-ok">Valid JSON</span>
        ) : parse.status === 'error' ? (
          <button type="button" onClick={jumpToError} className="flex items-center gap-1 text-err hover:underline">
            {parse.error?.message} · line {parse.error?.line}, col {parse.error?.column}
          </button>
        ) : (
          <span>Not checked</span>
        )}
      </span>
      {parse.status === 'idle' && doc.text.trim() !== '' && (
        <button
          type="button"
          className="rounded px-1 text-accent hover:underline"
          onClick={() => void parseDocument(doc.id, { silent: false })}
          title="Parse the document and check its syntax"
        >
          Check
        </button>
      )}
      {dirty && (
        <span className="flex items-center gap-1 text-warn">
          <CircleDot className="h-2.5 w-2.5" /> Unsaved
        </span>
      )}
      {parse.status === 'valid' && parse.duplicates && parse.duplicates.length > 0 && (
        <Tip
          side="top"
          content={
            <span className="whitespace-pre-line">
              Duplicate keys keep only the last value:
              {'\n'}
              {parse.duplicates.slice(0, 6).map((path) => toPathString(path)).join('\n')}
              {parse.duplicates.length > 6 ? `\n…and ${parse.duplicates.length - 6} more` : ''}
            </span>
          }
        >
          <span className="flex items-center gap-1 text-warn">
            <AlertTriangle className="h-3.5 w-3.5" /> {parse.duplicates.length} duplicate key{parse.duplicates.length === 1 ? '' : 's'}
          </span>
        </Tip>
      )}
      <span className="h-3 w-px bg-line" />
      <span className="tabular">{formatBytes(size)}</span>
      <span className="tabular hidden sm:inline">
        {formatNumber(lines)} line{lines === 1 ? '' : 's'}
      </span>
      {mode === 'code' && cursor && (
        <span className="tabular hidden sm:inline">
          Ln {cursor.line}, Col {cursor.column}
          {cursor.length > 0 && ` (${formatNumber(cursor.length)} selected)`}
        </span>
      )}
      {mode !== 'code' && model && (
        <span className="tabular">
          {formatNumber(model.rowCount)} rows · {formatNumber(model.selection.size)} selected
        </span>
      )}
      <div className="flex-1" />
      {mode !== 'code' && model && (
        <span className="flex items-center gap-1">
          <MapPin className="h-3 w-3" />
          {model.readOnly ? 'filtered (read-only)' : 'editable'}
        </span>
      )}
      <span className="hidden items-center gap-1 md:flex">
        <FileJson className="h-3 w-3" />
        client-side
      </span>
      <button type="button" className="hover:text-fg" onClick={() => runCommand('app.shortcuts')}>
        Shortcuts
      </button>
    </footer>
  );
}
