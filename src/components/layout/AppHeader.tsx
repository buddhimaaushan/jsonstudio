import {
  Braces,
  ChevronDown,
  Code2,
  Columns2,
  Copy,
  Download,
  FileJson,
  FilePlus2,
  FormInput,
  Gauge,
  Globe,
  ListTree,
  PanelRight,
  Redo2,
  Share2,
  Sparkles,
  Table2,
  Undo2,
  Upload,
  Settings,
  HelpCircle,
  WandSparkles,
  SlidersHorizontal,
  Repeat,
  Terminal,
  EllipsisVertical,
  FileSearch,
  Command,
} from 'lucide-react';
import { useAppStore, type Mode } from '../../store/app';
import { useDocHistory } from '../../model/docHistory';
import { runCommand } from '../../commandList';
import { Segmented } from '../ui/Controls';
import { Button } from '../ui/Button';
import { ActionMenu, type MenuItem } from '../ui/Menu';
import { Tip } from '../ui/Tooltip';
import { samples } from '../../lib/json/samples';
import { textTools } from '../../lib/json/tools';
import { MOD_LABEL, pickFile, readClipboardText } from '../../lib/utils';
import { openFile, newDocument, parseDocument, analyzeFile } from '../../commands';

const modes: { value: Mode; label: string; icon: React.ReactNode; title: string }[] = [
  { value: 'code', label: 'Code', icon: <Code2 />, title: 'Code – text editor (Ctrl+Alt+1)' },
  { value: 'tree', label: 'Tree', icon: <ListTree />, title: 'Tree – hierarchical editor (Ctrl+Alt+2)' },
  { value: 'form', label: 'Form', icon: <FormInput />, title: 'Form – structured inputs (Ctrl+Alt+3)' },
  { value: 'table', label: 'Table', icon: <Table2 />, title: 'Table – grid of rows (Ctrl+Alt+4)' },
];

const modeOptions = modes.map((entry) => ({
  ...entry,
  label: <span className="hidden xl:inline">{entry.label}</span>,
}));

/** Compact switcher used when the header is too narrow for the full control. */
function CompactModeSwitcher() {
  const mode = useAppStore((state) => state.mode);
  return (
    <ActionMenu
      align="start"
      items={modes.map((entry) => ({
        label: entry.label,
        icon: entry.icon,
        checked: entry.value === mode,
        onSelect: () => void runCommand(`view.${entry.value}`),
      }))}
      trigger={
        <Button size="sm" variant="secondary" icon={modes.find((entry) => entry.value === mode)?.icon} aria-label="Switch view">
          <span className="sr-only">View</span>
        </Button>
      }
    />
  );
}

