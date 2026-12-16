import { Braces, FilePlus2, FolderOpen, Globe, Keyboard, Sparkles, Upload, Zap, Shield, ListTree } from 'lucide-react';
import { Button } from '../ui/Button';
import { openSample, newDocument, openFile } from '../../commands';
import { samples } from '../../lib/json/samples';
import { useAppStore } from '../../store/app';
import { useState, type DragEvent } from 'react';
import { runCommand } from '../../commandList';
import { MOD_LABEL } from '../../lib/utils';

export function EmptyWorkspace() {
  const [dropping, setDropping] = useState(false);

  const handleDrop = (event: DragEvent) => {
    event.preventDefault();
    setDropping(false);
    const files = [...event.dataTransfer.files];
    void (async () => {
      for (const file of files) await openFile(file);
    })();
  };

  return (
    <div className="app-shell relative flex min-h-0 flex-1 items-center justify-center overflow-auto p-6">
      <div className="w-full max-w-3xl">
        <div className="mb-8 flex flex-col items-center text-center">
          <div className="brand-gradient mb-4 flex h-14 w-14 items-center justify-center rounded-2xl text-white shadow-panel">
            <Braces className="h-7 w-7" />
          </div>
          <h1 className="text-balance text-3xl font-semibold tracking-tight text-fg">JSON Studio</h1>
          <p className="mt-2 max-w-lg text-balance text-sm leading-relaxed text-fg-muted">
            A fast, beautiful JSON workspace. Code, tree, form and table views, query and validation tools – all running entirely in your browser.
          </p>
          <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-[11px] text-fg-subtle">
            <span className="inline-flex items-center gap-1"><Zap className="h-3 w-3 text-accent" /> Handles huge documents</span>
            <span className="inline-flex items-center gap-1"><Shield className="h-3 w-3 text-ok" /> Nothing leaves your device</span>
            <span className="inline-flex items-center gap-1"><ListTree className="h-3 w-3 text-info" /> No account needed</span>
          </div>
        </div>

        <div
          onDragOver={(event) => {
            event.preventDefault();
            setDropping(true);
          }}
          onDragLeave={() => setDropping(false)}
          onDrop={handleDrop}
          className={`flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed p-8 transition-colors ${
            dropping ? 'border-accent bg-accent-soft' : 'border-line-strong bg-surface/60 hover:border-accent/50'
          }`}
        >
          <Upload className={`h-8 w-8 ${dropping ? 'text-accent' : 'text-fg-subtle'}`} />
          <div className="text-center">
            <p className="text-sm font-medium text-fg">Drop a JSON file here</p>
            <p className="mt-0.5 text-xs text-fg-subtle">or open from a file, URL, clipboard or a sample</p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button variant="primary" icon={<FolderOpen />} onClick={() => useAppStore.getState().setDialog('open')}>
              Open file
            </Button>
            <Button variant="secondary" icon={<FilePlus2 />} onClick={() => newDocument()}>
              New document
            </Button>
            <Button
              variant="ghost"
              icon={<Globe />}
              onClick={() => {
                const store = useAppStore.getState();
                store.setOpenDialogTab('url');
                store.setDialog('open');
              }}
            >
              Open URL
            </Button>
          </div>
        </div>

        <div className="mt-6">
          <div className="mb-2 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">
            <Sparkles className="h-3.5 w-3.5" /> Try a sample
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {samples.slice(0, 6).map((sample) => (
              <button
                key={sample.id}
                type="button"
                onClick={() => openSample(sample.id)}
                className="group flex flex-col gap-1 rounded-xl border border-line bg-surface-2 p-3 text-left transition-all hover:-translate-y-0.5 hover:border-accent/50 hover:shadow-soft focus-ring"
              >
                <span className="flex items-center gap-1.5 text-[13px] font-medium text-fg">
                  <span className="h-1.5 w-1.5 rounded-full bg-accent" />
                  {sample.name}
                </span>
                <span className="text-[11px] leading-relaxed text-fg-muted">{sample.description}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-3 text-[11px] text-fg-subtle">
          <span className="inline-flex items-center gap-1.5">
            <Keyboard className="h-3.5 w-3.5" />
            Press <kbd className="kbd">{MOD_LABEL}</kbd> <kbd className="kbd">K</kbd> for all commands
          </span>
          <span>·</span>
          <button type="button" className="hover:text-fg" onClick={() => runCommand('app.shortcuts')}>
            Keyboard shortcuts
          </button>
          <span>·</span>
          <button type="button" className="hover:text-fg" onClick={() => runCommand('app.about')}>
            About
          </button>
        </div>
      </div>
    </div>
  );
}
