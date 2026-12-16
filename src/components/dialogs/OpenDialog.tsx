import { useEffect, useRef, useState } from 'react';
import { FileJson, FolderOpen, Globe, ClipboardPaste, Loader2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { useAppStore } from '../../store/app';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Input, Textarea, Badge } from '../ui/Controls';
import { samples } from '../../lib/json/samples';
import { openFile, openSample, openUrl, analyzeUrl, newDocument, parseDocument } from '../../commands';
import { detectFormat, importFrom } from '../../lib/json/convert';
import { formatBytes, readClipboardText } from '../../lib/utils';

type Tab = 'file' | 'url' | 'paste' | 'samples';

export function OpenDialog() {
  const open = useAppStore((state) => state.dialog === 'open');
  const setDialog = useAppStore((state) => state.setDialog);
  const [tab, setTab] = useState<Tab>('file');
  const [url, setUrl] = useState('');
  const [paste, setPaste] = useState('');
  const [busy, setBusy] = useState(false);
  const [dropping, setDropping] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setTab(useAppStore.getState().openDialogTab);
      useAppStore.getState().setOpenDialogTab('file');
    }
  }, [open]);

  const close = () => setDialog(null);

  const handleFile = async (file: File) => {
    setBusy(true);
    try {
      const opened = await openFile(file);
      // Oversized files switch the store to the streaming analyzer dialog; don't close it here.
      if (opened) toast.success(`Opened ${file.name}`, { description: formatBytes(file.size) });
    } catch (error) {
      toast.error('Could not open the file', { description: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(false);
    }
  };

  const handleUrl = async () => {
    if (!url.trim()) return;
    setBusy(true);
    try {
      const opened = await openUrl(url.trim());
      if (opened) {
        toast.success('Document loaded from URL');
        close();
      }
      // Otherwise openUrl handed the response to the analyzer (its dialog is already open).
    } catch (error) {
      toast.error('Could not fetch the URL', { description: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(false);
    }
  };

  const handlePaste = async () => {
    if (!paste.trim()) return;
    const format = detectFormat(paste);
    let text: string;
    try {
      text = format === 'json' ? paste : JSON.stringify(await importFrom(paste, format), null, 2);
    } catch (error) {
      toast.error('Could not parse the pasted text', { description: error instanceof Error ? error.message : String(error) });
      return;
    }
    const id = newDocument(text);
    void parseDocument(id);
    toast.success('Pasted as a new document');
    close();
  };

  const pasteFromClipboard = async () => {
    const text = await readClipboardText();
    if (!text) {
      toast.error('The clipboard is empty or access was blocked');
      return;
    }
    setPaste(text);
  };

  const tabs: { id: Tab; label: string; icon: React.ReactNode }[] = [
    { id: 'file', label: 'File', icon: <FolderOpen /> },
    { id: 'url', label: 'URL', icon: <Globe /> },
    { id: 'paste', label: 'Paste', icon: <ClipboardPaste /> },
    { id: 'samples', label: 'Samples', icon: <FileJson /> },
  ];

  return (
    <Modal open={open} onOpenChange={(value) => !value && close()} title="Open a document" description="Everything is processed locally in your browser – nothing is uploaded." size="lg">
      <div className="mb-4 flex flex-wrap items-center gap-1 border-b border-line pb-2">
        {tabs.map((entry) => (
          <button
            key={entry.id}
            type="button"
            onClick={() => setTab(entry.id)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[13px] font-medium transition-colors sm:px-2.5 [&>svg]:h-4 [&>svg]:w-4 ${
              tab === entry.id ? 'bg-accent-soft text-accent' : 'text-fg-muted hover:bg-surface-hover hover:text-fg'
            }`}
          >
            {entry.icon}
            {entry.label}
          </button>
        ))}
      </div>

      {tab === 'file' && (
        <div className="flex flex-col gap-3">
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            onDragOver={(event) => {
              event.preventDefault();
              setDropping(true);
            }}
            onDragLeave={() => setDropping(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDropping(false);
              const files = [...event.dataTransfer.files];
              void (async () => {
                for (const file of files) await handleFile(file);
              })();
            }}
            className={`flex h-44 flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed transition-colors ${
              dropping ? 'border-accent bg-accent-soft' : 'border-line-strong hover:border-accent/60 hover:bg-surface-hover'
            }`}
          >
            {busy ? <Loader2 className="h-8 w-8 animate-spin text-accent" /> : <Upload className="h-8 w-8 text-fg-subtle" />}
            <span className="text-sm font-medium text-fg">Drop a file here, or click to browse</span>
            <span className="text-xs text-fg-subtle">JSON, JSON5, YAML, XML, CSV, TSV, TOML or plain text · files over 128 MB open in the streaming analyzer</span>
          </button>
          <input
            ref={fileInput}
            type="file"
            accept=".json,.json5,.yaml,.yml,.xml,.csv,.tsv,.toml,.txt,application/json,text/plain"
            multiple
            className="hidden"
            onChange={(event) => {
              const files = [...(event.target.files ?? [])];
              event.target.value = '';
              void (async () => {
                for (const file of files) await handleFile(file);
              })();
            }}
          />
        </div>
      )}

      {tab === 'url' && (
        <div className="flex flex-col gap-3">
          <label className="text-xs font-medium text-fg-muted">Document URL</label>
          <div className="flex gap-2">
            <Input value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://api.example.com/data.json" onKeyDown={(event) => event.key === 'Enter' && void handleUrl()} />
            <Button variant="primary" onClick={() => void handleUrl()} disabled={!url.trim() || busy}>
              {busy ? 'Loading…' : 'Open'}
            </Button>
            <Button variant="secondary" onClick={() => analyzeUrl(url.trim())} disabled={!url.trim() || busy} title="Stream and validate without loading into the editor (up to 1 GB)">
              Analyze
            </Button>
          </div>
          <p className="text-xs text-fg-subtle">
            Requests run directly from your browser, so the server must allow cross-origin (CORS) requests. Responses larger than the 128 MB editing limit are streamed through the analyzer; use <b>Analyze</b> to validate any size up to 1 GB without loading it into the editor.
          </p>
        </div>
      )}

      {tab === 'paste' && (
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <label className="text-xs font-medium text-fg-muted">Paste a document</label>
            <div className="flex-1" />
            <Button size="xs" variant="ghost" icon={<ClipboardPaste />} onClick={() => void pasteFromClipboard()}>
              Paste from clipboard
            </Button>
          </div>
          <Textarea value={paste} onChange={(event) => setPaste(event.target.value)} rows={12} placeholder='{ "hello": "world" }' className="font-mono text-[12px]" spellCheck={false} />
          <div className="flex items-center gap-2">
            {paste && <Badge>{detectFormat(paste)}</Badge>}
            <div className="flex-1" />
            <Button variant="primary" onClick={() => void handlePaste()} disabled={!paste.trim()}>
              Open as new document
            </Button>
          </div>
        </div>
      )}

      {tab === 'samples' && (
        <div className="grid gap-2 sm:grid-cols-2">
          {samples.map((sample) => (
            <button
              key={sample.id}
              type="button"
              onClick={() => {
                openSample(sample.id);
                close();
              }}
              className="group flex flex-col items-start gap-1 rounded-xl border border-line bg-surface-2 p-3 text-left transition-all hover:border-accent/60 hover:bg-accent-soft/40 focus-ring"
            >
              <div className="flex w-full items-center gap-2">
                <FileJson className="h-4 w-4 text-accent" />
                <span className="truncate text-[13px] font-medium text-fg">{sample.name}</span>
                <span className="ml-auto">{sample.size === 'large' && <Badge tone="warn">large</Badge>}</span>
              </div>
              <span className="text-xs text-fg-muted">{sample.description}</span>
            </button>
          ))}
        </div>
      )}
    </Modal>
  );
}
