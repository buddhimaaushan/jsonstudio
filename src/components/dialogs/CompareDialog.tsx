import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, Columns2, Loader2, X } from 'lucide-react';
import { useAppStore } from '../../store/app';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Select, Segmented, Toggle, Badge, EmptyState } from '../ui/Controls';
import { outputText } from '../../commands';
import { formatNumber } from '../../lib/utils';
import { useVirtualRows } from '../../hooks/useVirtualRows';
import { LIMITS } from '../../lib/limits';
import { parseJson } from '../../lib/json/parse';
import { diffJson, type StructDiffResult } from '../../lib/json/structDiff';

type Part = { value: string; added?: boolean; removed?: boolean; count?: number };
type RowKind = 'equal' | 'add' | 'del' | 'change' | 'move' | 'meta';
type CompareMode = 'structure' | 'lines';
interface DiffRow {
  kind: RowKind;
  text: string;
}

const ROW_HEIGHT = 20;
const MAX_COMPARE = LIMITS.compareChars;
const MAX_ROWS = 30_000;
const CONTEXT = 3;

function buildRows(parts: Part[]): DiffRow[] {
  const rows: DiffRow[] = [];
  for (const part of parts) {
    const kind: RowKind = part.added ? 'add' : part.removed ? 'del' : 'equal';
    const lines = part.value.split('\n');
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    if (kind === 'equal' && lines.length > CONTEXT * 2 + 4) {
      for (let i = 0; i < CONTEXT; i++) rows.push({ kind, text: lines[i] });
      rows.push({ kind: 'meta', text: `… ${lines.length - CONTEXT * 2} unchanged lines …` });
      for (let i = lines.length - CONTEXT; i < lines.length; i++) rows.push({ kind, text: lines[i] });
    } else {
      for (const line of lines) rows.push({ kind, text: line });
    }
  }
  return rows;
}

function DiffList({ rows }: { rows: DiffRow[] }) {
  const virtual = useVirtualRows(rows.length, ROW_HEIGHT, 12);
  return (
    <div ref={virtual.ref} onScroll={virtual.onScroll} className="min-h-0 flex-1 overflow-auto rounded-lg border border-line bg-bg font-mono text-[12px] leading-5">
      <div style={{ height: virtual.totalHeight, position: 'relative' }}>
        {rows.slice(virtual.start, virtual.end).map((row, offset) => {
          const index = virtual.start + offset;
          const prefix =
            row.kind === 'add' ? '+' : row.kind === 'del' ? '−' : row.kind === 'change' ? '~' : row.kind === 'move' ? '⇄' : row.kind === 'meta' ? '' : ' ';
          const color =
            row.kind === 'add'
              ? 'bg-ok/10 text-ok'
              : row.kind === 'del'
                ? 'bg-err/10 text-err'
                : row.kind === 'change'
                  ? 'bg-warn/10 text-warn'
                  : row.kind === 'move'
                    ? 'bg-accent-soft text-accent'
                    : row.kind === 'meta'
                      ? 'bg-surface-3/50 text-fg-subtle italic'
                      : 'text-fg-muted';
          return (
            <div
              key={index}
              className={`absolute inset-x-0 flex items-start gap-2 px-2 ${color}`}
              style={{ top: index * ROW_HEIGHT, height: ROW_HEIGHT }}
            >
              <span className="w-3 shrink-0 select-none opacity-70">{prefix}</span>
              <span className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-pre">{row.text || ' '}</span>
            </div>
          );
        })}
        {rows.length === 0 && <div className="absolute inset-0 flex items-center justify-center text-xs text-fg-subtle">No differences</div>}
      </div>
    </div>
  );
}

export function CompareDialog() {
  const open = useAppStore((state) => state.dialog === 'compare');
  // Mount a fresh body only while open so every open starts from the active
  // document pair and computes the diff immediately (no stale/previous state).
  return open ? <CompareDialogBody /> : null;
}

