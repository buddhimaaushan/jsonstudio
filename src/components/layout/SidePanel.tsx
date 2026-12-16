import { useEffect, useRef, useState } from 'react';
import { ChevronRight, Copy, FilePlus2, Gauge, Play, RefreshCw, X, FileJson, CircleAlert, CheckCircle2, Terminal } from 'lucide-react';
import { toast } from 'sonner';
import { useAppStore } from '../../store/app';
import { useTreeModel } from '../../model/useTreeModel';
import { currentValue, getModel } from '../../model/registry';
import { flushEditor } from '../../model/editorRegistry';
import { revealPathInTree } from '../tree/reveal';
import { parseDocument } from '../../commands';
import { queryLanguages, runQuery, type QueryLanguage } from '../../lib/json/query';
import { validateSchema } from '../../lib/json/schemaClient';
import { statsIter } from '../../lib/json/stats';
import { byteLength, copyText, formatCount, formatBytes, formatNumber, runSliced } from '../../lib/utils';
import { stringifySync } from '../../lib/json/format';
import { parsePointer } from '../../lib/json/types';
import { Button } from '../ui/Button';
import { Segmented, Select, Spinner, Badge } from '../ui/Controls';
import { Tip } from '../ui/Tooltip';
import { Textarea } from '../ui/Controls';

export function SidePanel() {
  const panel = useAppStore((state) => state.panel);
  const setPanel = useAppStore((state) => state.setPanel);
  if (!panel) return null;
  return (
    <aside className="absolute inset-y-0 right-0 z-30 flex w-[min(400px,92vw)] shrink-0 flex-col border-l border-line bg-surface shadow-panel animate-slide-in-right lg:static lg:w-[400px] lg:shadow-none">
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-line px-2">
        <Segmented
          size="xs"
          value={panel}
          onChange={(next) => setPanel(next)}
          options={[
            { value: 'query', label: 'Query', icon: <Terminal /> },
            { value: 'schema', label: 'Schema', icon: <FileJson /> },
            { value: 'stats', label: 'Stats', icon: <Gauge /> },
          ]}
        />
        <div className="flex-1" />
        <button type="button" aria-label="Close panel" className="rounded-md p-1.5 text-fg-subtle hover:bg-surface-hover hover:text-fg" onClick={() => setPanel(null)}>
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {panel === 'query' && <QueryPanel />}
        {panel === 'schema' && <SchemaPanel />}
        {panel === 'stats' && <StatsPanel />}
      </div>
    </aside>
  );
}

/* -------------------------------- query -------------------------------- */

async function resolveValue(docId: string): Promise<import('../../lib/json/types').JsonValue | undefined> {
  flushEditor(docId);
  let doc = useAppStore.getState().docs.find((entry) => entry.id === docId);
  if (!doc) return undefined;
  let value = currentValue(doc);
  if (value === undefined) {
    await parseDocument(docId, { silent: true });
    doc = useAppStore.getState().docs.find((entry) => entry.id === docId);
    value = doc ? currentValue(doc) : undefined;
  }
  return value;
}

