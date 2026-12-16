import { useEffect, useRef, useState } from 'react';
import { Activity, CheckCircle2, Copy, Download, FileSearch, FolderOpen, Loader2, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import { useAppStore, type AnalysisTarget } from '../../store/app';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Controls';
import { scanJsonSource, type ScanResult } from '../../lib/json/scanClient';
import { LIMITS, LIMIT_LABELS } from '../../lib/limits';
import { copyText, downloadText, formatBytes, formatNumber } from '../../lib/utils';
import { openFile, openUrl } from '../../commands';

interface Progress {
  bytes: number;
  total: number;
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: 'warn' }) {
  return (
    <div className="rounded-lg border border-line bg-surface-2 px-2.5 py-2">
      <div className="text-[10px] uppercase tracking-wide text-fg-subtle">{label}</div>
      <div className={`text-sm font-semibold tabular ${tone === 'warn' ? 'text-warn' : 'text-fg'}`}>{value}</div>
    </div>
  );
}

function sourceName(target: AnalysisTarget): string {
  if (target.kind === 'file') return target.file.name || 'document.json';
  try {
    const parsed = new URL(target.url);
    return decodeURIComponent(parsed.pathname.split('/').filter(Boolean).pop() || parsed.hostname);
  } catch {
    return 'remote.json';
  }
}