function CompareDialogBody() {
  const setDialog = useAppStore((state) => state.setDialog);
  const docs = useAppStore((state) => state.docs);
  const activeId = useAppStore((state) => state.activeId);
  const [leftId, setLeftId] = useState(() => activeId ?? '');
  const [rightMode, setRightMode] = useState<'document' | 'text'>('document');
  const [rightId, setRightId] = useState(() => docs.find((doc) => doc.id !== activeId)?.id ?? '');
  const [rightText, setRightText] = useState('');
  const [mode, setMode] = useState<CompareMode>('structure');
  const [ignoreWhitespace, setIgnoreWhitespace] = useState(false);
  const [ignoreCase, setIgnoreCase] = useState(false);
  const [parts, setParts] = useState<Part[] | null>(null);
  const [structResult, setStructResult] = useState<StructDiffResult | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tooLarge, setTooLarge] = useState(false);
  const [parseError, setParseError] = useState(false);
  const firstRun = useRef(true);

  useEffect(() => {
    let cancelled = false;
    setBusy(true);
    setTooLarge(false);
    const run = async () => {
      try {
        const leftDoc = docs.find((doc) => doc.id === leftId);
        const rightDoc = docs.find((doc) => doc.id === rightId);
        if (!leftDoc || (rightMode === 'document' && !rightDoc)) {
          if (!cancelled) {
            setParts(null);
            setStructResult(null);
            setError(null);
            setBusy(false);
          }
          return;
        }
        const leftText = (await outputText(leftDoc)) ?? leftDoc.text;
        const rightValue = rightMode === 'text' ? rightText : ((await outputText(rightDoc!)) ?? rightDoc!.text);
        if (cancelled) return;
        if (leftText.length > MAX_COMPARE || rightValue.length > MAX_COMPARE) {
          setTooLarge(true);
          setError(`One side is larger than ${formatNumber(MAX_COMPARE)} characters. Compare a smaller excerpt or use a desktop diff tool.`);
          setParts(null);
          setStructResult(null);
          setBusy(false);
          return;
        }
        if (mode === 'structure') {
          const leftParsed = parseJson(leftText);
          const rightParsed = parseJson(rightValue);
          if (cancelled) return;
          if (!leftParsed.ok || !rightParsed.ok) {
            const side = !leftParsed.ok ? 'left' : 'right';
            const detail = !leftParsed.ok ? leftParsed.error : rightParsed.ok ? null : rightParsed.error;
            setParts(null);
            setStructResult(null);
            setParseError(true);
            setError(`The ${side} side is not valid JSON${detail ? ` (line ${detail.line}, column ${detail.column}): ${detail.message}` : '.'}`);
          } else {
            const result = diffJson(leftParsed.value, rightParsed.value);
            if (cancelled) return;
            setStructResult(result);
            setParts(null);
            setParseError(false);
            setError(null);
          }
          return;
        }
        const { diffLines } = await import('diff');
        // jsdiff's line `ignoreWhitespace` only trims each line's edges. Use a comparator so
        // the UI option ignores all whitespace within a line (and optionally letter case).
        type LineOptions = NonNullable<Parameters<typeof diffLines>[2]> & {
          comparator?: (left: string, right: string) => boolean;
        };
        const options: LineOptions = {};
        if (ignoreWhitespace || ignoreCase) {
          options.comparator = (left, right) => {
            let a = left;
            let b = right;
            if (ignoreWhitespace) {
              a = a.replace(/\s+/g, '');
              b = b.replace(/\s+/g, '');
            }
            if (ignoreCase) {
              a = a.toLowerCase();
              b = b.toLowerCase();
            }
            return a === b;
          };
        }
        const result = diffLines(leftText, rightValue, options) as Part[];
        if (cancelled) return;
        setParts(result);
        setStructResult(null);
        setParseError(false);
        setError(null);
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause.message : 'Could not compare the documents');
      } finally {
        if (!cancelled) setBusy(false);
      }
    };
    // Run immediately on open; debounce only live edits (e.g. typing pasted JSON).
    let timer: number | undefined;
    if (firstRun.current) {
      firstRun.current = false;
      void run();
    } else {
      timer = window.setTimeout(() => void run(), 220);
    }
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [mode, leftId, rightId, rightMode, rightText, ignoreWhitespace, ignoreCase, docs]);

  const lineRows = useMemo(() => (parts ? buildRows(parts).slice(0, MAX_ROWS) : []), [parts]);
  const structRows = useMemo<DiffRow[]>(
    () =>
      structResult
        ? structResult.rows.map((row) => ({
            kind: row.kind === 'remove' ? 'del' : row.kind,
            // Structural row text starts with a marker ("+ ", "- ", …) that DiffList renders itself.
            text: row.text.replace(/^[+~⇄-] /, ''),
          }))
        : [],
    [structResult],
  );
  const rows = mode === 'structure' ? structRows : lineRows;
  const stats = useMemo(() => {
    let added = 0;
    let removed = 0;
    for (const part of parts ?? []) {
      if (part.added) added += part.count ?? 0;
      if (part.removed) removed += part.count ?? 0;
    }
    return { added, removed };
  }, [parts]);
  const identical = mode === 'structure' ? structResult !== null && structResult.rows.length === 0 : parts !== null && rows.length === 0;
  const hasResult = mode === 'structure' ? structResult !== null : parts !== null;
  const noTarget = rightMode === 'document' && !docs.some((doc) => doc.id === rightId);

  const close = () => setDialog(null);
  const docOptions = docs.map((doc) => ({ value: doc.id, label: doc.name }));

  return (
    <Modal
      open
      onOpenChange={(value) => !value && close()}
      title="Compare documents"
      description="Compare JSON structurally (key order ignored; added, removed, changed and moved values) or line by line. Everything is computed locally."
      size="xl"
    >
      <div className="flex min-h-[60vh] flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Select value={leftId} onChange={setLeftId} options={docOptions} className="min-w-36 flex-1" placeholder="Document" />
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Swap sides"
            onClick={() => {
              if (rightMode === 'document') {
                setRightMode('document');
                const previous = rightId;
                setRightId(leftId);
                setLeftId(previous);
              }
            }}
            disabled={rightMode !== 'document'}
          >
            <ArrowLeftRight className="h-4 w-4" />
          </Button>
          <Segmented
            size="sm"
            value={rightMode}
            onChange={(mode) => setRightMode(mode)}
            options={[
              { value: 'document', label: 'Document' },
              { value: 'text', label: 'Pasted text' },
            ]}
          />
          {rightMode === 'document' ? (
            <Select value={rightId} onChange={setRightId} options={docOptions.filter((option) => option.value !== leftId)} className="min-w-36 flex-1" placeholder="Document" />
          ) : (
            <Badge>paste below</Badge>
          )}
        </div>
        {rightMode === 'text' && (
          <textarea
            value={rightText}
            onChange={(event) => setRightText(event.target.value)}
            rows={5}
            placeholder="Paste the JSON to compare…"
            className="w-full rounded-lg border border-line bg-bg px-3 py-2 font-mono text-[12px] leading-relaxed text-fg outline-none focus:border-accent focus:ring-2 focus:ring-accent/30"
            spellCheck={false}
          />
        )}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-fg-muted">
          <Segmented
            size="sm"
            value={mode}
            onChange={(next) => setMode(next)}
            options={[
              { value: 'structure', label: 'JSON structure' },
              { value: 'lines', label: 'Text lines' },
            ]}
          />
          {mode === 'lines' && (
            <>
              <label className="flex items-center gap-2">
                <Toggle checked={ignoreWhitespace} onChange={setIgnoreWhitespace} label="Ignore whitespace" /> Ignore whitespace
              </label>
              <label className="flex items-center gap-2">
                <Toggle checked={ignoreCase} onChange={setIgnoreCase} label="Ignore case" /> Ignore case
              </label>
            </>
          )}
          {mode === 'structure' && <span className="text-[11px] text-fg-subtle">Key order ignored · 1 and 1.0 are equal · moved values matched by value</span>}
          <div className="flex-1" />
          {mode === 'lines' && parts && (
            <span className="flex items-center gap-2">
              <Badge tone="ok">+{formatNumber(stats.added)}</Badge>
              <Badge tone="err">−{formatNumber(stats.removed)}</Badge>
            </span>
          )}
          {mode === 'structure' && structResult && (
            <span className="flex items-center gap-1.5">
              <Badge tone="ok">+{formatNumber(structResult.added)} added</Badge>
              <Badge tone="err">−{formatNumber(structResult.removed)} removed</Badge>
              <Badge tone="warn">~{formatNumber(structResult.changed)} changed</Badge>
              <Badge tone="accent">⇄{formatNumber(structResult.moved)} moved</Badge>
            </span>
          )}
        </div>
        {error ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 rounded-lg border border-line bg-surface-2 p-6 text-center">
            <p className="max-w-lg text-sm text-fg-muted">{error}</p>
            {parseError && mode === 'structure' && (
              <Button size="sm" variant="ghost" onClick={() => setMode('lines')}>
                Compare as text lines instead
              </Button>
            )}
            {tooLarge && (
              <Button size="sm" variant="ghost" icon={<Columns2 />} onClick={() => setRightMode('text')}>
                Try a pasted excerpt instead
              </Button>
            )}
          </div>
        ) : busy && !hasResult ? (
          <div className="flex flex-1 items-center justify-center gap-2 text-sm text-fg-muted">
            <Loader2 className="h-4 w-4 animate-spin text-accent" /> Comparing…
          </div>
        ) : noTarget ? (
          <EmptyState
            icon={<Columns2 />}
            title="Choose a document to compare"
            description="Pick a second document in the right-hand selector, or switch to “Pasted text” and paste JSON."
          />
        ) : identical ? (
          <EmptyState
            icon={<X />}
            title="The documents are identical"
            description={
              mode === 'structure'
                ? 'No structural differences were found — key order and number formatting do not count as differences.'
                : 'No line differences were found with the current options.'
            }
          />
        ) : (
          <DiffList rows={rows} />
        )}
        <div className="flex items-center justify-between text-[11px] text-fg-subtle">
          <span>
            {mode === 'structure'
              ? structResult
                ? `${formatNumber(rows.length)} difference${rows.length === 1 ? '' : 's'}${structResult.truncated ? ' (truncated — first 20,000 shown)' : ''}${identical ? ' · identical' : ''}`
                : ''
              : parts
                ? `${formatNumber(rows.length)} displayed rows${stats.added + stats.removed === 0 ? ' · identical' : ''}`
                : ''}
          </span>
          <Button size="sm" variant="ghost" onClick={close}>
            Close
          </Button>
        </div>
      </div>
    </Modal>
  );
}
