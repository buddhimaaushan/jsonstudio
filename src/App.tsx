import { useEffect, useRef } from 'react';
import { Toaster, toast } from 'sonner';
import { useAppStore } from './store/app';
import { useSettingsStore } from './store/settings';
import { loadSession, scheduleSave, forgetPersistedDoc, setDocsProvider, setPersistenceNotifier, markHistoryPersisted } from './store/persistence';
import { parseDocument, restorePersistedHistory, switchMode } from './commands';
import { runCommand } from './commandList';
import { readSharePayload, decodeShare } from './lib/json/share';
import { applyModelSettings } from './model/useTreeModel';
import { dropDoc, forgetDocumentState } from './model/registry';
import { dropDocHistory, peekDocHistory } from './model/docHistory';
import { forgetEditorState } from './model/editorRegistry';
import { AppHeader } from './components/layout/AppHeader';
import { TabBar } from './components/layout/TabBar';
import { Workspace } from './components/layout/Workspace';
import { StatusBar } from './components/layout/StatusBar';
import { SidePanel } from './components/layout/SidePanel';
import { EmptyWorkspace } from './components/layout/EmptyWorkspace';
import { CommandPalette } from './components/CommandPalette';
import { OpenDialog } from './components/dialogs/OpenDialog';
import { ConvertDialog } from './components/dialogs/ConvertDialog';
import { CompareDialog } from './components/dialogs/CompareDialog';
import { AnalyzeDialog } from './components/dialogs/AnalyzeDialog';
import { SettingsDialog, ShareDialog } from './components/dialogs/SettingsDialogs';
import { AboutDialog, ShortcutsDialog } from './components/dialogs/HelpDialogs';
import { GoToDialog, StringEditorDialog } from './components/dialogs/EditDialogs';
import { TooltipProvider } from './components/ui/Tooltip';
import { isTextInput, matchShortcut } from './lib/utils';

/** True when the event target is inside a mounted CodeMirror editor (defensive for non-Element targets). */
function inCodeMirror(target: EventTarget | null): boolean {
  return target instanceof Element && !!target.closest('.cm-editor');
}

const WELCOME = `{
  "welcome": "JSON Studio",
  "private": true,
  "clientSide": true,
  "views": ["code", "tree", "form", "table"],
  "features": {
    "format": true,
    "minify": true,
    "sortKeys": true,
    "repair": true,
    "search": true,
    "jsonpath": true,
    "jmespath": true,
    "schemaValidation": true,
    "convert": ["yaml", "toml", "xml", "csv", "query string"],
    "tabs": true,
    "splitView": true
  },
  "try": "Press Ctrl+K for the command palette"
}
`;