export function AnalyzeDialog() {
  const open = useAppStore((state) => state.dialog === 'analyze');
  const target = useAppStore((state) => state.analysisTarget);
  const setDialog = useAppStore((state) => state.setDialog);
  const setAnalysisTarget = useAppStore((state) => state.setAnalysisTarget);
  const [progress, setProgress] = useState<Progress>({ bytes: 0, total: target?.kind === 'file' ? target.file.size : 0 });
  const [result, setResult] = useState<ScanResult | null>(null);
  const [scanning, setScanning] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!open || !target) return;
    const abort = new AbortController();
    controller.current = abort;
    const startedAt = performance.now();
    setResult(null);
    setScanning(true);
    setElapsedMs(0);
    setProgress({ bytes: 0, total: target.kind === 'file' ? target.file.size : 0 });
    const ticker = setInterval(() => setElapsedMs(performance.now() - startedAt), 200);
    void scanJsonSource(target.kind === 'file' ? { kind: 'file', file: target.file } : { kind: 'url', url: target.url }, {
      signal: abort.signal,
      onProgress: (bytes, total) => setProgress({ bytes, total }),
    })
      .then((outcome) => {
        if (!abort.signal.aborted) setResult(outcome);
      })
      .catch((error: unknown) => {
        if ((error as Error).name === 'AbortError') return;
        setResult({
          valid: false,
          stats: {
            bytes: 0, nodes: 0, objects: 0, arrays: 0, strings: 0, numbers: 0, booleans: 0, nulls: 0, keys: 0, maxDepth: 0,
            duplicateKeys: 0, duplicateOffsets: [], duplicateSamples: [], duplicateCheckLimited: false, elapsedMs: 0,
          },
          message: error instanceof Error ? error.message : String(error),
        });
      })
      .finally(() => {
        if (!abort.signal.aborted) setScanning(false);
      });
    return () => {
      clearInterval(ticker);
      abort.abort();
    };
  }, [open, target]);

  const close = () => {
    controller.current?.abort();
    setDialog(null);
    setAnalysisTarget(null);
  };

  if (!open || !target) return null;

  const name = sourceName(target);
  const fileSize = target.kind === 'file' ? target.file.size : 0;
  const knownSize = result?.stats.bytes || progress.total || fileSize;
  const percent = progress.total ? Math.min(100, (progress.bytes / progress.total) * 100) : null;
  const scanningElapsed = ((result ? result.stats.elapsedMs : elapsedMs) / 1000).toFixed(1);
  const throughput = result && result.stats.elapsedMs > 0 ? result.stats.bytes / 1024 / 1024 / (result.stats.elapsedMs / 1000) : 0;
  const canEdit =
    target.kind === 'file'
      ? target.file.size <= LIMITS.editableBytes
      : result?.valid === true && result.stats.bytes <= LIMITS.editableBytes;
  const duplicateSamples = result?.stats.duplicateSamples ?? [];

  const openInEditor = () => {
    if (target.kind === 'file') {
      const file = target.file;
      close();
      void openFile(file);
      return;
    }
    // The analyzer already knows this URL fits the editing limit; load it into the editor.
    const url = target.url;
    close();
    void openUrl(url)
      .then((opened) => {
        if (opened) toast.success('Document loaded from URL');
      })
      .catch((error: unknown) => toast.error('Could not fetch the URL', { description: error instanceof Error ? error.message : String(error) }));
  };

  const summary = result
    ? [
        name,
        `${formatBytes(result.stats.bytes)} · ${result.valid ? 'valid JSON' : 'invalid JSON'}`,
        result.valid
          ? `${formatNumber(result.stats.nodes)} nodes · depth ${result.stats.maxDepth} · ${formatNumber(result.stats.objects)} objects · ${formatNumber(result.stats.arrays)} arrays · ${formatNumber(result.stats.keys)} keys · ${formatNumber(result.stats.duplicateKeys)} duplicate keys${duplicateSamples.length ? ` (e.g. ${duplicateSamples[0].path})` : ''}`
          : result.message,
      ].join('\n')
    : '';

  const downloadReport = () => {
    if (!result) return;
    const report = {
      generator: 'JSON Studio — large-file analyzer',
      generatedAt: new Date().toISOString(),
      source: target.kind === 'file' ? { kind: 'file', name, size: target.file.size } : { kind: 'url', url: target.url },
      valid: result.valid,
      error: result.valid ? undefined : result.message,
      errorOffset: result.valid ? undefined : result.bytes,
      stats: result.stats,
    };
    const base = name.replace(/\.[^.]+$/, '');
    downloadText(`${base}.report.json`, JSON.stringify(report, null, 2));
    toast.success('Report downloaded');
  };

  const duplicates = result?.stats.duplicateKeys ?? 0;

  return (
    <Modal
      open={open}
      onOpenChange={(value) => !value && close()}
      title="Analyze large JSON"
      description="Streams a file or URL through a worker — no full object model is built, so very large documents can be validated without running out of memory."
      size="lg"
      footer={
        <>
          <span className="hidden text-[11px] text-fg-subtle lg:mr-auto lg:inline">
            Editing limit: {LIMIT_LABELS.editable} · streaming limit: {LIMIT_LABELS.maxImport}
          </span>
          {result && (
            <>
              <Button variant="ghost" icon={<Copy />} onClick={() => void copyText(summary).then((ok) => ok && toast.success('Summary copied'))}>
                Copy summary
              </Button>
              <Button variant="ghost" icon={<Download />} onClick={downloadReport}>
                Download report
              </Button>
            </>
          )}
          {canEdit && result?.valid && (
            <Button variant="secondary" icon={<FolderOpen />} onClick={openInEditor}>
              Open in editor
            </Button>
          )}
          <Button variant="primary" onClick={close}>
            {scanning ? 'Cancel' : 'Close'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-3 rounded-xl border border-line bg-surface-2 p-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
            <FileSearch className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium text-fg">{name}</div>
            <div className="truncate text-[11px] text-fg-subtle">
              {target.kind === 'url' ? target.url : `${formatBytes(fileSize)}${target.file.type ? ` · ${target.file.type}` : ''}`}
            </div>
          </div>
          {result ? (
            result.valid ? (
              <Badge tone="ok">
                <CheckCircle2 className="h-3 w-3" /> valid
              </Badge>
            ) : (
              <Badge tone="err">
                <TriangleAlert className="h-3 w-3" /> invalid
              </Badge>
            )
          ) : (
            <Badge tone="accent">
              <Loader2 className="h-3 w-3 animate-spin" /> {progress.bytes === 0 ? 'connecting' : 'scanning'}
            </Badge>
          )}
        </div>

        {scanning && (
          <div className="flex flex-col gap-2">
            <div className="h-2 overflow-hidden rounded-full bg-surface-3">
              {percent === null ? (
                <div className="h-full w-1/3 animate-pulse rounded-full bg-accent" />
              ) : (
                <div className="h-full rounded-full bg-accent transition-[width] duration-150" style={{ width: `${percent}%` }} />
              )}
            </div>
            <div className="flex items-center justify-between text-[11px] text-fg-subtle tabular">
              <span>
                {formatBytes(progress.bytes)}
                {progress.total ? ` / ${formatBytes(progress.total)} · ${percent?.toFixed(1)}%` : ' streamed'}
              </span>
              <span>{scanningElapsed} s</span>
            </div>
          </div>
        )}

        {result && (
          <>
            {!result.valid && (
              <div className="rounded-lg border border-err/30 bg-err/10 p-3 text-xs text-err">
                <div className="font-medium">Not valid JSON</div>
                <div className="mt-0.5 break-words">{result.message}</div>
                {typeof result.bytes === 'number' && result.bytes > 0 && <div className="mt-1 text-fg-muted">Failed near byte {formatNumber(result.bytes)}.</div>}
              </div>
            )}
            {result.valid && duplicates > 0 && (
              <div className="rounded-lg border border-warn/30 bg-warn/10 p-3 text-xs text-warn">
                <div className="font-medium">
                  {formatNumber(duplicates)} duplicate object key{duplicates === 1 ? '' : 's'} found
                </div>
                <div className="mt-0.5 leading-relaxed">
                  When an editor opens this document, JSON semantics keep only the last value for each duplicate key.
                  {duplicateSamples.length > 0 && (
                    <>
                      {' '}
                      Reported at{' '}
                      {duplicateSamples
                        .slice(0, 5)
                        .map((sample) => `${sample.path} (byte ${formatNumber(sample.offset)})`)
                        .join(', ')}
                      {duplicates > duplicateSamples.length ? ` and ${formatNumber(duplicates - duplicateSamples.length)} more` : ''}.
                    </>
                  )}
                  {result.stats.duplicateCheckLimited && ' Duplicate checking was capped for a very large object, so later duplicates may not be counted.'}
                </div>
              </div>
            )}
            {result.valid && (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <Stat label="Nodes" value={formatNumber(result.stats.nodes)} />
                <Stat label="Depth" value={formatNumber(result.stats.maxDepth)} />
                <Stat label="Objects" value={formatNumber(result.stats.objects)} />
                <Stat label="Arrays" value={formatNumber(result.stats.arrays)} />
                <Stat label="Strings" value={formatNumber(result.stats.strings)} />
                <Stat label="Numbers" value={formatNumber(result.stats.numbers)} />
                <Stat label="Booleans" value={formatNumber(result.stats.booleans)} />
                <Stat label="Nulls" value={formatNumber(result.stats.nulls)} />
                <Stat label="Keys" value={formatNumber(result.stats.keys)} />
                <Stat label="Duplicate keys" value={result.stats.duplicateCheckLimited ? `${formatNumber(duplicates)}+` : formatNumber(duplicates)} tone={duplicates > 0 ? 'warn' : undefined} />
                <Stat label="Size" value={formatBytes(result.stats.bytes)} />
                <Stat label="Elapsed" value={`${(result.stats.elapsedMs / 1000).toFixed(1)} s`} />
                <Stat label="Speed" value={`${throughput.toFixed(0)} MB/s`} />
              </div>
            )}
            <div className="flex items-start gap-2 rounded-lg border border-line bg-surface-2 p-2.5 text-[11px] leading-relaxed text-fg-muted">
              <Activity className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
              <span>
                Streaming mode validates syntax, counts nodes and checks for duplicate keys without building objects. Duplicate checks compare raw key bytes exactly (escaped equivalents such as &quot;a&quot; and &quot;\u0061&quot; are not merged; tracking is capped at 100,000 keys / 4 MB per object). Interactive editing is available up to{' '}
                <b className="text-fg">{LIMIT_LABELS.editable}</b>
                {knownSize > LIMITS.editableBytes ? (
                  <> — this document is {formatBytes(knownSize)}. Browsers cannot hold a 512 MB JSON object graph in memory, so larger documents are analysis-only. Split the file if you need to edit it.</>
                ) : null}
              </span>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
