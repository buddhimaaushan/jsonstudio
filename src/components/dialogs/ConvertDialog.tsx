import { useEffect, useState } from 'react';
import { Download, Upload, Copy, Repeat, ArrowRight, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { useAppStore } from '../../store/app';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Select, Textarea, Badge } from '../ui/Controls';
import { formats, exportTo, importFrom, type FormatId } from '../../lib/json/convert';
import { currentValue } from '../../model/registry';
import { flushEditor } from '../../model/editorRegistry';
import { copyText, downloadText } from '../../lib/utils';
import { parseDocument } from '../../commands';

export function ConvertDialog() {
  const open = useAppStore((state) => state.dialog === 'convert');
  const setDialog = useAppStore((state) => state.setDialog);
  const doc = useAppStore((state) => state.docs.find((entry) => entry.id === state.activeId));
  const [direction, setDirection] = useState<'export' | 'import'>('export');
  const [format, setFormat] = useState<FormatId>('yaml');
  const [output, setOutput] = useState('');
  const [importText, setImportText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = () => setDialog(null);

  const definition = formats.find((entry) => entry.id === format);

  useEffect(() => {
    if (!open) return;
    if (direction !== 'export') {
      setBusy(false);
      return;
    }
    if (!doc) return;
    let cancelled = false;
    setBusy(true);
    setError(null);
    void (async () => {
      flushEditor(doc.id);
      const current = useAppStore.getState().docs.find((entry) => entry.id === doc.id) ?? doc;
      let value = currentValue(current);
      if (value === undefined) {
        await parseDocument(doc.id, { silent: true });
        const latest = useAppStore.getState().docs.find((entry) => entry.id === doc.id);
        value = latest ? currentValue(latest) : undefined;
      }
      if (cancelled) return;
      if (value === undefined) {
        setOutput('');
        setError('The document must be valid JSON before it can be converted.');
        setBusy(false);
        return;
      }
      try {
        const text = await exportTo(value, format);
        if (!cancelled) {
          setOutput(text);
          setError(null);
        }
      } catch (cause) {
        if (!cancelled) {
          setOutput('');
          setError(`Could not convert: ${cause instanceof Error ? cause.message : String(cause)}`);
        }
      } finally {
        if (!cancelled) setBusy(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, direction, doc, format]);

  const runImport = async () => {
    if (!importText.trim()) return;
    setBusy(true);
    try {
      const value = await importFrom(importText, format);
      const store = useAppStore.getState();
      const id = store.createDoc({ text: JSON.stringify(value, null, 2), name: `${format}-import.json`, source: { kind: 'paste' } });
      void parseDocument(id);
      toast.success(`Imported from ${definition?.label ?? format}`);
      close();
    } catch (error) {
      toast.error('Could not import', { description: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={(value) => !value && close()}
      title="Convert a document"
      description="Export the current document to another format, or import text from another format."
      size="lg"
      footer={
        direction === 'export' ? (
          <>
            <Button variant="ghost" icon={<Copy />} onClick={() => void copyText(output).then((ok) => ok && toast.success('Copied'))} disabled={!output || !!error || busy}>
              Copy
            </Button>
            <Button
              variant="primary"
              icon={<Download />}
              disabled={!output || !!error || !doc || busy}
              onClick={() => {
                if (!doc) return;
                const name = doc.name.replace(/\.json$/i, '') + `.${definition?.extensions[0] ?? 'txt'}`;
                downloadText(name, output, definition?.id === 'csv' ? 'text/csv' : 'text/plain');
              }}
            >
              Download
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button variant="primary" icon={<ArrowRight />} onClick={() => void runImport()} disabled={!importText.trim() || busy}>
              Import as new document
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-line bg-surface-3/60 p-0.5">
            <button
              type="button"
              onClick={() => {
                setDirection('export');
                setError(null);
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[13px] font-medium ${direction === 'export' ? 'bg-surface-2 text-fg shadow-soft' : 'text-fg-muted'}`}
            >
              <Download className="h-3.5 w-3.5" /> Export
            </button>
            <button
              type="button"
              onClick={() => {
                setDirection('import');
                setError(null);
                setBusy(false);
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[13px] font-medium ${direction === 'import' ? 'bg-surface-2 text-fg shadow-soft' : 'text-fg-muted'}`}
            >
              <Upload className="h-3.5 w-3.5" /> Import
            </button>
          </div>
          <span className="text-xs text-fg-muted">{direction === 'export' ? 'JSON → ' : `${definition?.label ?? ''} → JSON`}</span>
          <Select
            size="sm"
            value={format}
            onChange={(next) => setFormat(next as FormatId)}
            options={formats.map((entry) => ({ value: entry.id, label: entry.label }))}
            className="w-36"
          />
          {definition?.note && <Badge tone="warn">{definition.note}</Badge>}
        </div>
        {direction === 'export' ? (
          error ? (
            <div role="alert" className="rounded-lg border border-err/30 bg-err/10 p-3 text-xs text-err">
              {error}
            </div>
          ) : (
            <div className="relative">
              <Textarea
                readOnly
                aria-label={`Converted ${definition?.label ?? format} output`}
                value={output}
                rows={16}
                className="font-mono text-[12px] leading-relaxed"
                spellCheck={false}
              />
              {busy && (
                <div className="absolute inset-0 flex items-center justify-center gap-2 rounded-lg bg-surface/70 text-xs text-fg-muted backdrop-blur-sm">
                  <Loader2 className="h-4 w-4 animate-spin text-accent" /> Converting…
                </div>
              )}
            </div>
          )
        ) : (
          <Textarea
            value={importText}
            onChange={(event) => setImportText(event.target.value)}
            rows={16}
            aria-label={`Paste ${definition?.label ?? ''} to import`}
            placeholder={`Paste ${definition?.label ?? ''} here…`}
            className="font-mono text-[12px] leading-relaxed"
            spellCheck={false}
          />
        )}
        <p className="flex items-center gap-1.5 text-[11px] text-fg-subtle">
          <Repeat className="h-3.5 w-3.5" />
          Conversions run entirely in your browser. CSV exports arrays of objects; XML wraps the document in a &lt;root&gt; element.
        </p>
      </div>
    </Modal>
  );
}