export default function App() {
  const hydrated = useAppStore((state) => state.hydrated);
  const activeId = useAppStore((state) => state.activeId);
  const docsCount = useAppStore((state) => state.docs.length);
  const theme = useSettingsStore((state) => state.theme);
  const initialized = useRef(false);
  const fullscreenBusy = useAppStore((state) => state.busy);

  /* ------------------------------ bootstrap ------------------------------ */
  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    setDocsProvider(() => useAppStore.getState().docs);
    setPersistenceNotifier((message) => toast.warning('Session not saved', { description: message, id: 'session-warning' }));
    void (async () => {
      // Never let a wedged IndexedDB leave the app on the loading screen.
      const session = await Promise.race([
        loadSession(),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 4000)),
      ]);
      if (session && session.docs.length) {
        useAppStore.getState().hydrate(session.docs, session.activeId ?? session.docs[0].id);
        applyModelSettings();
        // Restore persisted snapshot histories (only accepted when their current state matches the text).
        for (const [docId, payload] of session.histories) {
          if (restorePersistedHistory(docId, payload)) {
            const history = peekDocHistory(docId);
            if (history) markHistoryPersisted(docId, history.revision);
          }
        }
        const active = session.activeId && session.docs.some((doc) => doc.id === session.activeId) ? session.activeId : session.docs[0].id;
        void parseDocument(active, { silent: true });
      }
      const shared = readSharePayload();
      if (shared) {
        try {
          const text = await decodeShare(shared);
          history.replaceState(null, '', location.pathname + location.search);
          const id = useAppStore.getState().createDoc({ text, name: 'shared.json', source: { kind: 'shared' }, savedText: text });
          useAppStore.getState().hydrate(useAppStore.getState().docs, id);
          void parseDocument(id);
          toast.success('Shared document loaded');
          return;
        } catch {
          toast.error('The share link could not be decoded');
        }
      }
      if (!session || !session.docs.length) {
        const id = useAppStore.getState().createDoc({ text: WELCOME, name: 'welcome.json', source: { kind: 'blank' }, savedText: WELCOME });
        useAppStore.getState().hydrate(useAppStore.getState().docs, id);
        void parseDocument(id);
      }
    })();
  }, []);

  /* ------------------------------- theme ------------------------------- */
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const dark = theme === 'dark' || (theme === 'system' && media.matches);
      document.documentElement.classList.toggle('dark', dark);
    };
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [theme]);

  /* ------------------------- parse text changes ------------------------- */
  const activeText = useAppStore((state) => state.docs.find((doc) => doc.id === state.activeId)?.text);
  useEffect(() => {
    if (!activeId || activeText === undefined) return;
    // Multi-megabyte documents are parsed on demand (view switch, check, format)
    // so that typing never waits for a full re-parse.
    if (activeText.length > 2_000_000) return;
    const delay = activeText.length > 500_000 ? 700 : 260;
    const timer = setTimeout(() => {
      const doc = useAppStore.getState().docs.find((entry) => entry.id === activeId);
      if (!doc) return;
      void parseDocument(activeId, { silent: true });
    }, delay);
    return () => clearTimeout(timer);
  }, [activeId, activeText]);

  // Parse a document the first time it becomes active.
  useEffect(() => {
    if (!activeId) return;
    const doc = useAppStore.getState().docs.find((entry) => entry.id === activeId);
    if (doc && doc.parse.status === 'idle') void parseDocument(activeId);
  }, [activeId]);

  /* ---------------------------- persistence ----------------------------- */
  const docs = useAppStore((state) => state.docs);
  useEffect(() => {
    if (!hydrated || !docs.length) return;
    const timer = setTimeout(() => {
      void scheduleSave(useAppStore.getState().docs, useAppStore.getState().activeId);
    }, 700);
    return () => clearTimeout(timer);
  }, [docs, activeId, hydrated]);

  // Release trees and editor state for documents that were closed, so long
  // sessions with many files don't accumulate memory.
  const knownDocs = useRef<Set<string>>(new Set());
  useEffect(() => {
    const current = new Set(docs.map((doc) => doc.id));
    for (const id of knownDocs.current) {
      if (!current.has(id)) {
        dropDoc(id);
        dropDocHistory(id);
        forgetDocumentState(id);
        forgetEditorState(id);
        void forgetPersistedDoc(id);
      }
    }
    knownDocs.current = current;
  }, [docs]);

  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => {
      const dirty = useAppStore.getState().docs.some((doc) => doc.text !== doc.savedText || doc.treeDirty);
      if (!dirty) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, []);

  /* --------------------------- global shortcuts -------------------------- */
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const state = useAppStore.getState();
      if (event.defaultPrevented) return;
      // Dialogs and the command palette own the keyboard while they are open.
      if (state.paletteOpen || state.dialog) return;
      if (event.key === '?' && !isTextInput(event.target)) {
        event.preventDefault();
        state.setDialog('shortcuts');
        return;
      }
      if (matchShortcut(event, 'Mod+k')) {
        event.preventDefault();
        state.setPaletteOpen(true);
        return;
      }
      if (matchShortcut(event, 'Mod+f') && !state.paletteOpen) {
        const mode = state.mode;
        const outsideInput = isTextInput(event.target) && !inCodeMirror(event.target);
        if (mode === 'code' || mode === 'tree') {
          // CodeMirror handles it natively when focused; otherwise route through the store.
          if (outsideInput) return;
          event.preventDefault();
          state.requestSearch();
          return;
        }
        // Form and Table have no search bar of their own: open the Tree document search instead.
        if (outsideInput) return;
        event.preventDefault();
        void switchMode('tree').then(() => {
          requestAnimationFrame(() => {
            const latest = useAppStore.getState();
            if (latest.mode === 'tree' && latest.activeId) latest.requestSearch();
          });
        });
        return;
      }
      if (matchShortcut(event, 'Mod+s')) {
        event.preventDefault();
        runCommand(event.shiftKey ? 'save.disk' : 'save.download');
        return;
      }
      if (matchShortcut(event, 'Mod+Enter')) {
        if (isTextInput(event.target) && !inCodeMirror(event.target)) return;
        event.preventDefault();
        runCommand('format.pretty');
        return;
      }
      if (matchShortcut(event, 'Shift+Alt+m')) {
        if (isTextInput(event.target) && !inCodeMirror(event.target)) return;
        event.preventDefault();
        runCommand('format.minify');
        return;
      }
      if (matchShortcut(event, 'Mod+g')) {
        event.preventDefault();
        state.setDialog('go-to');
        return;
      }
      if (matchShortcut(event, 'Mod+Shift+f')) {
        event.preventDefault();
        state.requestSearch();
        return;
      }
      for (const key of ['1', '2', '3', '4'] as const) {
        if (event.ctrlKey && event.altKey && event.key === key) {
          event.preventDefault();
          void switchMode((['code', 'tree', 'form', 'table'] as const)[Number(key) - 1]);
          return;
        }
      }
      if (event.ctrlKey && !event.metaKey && !event.altKey && event.key === '\\') {
        event.preventDefault();
        state.setSplit(!state.split);
        return;
      }
      if (matchShortcut(event, 'Alt+n')) {
        event.preventDefault();
        runCommand('doc.new');
        return;
      }
      if (matchShortcut(event, 'Alt+o')) {
        event.preventDefault();
        state.setDialog('open');
        return;
      }
      if (matchShortcut(event, 'Alt+w')) {
        event.preventDefault();
        runCommand('doc.close');
        return;
      }
      if (event.ctrlKey && event.shiftKey && (event.key === ']' || event.key === '}')) {
        event.preventDefault();
        runCommand('doc.next');
        return;
      }
      if (event.ctrlKey && event.shiftKey && (event.key === '[' || event.key === '{')) {
        event.preventDefault();
        runCommand('doc.prev');
        return;
      }
      // Undo / redo drive the document-wide history from every view.
      // (Inside CodeMirror the editor's keymap handles these; inside plain inputs native undo applies.)
      if (!isTextInput(event.target) && !inCodeMirror(event.target)) {
        if (matchShortcut(event, 'Mod+z')) {
          event.preventDefault();
          runCommand('edit.undo');
          return;
        }
        if (matchShortcut(event, 'Mod+Shift+z') || matchShortcut(event, 'Mod+y')) {
          event.preventDefault();
          runCommand('edit.redo');
          return;
        }
      }
      if (matchShortcut(event, 'F3')) {
        event.preventDefault();
        state.requestSearch();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  /* -------------------------------- render ------------------------------- */
  if (!hydrated) {
    return (
      <div className="app-shell flex h-full items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="brand-gradient flex h-12 w-12 animate-pulse items-center justify-center rounded-2xl text-white">✧</div>
          <span className="text-sm text-fg-muted">Loading JSON Studio…</span>
        </div>
      </div>
    );
  }

  return (
    <TooltipProvider>
      <div className="app-shell flex h-full flex-col overflow-hidden">
        <AppHeader />
        <TabBar />
        <div className="relative flex min-h-0 flex-1" role="main" aria-label="Workspace">
          {docsCount === 0 || !activeId ? <EmptyWorkspace /> : <Workspace />}
          {docsCount > 0 && <SidePanel />}
        </div>
        <StatusBar />
        {/* dialogs */}
        <OpenDialog />
        <ConvertDialog />
        <CompareDialog />
        <AnalyzeDialog />
        <SettingsDialog />
        <ShareDialog />
        <ShortcutsDialog />
        <AboutDialog />
        <GoToDialog />
        <StringEditorDialog />
        <CommandPalette />
        <BusyOverlay busy={fullscreenBusy} />
        <Toaster
          position="bottom-right"
          offset={40}
          theme={theme === 'system' ? 'system' : theme}
          toastOptions={{
            classNames: {
              toast: 'border! border-line! bg-surface-2! text-fg! shadow-panel!',
              description: 'text-fg-muted!',
              actionButton: 'bg-accent! text-accent-fg!',
            },
          }}
        />
      </div>
    </TooltipProvider>
  );
}

function BusyOverlay({ busy }: { busy: { message: string; detail?: string } | null }) {
  if (!busy) return null;
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-bg/60 backdrop-blur-sm animate-fade-in">
      <div className="flex flex-col items-center gap-3 rounded-2xl border border-line bg-surface-2 px-8 py-6 shadow-panel">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-line border-t-accent" />
        <span className="text-sm font-medium text-fg">{busy.message}</span>
        {busy.detail && <span className="text-xs text-fg-muted">{busy.detail}</span>}
      </div>
    </div>
  );
}