export function AppHeader() {
  const mode = useAppStore((state) => state.mode);
  const split = useAppStore((state) => state.split);
  const panel = useAppStore((state) => state.panel);
  const activeId = useAppStore((state) => state.activeId);
  const hasDoc = useAppStore((state) => state.docs.some((doc) => doc.id === state.activeId));
  // One document-level history: undo/redo state is the same in every view.
  const { canUndo, canRedo, undoLabel, redoLabel } = useDocHistory(activeId);

  const openItems: MenuItem[] = [
    { label: 'Open file…', icon: <Upload />, shortcut: 'Alt+O', onSelect: () => void pickFile().then((file) => file && openFile(file)) },
    { label: 'Analyze large JSON file…', icon: <FileSearch />, onSelect: () => void pickFile().then((file) => file && analyzeFile(file)) },
    { label: 'Open from URL…', icon: <Globe />, onSelect: () => { useAppStore.getState().setOpenDialogTab('url'); useAppStore.getState().setDialog('open'); } },
    { label: 'Paste from clipboard', icon: <Copy />, onSelect: () => void pasteClipboard() },
    { type: 'separator' },
    { type: 'label', label: 'Samples' },
    ...samples.map((sample) => ({
      label: sample.name,
      icon: <FileJson />,
      onSelect: () => runCommand(`doc.sample.${sample.id}`),
    })),
  ];

  const fileItems: MenuItem[] = [
    { type: 'label', label: 'Save & export' },
    { label: 'Download', icon: <Download />, shortcut: `Mod+S`, onSelect: () => runCommand('save.download') },
    { label: 'Save to disk…', icon: <SaveIcon />, shortcut: 'Mod+Shift+S', onSelect: () => runCommand('save.disk') },
    { type: 'separator' },
    { type: 'label', label: 'Share & copy' },
    { label: 'Copy to clipboard', icon: <Copy />, onSelect: () => runCommand('save.copy') },
    { label: 'Copy share link', icon: <Share2 />, onSelect: () => runCommand('save.shareCopy') },
    { label: 'Share link…', icon: <Share2 />, onSelect: () => runCommand('save.share') },
    { type: 'separator' },
    { type: 'label', label: 'Convert & compare' },
    { label: 'Convert / import…', icon: <Repeat />, onSelect: () => runCommand('save.convert') },
    { label: 'Compare documents…', icon: <Columns2 />, onSelect: () => runCommand('save.compare') },
  ];

  const formatItems: MenuItem[] = [
    { label: 'Format document', shortcut: 'Mod+Enter', onSelect: () => runCommand('format.pretty') },
    { label: 'Minify', shortcut: 'Shift+Alt+M', onSelect: () => runCommand('format.minify') },
    { type: 'separator' },
    { label: 'Format and sort keys (A → Z)', onSelect: () => runCommand('format.sortAsc') },
    { label: 'Format and sort keys (Z → A)', onSelect: () => runCommand('format.sortDesc') },
    { type: 'separator' },
    { label: 'Escape Unicode', onSelect: () => runCommand('format.escape') },
    { label: 'Unescape Unicode', onSelect: () => runCommand('format.unescape') },
  ];

  const toolItems: MenuItem[] = textTools.map((tool) => ({
    label: tool.label,
    onSelect: () => runCommand(`tool.${tool.id}`),
  }));

  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line bg-surface/80 px-3 backdrop-blur">
      <div className="flex items-center gap-2 pr-2">
        <div className="brand-gradient flex h-7 w-7 items-center justify-center rounded-lg text-white shadow-soft">
          <Braces className="h-4 w-4" />
        </div>
        <span className="hidden text-sm font-semibold tracking-tight text-fg lg:inline">JSON Studio</span>
      </div>

      <div className="flex items-center gap-2">
        <div className="md:hidden">
          <CompactModeSwitcher />
        </div>
        <div className="hidden md:block">
          <Segmented value={mode} onChange={(next) => void runCommand(`view.${next}`)} options={modeOptions} />
        </div>
        <Tip content="Split view: show two views side by side (Ctrl+\\)">
          <Button size="icon-sm" className="hidden! sm:inline-flex!" variant={split ? 'primary' : 'ghost'} aria-label="Toggle split view" aria-pressed={split} onClick={() => runCommand('view.split')}>
            <Columns2 className="h-4 w-4" />
          </Button>
        </Tip>
      </div>

      <div className="mx-1 hidden h-5 w-px bg-line sm:block" />

      <div className="hidden items-center gap-0.5 lg:flex">
        <Tip content={undoLabel ? `Undo ${undoLabel} (${MOD_LABEL}+Z)` : 'Nothing to undo'}>
          <Button size="icon-sm" variant="ghost" aria-label="Undo" disabled={!hasDoc || !canUndo} onClick={() => runCommand('edit.undo')}>
            <Undo2 className="h-4 w-4" />
          </Button>
        </Tip>
        <Tip content={redoLabel ? `Redo ${redoLabel} (${MOD_LABEL}+Shift+Z)` : 'Nothing to redo'}>
          <Button size="icon-sm" variant="ghost" aria-label="Redo" disabled={!hasDoc || !canRedo} onClick={() => runCommand('edit.redo')}>
            <Redo2 className="h-4 w-4" />
          </Button>
        </Tip>
        <div className="mx-1 h-5 w-px bg-line" />
        <ActionMenu
          items={formatItems}
          trigger={
            <Button size="sm" variant="ghost" disabled={!hasDoc} aria-label="Format options" icon={<Sparkles className="h-4 w-4 text-accent" />}>
              <span className="hidden xl:inline">Format</span>
            </Button>
          }
        />
        <Tip content="Fix common JSON mistakes (comments, trailing commas, quotes…)">
          <Button size="sm" variant="ghost" disabled={!hasDoc} aria-label="Repair JSON" icon={<WandSparkles className="h-4 w-4 text-warn" />} onClick={() => runCommand('edit.repair')}>
            <span className="hidden xl:inline">Repair</span>
          </Button>
        </Tip>
        <Tip content="Text tools: escape, encode, stringify…">
          <ActionMenu
            items={toolItems}
            trigger={
              <Button size="sm" variant="ghost" disabled={!hasDoc} aria-label="Text tools" icon={<SlidersHorizontal className="h-4 w-4" />}>
                <span className="hidden xl:inline">Tools</span>
              </Button>
            }
          />
        </Tip>
      </div>

      <div className="flex-1" />

      <div className="flex items-center gap-0.5">
        <Tip content="Query with JSONPath, JMESPath or JavaScript">
          <Button size="icon-sm" variant={panel === 'query' ? 'subtle' : 'ghost'} className="hidden! lg:inline-flex!" aria-label="Query panel" aria-pressed={panel === 'query'} onClick={() => runCommand('view.query')}>
            <Terminal className="h-4 w-4" />
          </Button>
        </Tip>
        <Tip content="Validate against a JSON Schema">
          <Button size="icon-sm" variant={panel === 'schema' ? 'subtle' : 'ghost'} className="hidden! lg:inline-flex!" aria-label="Schema validation" aria-pressed={panel === 'schema'} onClick={() => runCommand('view.schema')}>
            <FileJson className="h-4 w-4" />
          </Button>
        </Tip>
        <Tip content="Document statistics">
          <Button size="icon-sm" variant={panel === 'stats' ? 'subtle' : 'ghost'} className="hidden! lg:inline-flex!" aria-label="Statistics" aria-pressed={panel === 'stats'} onClick={() => runCommand('view.stats')}>
            <Gauge className="h-4 w-4" />
          </Button>
        </Tip>
        <div className="lg:hidden">
          <ActionMenu
            align="end"
            items={[
              { label: 'Undo', icon: <Undo2 />, disabled: !canUndo, onSelect: () => runCommand('edit.undo') },
              { label: 'Redo', icon: <Redo2 />, disabled: !canRedo, onSelect: () => runCommand('edit.redo') },
              { type: 'separator' },
              { type: 'sub', label: 'Format', icon: <Sparkles />, items: formatItems, disabled: !hasDoc },
              { label: 'Repair JSON', icon: <WandSparkles />, disabled: !hasDoc, onSelect: () => runCommand('edit.repair') },
              { type: 'sub', label: 'Text tools', icon: <SlidersHorizontal />, items: toolItems, disabled: !hasDoc },
              { type: 'separator' },
              { label: 'Query panel', icon: <Terminal />, checked: panel === 'query', onSelect: () => runCommand('view.query') },
              { label: 'JSON Schema', icon: <FileJson />, checked: panel === 'schema', onSelect: () => runCommand('view.schema') },
              { label: 'Statistics', icon: <Gauge />, checked: panel === 'stats', onSelect: () => runCommand('view.stats') },
              { type: 'separator' },
              { label: 'Split view', icon: <Columns2 />, checked: split, onSelect: () => runCommand('view.split') },
              { label: 'Command palette', icon: <Command />, shortcut: 'Mod+K', onSelect: () => useAppStore.getState().setPaletteOpen(true) },
              { label: 'Keyboard shortcuts', icon: <HelpCircle />, onSelect: () => runCommand('app.shortcuts') },
            ]}
            trigger={
              <Button size="icon-sm" variant="ghost" aria-label="More tools">
                <EllipsisVertical className="h-4 w-4" />
              </Button>
            }
          />
        </div>
        <div className="mx-1 hidden h-5 w-px bg-line sm:block" />
        <Tip content="New document (Alt+N)">
          <Button size="icon-sm" variant="ghost" aria-label="New document" onClick={() => runCommand('doc.new')} className="hidden! sm:inline-flex!">
            <FilePlus2 className="h-4 w-4" />
          </Button>
        </Tip>
        <ActionMenu
          items={openItems}
          trigger={
            <Button size="sm" variant="ghost" aria-label="Open document" icon={<Upload className="h-4 w-4" />}>
              <span className="hidden md:inline">Open</span>
            </Button>
          }
        />
        <ActionMenu
          items={fileItems}
          trigger={
            <Button size="sm" variant="primary" aria-label="File menu" icon={<FileJson className="h-4 w-4" />}>
              <span className="hidden md:inline">File</span>
              <ChevronDown className="hidden h-3.5 w-3.5 opacity-70 md:block" aria-hidden="true" />
            </Button>
          }
        />
        <div className="mx-1 hidden h-5 w-px bg-line lg:block" />
        <Tip content="Toggle side panel">
          <Button size="icon-sm" variant="ghost" className="hidden! lg:inline-flex!" aria-label="Side panel" onClick={() => useAppStore.getState().setPanel(panel ? null : 'query')}>
            <PanelRight className="h-4 w-4" />
          </Button>
        </Tip>
        <Tip content="Settings">
          <Button size="icon-sm" variant="ghost" aria-label="Settings" onClick={() => runCommand('app.settings')}>
            <Settings className="h-4 w-4" />
          </Button>
        </Tip>
        <Tip content="Help and keyboard shortcuts (?)">
          <Button size="icon-sm" variant="ghost" className="hidden! sm:inline-flex!" aria-label="Help" onClick={() => runCommand('app.shortcuts')}>
            <HelpCircle className="h-4 w-4" />
          </Button>
        </Tip>
      </div>
    </header>
  );
}

function SaveIcon() {
  return <FileJson className="h-4 w-4" />;
}

async function pasteClipboard(): Promise<void> {
  const text = await readClipboardText();
  if (!text) return;
  const id = newDocument(text);
  void parseDocument(id);
}