function QueryPanel() {
  const activeId = useAppStore((state) => state.activeId);
  const [language, setLanguage] = useState<QueryLanguage>('jsonpath');
  const [expression, setExpression] = useState('$..*');
  const [values, setValues] = useState<unknown[]>([]);
  const [paths, setPaths] = useState<(import('../../lib/json/types').JsonPath)[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ran, setRan] = useState(false);
  const [truncated, setTruncated] = useState(false);
  const [running, setRunning] = useState(false);
  const request = useRef(0);

  useEffect(() => {
    request.current++;
    setRan(false);
    setRunning(false);
    setValues([]);
    setPaths(null);
    setError(null);
    setTruncated(false);
    return () => {
      request.current++;
    };
  }, [activeId]);

  const run = async () => {
    if (!activeId) return;
    const runId = ++request.current;
    let doc = useAppStore.getState().docs.find((entry) => entry.id === activeId);
    if (!doc) return;
    let value = currentValue(doc);
    if (value === undefined) {
      await parseDocument(doc.id, { silent: true });
      if (runId !== request.current) return;
      doc = useAppStore.getState().docs.find((entry) => entry.id === activeId);
      value = doc ? currentValue(doc) : undefined;
    }
    if (value === undefined) {
      setError('The document is not valid JSON.');
      return;
    }
    setRunning(true);
    void runQuery(value, language, expression)
      .then((result) => {
        if (runId !== request.current) return;
        setValues(result.values);
        setPaths(result.paths);
        setError(null);
        setRan(true);
        setTruncated(result.truncated);
        toast.message(`${result.values.length} result${result.values.length === 1 ? '' : 's'} in ${Math.round(result.elapsed)} ms`);
      })
      .catch((err: unknown) => {
        if (runId !== request.current) return;
        setError(err instanceof Error ? err.message : String(err));
        setValues([]);
        setPaths(null);
        setRan(false);
      })
      .finally(() => {
        if (runId === request.current) setRunning(false);
      });
  };

  const output = () => {
    if (values.length === 0) return 'null';
    if (values.length === 1) return stringifySync(values[0], { indent: 2 });
    return stringifySync(values, { indent: 2 });
  };

  const languageDef = queryLanguages.find((entry) => entry.id === language)!;

  return (
    <div className="flex flex-col gap-3 p-3">
      <div className="flex items-center gap-2">
        <Select
          size="sm"
          value={language}
          onChange={(next) => setLanguage(next as QueryLanguage)}
          options={queryLanguages.map((entry) => ({ value: entry.id, label: entry.label }))}
          className="w-40"
        />
        <span className="text-[11px] text-fg-subtle">{languageDef.hint}</span>
      </div>
      <div className="flex gap-2">
        <Textarea
          value={expression}
          onChange={(event) => setExpression(event.target.value)}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              run();
            }
          }}
          rows={3}
          spellCheck={false}
          placeholder={languageDef.placeholder}
          className="font-mono text-[12px] leading-relaxed"
        />
      </div>
      <div className="flex items-center gap-2">
        <Button size="sm" variant="primary" icon={running ? <Spinner className="text-accent-fg" /> : <Play />} onClick={run} disabled={!activeId || running}>
          Run
        </Button>
        <span className="text-[11px] text-fg-subtle">Ctrl+Enter</span>
        <div className="flex-1" />
        <Button size="xs" variant="ghost" onClick={() => setExpression('')} disabled={!expression}>
          Clear
        </Button>
      </div>
      <div className="flex flex-wrap gap-1">
        {languageDef.examples.map((example) => (
          <button
            key={example}
            type="button"
            onClick={() => setExpression(example)}
            className="max-w-full truncate rounded-md border border-line bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] text-fg-muted hover:border-line-strong hover:text-fg"
          >
            {example}
          </button>
        ))}
      </div>
      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-err/30 bg-err/10 p-2 text-xs text-err">
          <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span className="break-words">{error}</span>
        </div>
      )}
      {ran && !error && (
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <Badge tone="accent">{formatNumber(values.length)} result{values.length === 1 ? '' : 's'}</Badge>
            {truncated && <Badge tone="warn">limited to first {formatNumber(values.length)}</Badge>}
            <div className="flex-1" />
            <Tip content="Copy result as JSON">
              <Button size="icon-xs" variant="ghost" aria-label="Copy result" onClick={() => void copyText(output()).then((ok) => ok && toast.success('Result copied'))}>
                <Copy />
              </Button>
            </Tip>
            <Tip content="Open the result in a new document">
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label="Open result as document"
                onClick={() => {
                  const store = useAppStore.getState();
                  const id = store.createDoc({ text: output(), name: 'query-result.json', source: { kind: 'blank' }, savedText: output() });
                  void parseDocument(id);
                }}
              >
                <FilePlus2 />
              </Button>
            </Tip>
          </div>
          <pre className="max-h-64 overflow-auto rounded-lg border border-line bg-bg p-2 font-mono text-[11px] leading-relaxed text-fg">
            {describe(values)}
          </pre>
          {paths && (
            <div className="flex flex-col gap-1">
              <span className="text-[11px] font-medium uppercase tracking-wide text-fg-subtle">Paths</span>
              {paths.slice(0, 100).map((path, index) => {
                const pointer = path.map((segment) => `/${String(segment).replace(/~/g, '~0').replace(/\//g, '~1')}`).join('');
                return (
                  <button
                    key={`${pointer}-${index}`}
                    type="button"
                    onClick={() => activeId && void revealPathInTree(activeId, path)}
                    className="group flex items-center gap-1 rounded-md px-1.5 py-1 text-left font-mono text-[11px] text-fg-muted hover:bg-surface-hover hover:text-fg"
                  >
                    <ChevronRight className="h-3 w-3 shrink-0 text-fg-subtle group-hover:text-accent" />
                    <span className="truncate">{pointer || '/'}</span>
                  </button>
                );
              })}
              {paths.length > 100 && <span className="px-1.5 text-[11px] text-fg-subtle">+ {formatCount(paths.length - 100)} more</span>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function describe(values: unknown[]): string {
  if (!values.length) return 'No results';
  const chunks: string[] = [];
  let size = 0;
  for (const value of values) {
    const text = stringifySync(value, { indent: 2 });
    if (size + text.length > 20_000) {
      chunks.push('…');
      break;
    }
    chunks.push(text);
    size += text.length;
  }
  const body = values.length === 1 ? chunks[0] : `[\n${chunks.join(',\n')}\n]`;
  return values.length > chunks.length ? `${body}\n\n… ${values.length - chunks.length} more results` : body;
}

/* -------------------------------- schema -------------------------------- */

function SchemaPanel() {
  const schema = useAppStore((state) => state.schema);
  const setSchema = useAppStore((state) => state.setSchema);
  const activeId = useAppStore((state) => state.activeId);
  const doc = useAppStore((state) => state.docs.find((entry) => entry.id === state.activeId));
  const model = useTreeModel(doc ?? null);
  // The model that currently carries schema error markers (may differ from the render's model
  // while parsing, and belongs to the old document after a tab switch).
  const errorsModel = useRef<import('../../model/TreeModel').TreeModel | null>(null);
  const request = useRef(0);
  const clearModelErrors = () => {
    errorsModel.current?.setErrors(new Map());
    errorsModel.current = null;
  };

  // Validation results (and markers) belong to the document they were produced for.
  useEffect(() => {
    request.current++;
    clearModelErrors();
    setSchema({ status: 'idle', issues: [], message: '' });
    return () => {
      request.current++;
      clearModelErrors();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, setSchema]);

  const validate = async () => {
    if (!activeId) return;
    const runId = ++request.current;
    clearModelErrors();
    let parsed: unknown;
    try {
      parsed = JSON.parse(schema.text);
    } catch (error) {
      setSchema({ status: 'error', message: `Schema is not valid JSON: ${(error as Error).message}`, issues: [] });
      return;
    }
    const value = await resolveValue(activeId);
    if (runId !== request.current) return;
    if (value === undefined) {
      setSchema({ status: 'error', message: 'The document is not valid JSON – fix it first.', issues: [] });
      return;
    }
    setSchema({ status: 'validating', message: '', issues: [] });
    const result = await validateSchema(parsed, value).catch((error: unknown) => ({
      ok: false as const,
      message: error instanceof Error ? error.message : String(error),
    }));
    if (runId !== request.current) return;
    if (!result.ok) {
      setSchema({ status: 'error', message: result.message, issues: [] });
      return;
    }
    setSchema({ status: 'done', issues: result.issues, message: '' });
    const targetModel = getModel(activeId) ?? model;
    if (targetModel) {
      const map = new Map<string, string>();
      for (const issue of result.issues) if (!map.has(issue.path)) map.set(issue.path, `${issue.message} (${issue.keyword})`);
      targetModel.setErrors(map);
      errorsModel.current = map.size > 0 ? targetModel : null;
      if (result.issues.length === 0) setSchema({ enabled: true });
    }
  };

  const clearIssues = () => {
    clearModelErrors();
    setSchema({ status: 'idle', issues: [], message: '' });
  };

  return (
    <div className="flex flex-col gap-3 p-3">
      <div className="flex items-center gap-2 text-xs text-fg-muted">
        <span className="flex-1">Validate against JSON Schema draft-07, 2019-09 or 2020-12 (picked from $schema; draft-07 by default).</span>
      </div>
      <Textarea
        value={schema.text}
        onChange={(event) => {
          clearModelErrors();
          setSchema({ text: event.target.value, status: 'idle', issues: [] });
        }}
        rows={10}
        spellCheck={false}
        className="font-mono text-[12px] leading-relaxed"
        placeholder='{ "$schema": "http://json-schema.org/draft-07/schema#", "type": "object" }'
      />
      <div className="flex items-center gap-2">
        <Button size="sm" variant="primary" icon={schema.status === 'validating' ? <Spinner className="text-accent-fg" /> : <CheckCircle2 />} onClick={() => void validate()} disabled={!activeId || schema.status === 'validating'}>
          Validate
        </Button>
        <Button size="sm" variant="ghost" onClick={clearIssues}>
          Clear
        </Button>
      </div>
      {schema.status === 'error' && <div className="rounded-lg border border-err/30 bg-err/10 p-2 text-xs break-words text-err">{schema.message}</div>}
      {schema.status === 'done' && schema.issues.length === 0 && (
        <div className="flex items-center gap-2 rounded-lg border border-ok/30 bg-ok/10 p-2 text-xs text-ok">
          <CheckCircle2 className="h-3.5 w-3.5" /> Valid – the document matches the schema.
        </div>
      )}
      {schema.status === 'done' && schema.issues.length > 0 && (
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <Badge tone="err">{formatNumber(schema.issues.length)} issue{schema.issues.length === 1 ? '' : 's'}</Badge>
            <span className="text-[11px] text-fg-subtle">Click an issue to reveal it in the tree.</span>
          </div>
          <div className="max-h-72 overflow-y-auto rounded-lg border border-line">
            {schema.issues.map((issue, index) => (
              <button
                key={`${issue.path}-${index}`}
                type="button"
                onClick={() => {
                  const path = parsePointer(issue.path);
                  if (path && activeId) void revealPathInTree(activeId, path);
                }}
                className="flex w-full flex-col gap-0.5 border-b border-line px-2 py-1.5 text-left last:border-b-0 hover:bg-surface-hover"
              >
                <span className="font-mono text-[11px] text-accent">{issue.path}</span>
                <span className="text-[11px] text-fg-muted">{issue.message}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/* -------------------------------- stats -------------------------------- */

function StatsPanel() {
  const doc = useAppStore((state) => state.docs.find((entry) => entry.id === state.activeId));
  const model = useTreeModel(doc ?? null);
  const value = doc ? currentValue(doc) : undefined;
  const [stats, setStats] = useState<import('../../lib/json/stats').JsonStats | null>(null);
  const [running, setRunning] = useState(false);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (value === undefined) {
      setStats(null);
      setRunning(false);
      return;
    }
    let cancelled = false;
    flushEditor(doc?.id ?? '');
    setRunning(true);
    const iterator = statsIter(value, doc?.text.length ?? 0);
    void runSliced(iterator, () => cancelled).then((outcome) => {
      if (cancelled) return;
      if (outcome.done && outcome.value) setStats(outcome.value);
      setRunning(false);
    });
    return () => {
      cancelled = true;
    };
  }, [value, doc?.id, doc?.text.length, model?.version, nonce]);

  if (value === undefined) {
    return <div className="p-4 text-xs text-fg-subtle">{doc ? 'Waiting for the document to be parsed…' : 'Open a valid JSON document to see statistics.'}</div>;
  }

  const rows: [string, string][] = stats
    ? [
        ['Size (UTF-8)', formatBytes(byteLength(doc?.text ?? ''))],
        ['Nodes', formatNumber(stats.nodes)],
        ['Objects', formatNumber(stats.objects)],
        ['Arrays', formatNumber(stats.arrays)],
        ['Strings', formatNumber(stats.strings)],
        ['Numbers', formatNumber(stats.numbers)],
        ...(stats.bigNumbers ? ([['BigInts (lossless)', formatNumber(stats.bigNumbers)]] as [string, string][]) : []),
        ['Booleans', formatNumber(stats.booleans)],
        ['Nulls', formatNumber(stats.nulls)],
        ['Keys', formatNumber(stats.keys)],
        ['Unique keys', formatNumber(stats.uniqueKeys) + (stats.uniqueKeys >= 50000 ? '+' : '')],
        ['Max depth', formatNumber(stats.maxDepth)],
        ['Longest string', formatNumber(stats.longestString)],
        ['Number range', stats.minNumber === null ? '–' : `${stats.minNumber} … ${stats.maxNumber}`],
      ]
    : [];

  return (
    <div className="flex flex-col gap-3 p-3">
      {running && !stats && (
        <div className="flex items-center gap-2 text-xs text-fg-muted">
          <Spinner /> Analyzing document…
        </div>
      )}
      {stats && (
        <>
          <div className="grid grid-cols-2 gap-2">
            {[
              { label: 'Nodes', value: formatCount(stats.nodes) },
              { label: 'Depth', value: formatNumber(stats.maxDepth) },
              { label: 'Objects', value: formatCount(stats.objects) },
              { label: 'Arrays', value: formatCount(stats.arrays) },
            ].map((card) => (
              <div key={card.label} className="rounded-xl border border-line bg-surface-2 p-2.5">
                <div className="text-[11px] uppercase tracking-wide text-fg-subtle">{card.label}</div>
                <div className="text-lg font-semibold text-fg tabular">{card.value}</div>
              </div>
            ))}
          </div>
          <div className="overflow-hidden rounded-xl border border-line">
            {rows.map(([label, value], index) => (
              <div key={label} className={`flex items-center justify-between px-3 py-1.5 text-xs ${index % 2 ? 'bg-surface-2/50' : ''}`}>
                <span className="text-fg-muted">{label}</span>
                <span className="font-mono text-fg tabular">{value}</span>
              </div>
            ))}
          </div>
          <Button
            size="xs"
            variant="ghost"
            icon={<RefreshCw />}
            onClick={() => {
              setStats(null);
              setRunning(false);
              setNonce((current) => current + 1);
            }}
            className="self-start"
          >
            Refresh
          </Button>
        </>
      )}
    </div>
  );
}
