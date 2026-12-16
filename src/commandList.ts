import { useAppStore } from './store/app';
import { useSettingsStore, type Theme } from './store/settings';
import { samples } from './lib/json/samples';
import { textTools } from './lib/json/tools';
import {
  applyFormat,
  applyTextTool,
  analyzeFile,
  closeAllDocuments,
  closeDocument,
  closeOtherDocuments,
  copyDocument,
  downloadDocument,
  duplicateDocument,
  newDocument,
  openSample,
  repairDocument,
  saveToDisk,
  shareDocument,
  switchMode,
  undo,
  redo,
} from './commands';
import { getModel } from './model/registry';
import type { TreeModel } from './model/TreeModel';
import { pickFile } from './lib/utils';

export interface CommandDef {
  id: string;
  title: string;
  category: string;
  shortcut?: string;
  keywords?: string;
  run: () => void;
}

export const commands: CommandDef[] = [
  /* documents */
  { id: 'doc.new', title: 'New document', category: 'Document', shortcut: 'Alt+N', run: () => newDocument() },
  { id: 'doc.open', title: 'Open file…', category: 'Document', shortcut: 'Alt+O', run: () => useAppStore.getState().setDialog('open') },
  { id: 'doc.analyze', title: 'Analyze a large JSON file…', category: 'Document', run: () => void pickFile().then((file) => file && analyzeFile(file)) },
  { id: 'doc.url', title: 'Open from URL…', category: 'Document', run: () => { const state = useAppStore.getState(); state.setOpenDialogTab('url'); state.setDialog('open'); } },
  { id: 'doc.duplicate', title: 'Duplicate document', category: 'Document', run: () => { const id = useAppStore.getState().activeId; if (id) void duplicateDocument(id); } },
  { id: 'doc.close', title: 'Close document', category: 'Document', shortcut: 'Alt+W', run: () => closeActive() },
  { id: 'doc.closeOthers', title: 'Close other documents', category: 'Document', run: () => { const id = useAppStore.getState().activeId; if (id) closeOtherDocuments(id); } },
  { id: 'doc.closeAll', title: 'Close all documents', category: 'Document', run: () => closeAllDocuments() },
  { id: 'doc.next', title: 'Next document', category: 'Document', shortcut: 'Ctrl+Shift+]', run: () => stepTab(1) },
  { id: 'doc.prev', title: 'Previous document', category: 'Document', shortcut: 'Ctrl+Shift+[', run: () => stepTab(-1) },
  ...samples.map((sample) => ({
    id: `doc.sample.${sample.id}`,
    title: `Open sample: ${sample.name}`,
    category: 'Document',
    run: () => openSample(sample.id),
  })),
  /* saving */
  { id: 'save.download', title: 'Download document', category: 'Save & share', shortcut: 'Mod+S', run: () => void downloadDocument() },
  { id: 'save.disk', title: 'Save to disk (choose location)', category: 'Save & share', shortcut: 'Mod+Shift+S', run: () => void saveToDisk() },
  { id: 'save.copy', title: 'Copy document to clipboard', category: 'Save & share', run: () => void copyDocument() },
  { id: 'save.share', title: 'Share document… (link with the document embedded)', category: 'Save & share', run: () => useAppStore.getState().setDialog('share') },
  { id: 'save.shareCopy', title: 'Copy share link', category: 'Save & share', run: () => void shareDocument() },
  { id: 'save.convert', title: 'Convert / import…', category: 'Save & share', run: () => useAppStore.getState().setDialog('convert') },
  { id: 'save.compare', title: 'Compare documents…', category: 'Save & share', run: () => useAppStore.getState().setDialog('compare') },
  /* history */
  { id: 'edit.undo', title: 'Undo', category: 'Edit', shortcut: 'Mod+Z', run: () => undo() },
  { id: 'edit.redo', title: 'Redo', category: 'Edit', shortcut: 'Mod+Shift+Z', run: () => redo() },
  { id: 'edit.repair', title: 'Repair JSON', category: 'Edit', run: () => void repairDocument() },
  { id: 'edit.search', title: 'Search in document', category: 'Edit', shortcut: 'Mod+F', run: () => useAppStore.getState().requestSearch() },
  { id: 'edit.goTo', title: 'Go to line and column…', category: 'Edit', shortcut: 'Mod+G', run: () => useAppStore.getState().setDialog('go-to') },
  /* formatting */
  { id: 'format.pretty', title: 'Format document', category: 'Format', shortcut: 'Mod+Enter', run: () => void applyFormat({}) },
  { id: 'format.minify', title: 'Minify document', category: 'Format', shortcut: 'Shift+Alt+M', run: () => void applyFormat({ minify: true }) },
  { id: 'format.sortAsc', title: 'Format and sort keys (A → Z)', category: 'Format', run: () => void applyFormat({ sortKeys: 'asc' }) },
  { id: 'format.sortDesc', title: 'Format and sort keys (Z → A)', category: 'Format', run: () => void applyFormat({ sortKeys: 'desc' }) },
  { id: 'format.escape', title: 'Escape Unicode (\\uXXXX)', category: 'Format', run: () => void applyFormat({ escapeUnicode: true }) },
  { id: 'format.unescape', title: 'Unescape Unicode', category: 'Format', run: () => void applyFormat({}) },
  ...textTools.map((tool) => ({
    id: `tool.${tool.id}`,
    title: tool.label,
    category: 'Tools',
    keywords: tool.description,
    run: () => void applyTextTool(tool.id),
  })),
  /* views */
  { id: 'view.code', title: 'View: Code', category: 'View', shortcut: 'Ctrl+Alt+1', run: () => void switchMode('code') },
  { id: 'view.tree', title: 'View: Tree', category: 'View', shortcut: 'Ctrl+Alt+2', run: () => void switchMode('tree') },
  { id: 'view.form', title: 'View: Form', category: 'View', shortcut: 'Ctrl+Alt+3', run: () => void switchMode('form') },
  { id: 'view.table', title: 'View: Table', category: 'View', shortcut: 'Ctrl+Alt+4', run: () => void switchMode('table') },
  { id: 'view.split', title: 'Toggle split view', category: 'View', shortcut: 'Ctrl+\\', run: () => useAppStore.getState().setSplit(!useAppStore.getState().split) },
  { id: 'view.query', title: 'Toggle query panel', category: 'View', run: () => useAppStore.getState().togglePanel('query') },
  { id: 'view.schema', title: 'Toggle JSON Schema panel', category: 'View', run: () => useAppStore.getState().togglePanel('schema') },
  { id: 'view.stats', title: 'Toggle statistics panel', category: 'View', run: () => useAppStore.getState().togglePanel('stats') },
  { id: 'view.expandAll', title: 'Tree: expand all', category: 'View', run: () => treeCommand((model) => void model.expandAll()) },
  { id: 'view.collapseAll', title: 'Tree: collapse all', category: 'View', run: () => treeCommand((model) => model.collapseAll()) },
  /* app */
  { id: 'app.settings', title: 'Open settings', category: 'Application', run: () => useAppStore.getState().setDialog('settings') },
  { id: 'app.shortcuts', title: 'Keyboard shortcuts', category: 'Application', shortcut: '?', run: () => useAppStore.getState().setDialog('shortcuts') },
  { id: 'app.about', title: 'About JSON Studio', category: 'Application', run: () => useAppStore.getState().setDialog('about') },
  { id: 'app.theme.dark', title: 'Theme: Dark', category: 'Application', run: () => useSettingsStore.getState().set('theme', 'dark') },
  { id: 'app.theme.light', title: 'Theme: Light', category: 'Application', run: () => useSettingsStore.getState().set('theme', 'light') },
  { id: 'app.theme.system', title: 'Theme: System', category: 'Application', run: () => useSettingsStore.getState().set('theme', 'system' as Theme) },
  { id: 'app.wrap', title: 'Toggle line wrap (code view)', category: 'Application', run: () => useSettingsStore.getState().set('lineWrap', !useSettingsStore.getState().lineWrap) },
];

function closeActive(): void {
  const id = useAppStore.getState().activeId;
  if (id) closeDocument(id);
}

function stepTab(delta: number): void {
  const state = useAppStore.getState();
  if (state.docs.length < 2) return;
  const index = state.docs.findIndex((doc) => doc.id === state.activeId);
  const next = (index + delta + state.docs.length) % state.docs.length;
  state.setActive(state.docs[next].id);
}

function treeCommand(fn: (model: TreeModel) => void): () => void {
  return () => {
    const state = useAppStore.getState();
    const doc = state.docs.find((entry) => entry.id === state.activeId);
    if (!doc) return;
    const model = getModel(doc.id);
    if (model) fn(model);
  };
}

export function runCommand(id: string): void {
  commands.find((command) => command.id === id)?.run();
}
