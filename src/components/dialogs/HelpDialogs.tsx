import { Braces, ExternalLink, Keyboard, Shield, Zap, Code2, ListTree, Database } from 'lucide-react';
import { useAppStore } from '../../store/app';
import { Modal } from '../ui/Modal';
import { Badge } from '../ui/Controls';
import { MOD_LABEL, isMac } from '../../lib/utils';

export function ShortcutsDialog() {
  const open = useAppStore((state) => state.dialog === 'shortcuts');
  const setDialog = useAppStore((state) => state.setDialog);
  return (
    <Modal open={open} onOpenChange={(value) => !value && setDialog(null)} title="Keyboard shortcuts" description="Work faster without touching the mouse." size="lg">
      <div className="grid gap-6 sm:grid-cols-2">
        {groups.map((group) => (
          <section key={group.title} className="flex flex-col gap-1.5">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">{group.title}</h3>
            {group.items.map(([label, keys]) => (
              <div key={label} className="flex items-center justify-between gap-3 py-0.5 text-[13px]">
                <span className="text-fg-muted">{label}</span>
                <span className="flex shrink-0 items-center gap-1">
                  {keys.split('+').map((part, index) => (
                    <kbd key={index} className="kbd">
                      {part === 'Mod' ? MOD_LABEL : part === 'Shift' ? (isMac ? '⇧' : 'Shift') : part === 'Alt' ? (isMac ? '⌥' : 'Alt') : part}
                    </kbd>
                  ))}
                </span>
              </div>
            ))}
          </section>
        ))}
      </div>
      <p className="mt-6 flex items-center gap-2 rounded-lg border border-line bg-surface-2 p-2.5 text-xs text-fg-muted">
        <Keyboard className="h-4 w-4 shrink-0 text-accent" />
        Press <kbd className="kbd">Ctrl</kbd> <kbd className="kbd">K</kbd> anywhere to open the command palette and search every action.
      </p>
    </Modal>
  );
}

const groups: { title: string; items: [string, string][] }[] = [
  {
    title: 'General',
    items: [
      ['Command palette', 'Mod+K'],
      ['Search in document', 'Mod+F'],
      ['New document', 'Alt+N'],
      ['Open file', 'Alt+O'],
      ['Download document', 'Mod+S'],
      ['Save to disk', 'Mod+Shift+S'],
      ['Close document', 'Alt+W'],
      ['Next / previous tab', 'Ctrl+Shift+]'],
      ['Keyboard shortcuts', '?'],
    ],
  },
  {
    title: 'Views',
    items: [
      ['Code view', 'Ctrl+Alt+1'],
      ['Tree view', 'Ctrl+Alt+2'],
      ['Form view', 'Ctrl+Alt+3'],
      ['Table view', 'Ctrl+Alt+4'],
      ['Toggle split view', 'Ctrl+\\'],
      ['Format document', 'Mod+Enter'],
      ['Minify', 'Shift+Alt+M'],
    ],
  },
  {
    title: 'Tree navigation',
    items: [
      ['Move up / down', 'ArrowUp / ArrowDown'],
      ['Expand / collapse', 'ArrowRight / ArrowLeft'],
      ['Expand / collapse (toggle)', 'Space'],
      ['Select range', 'Shift+Arrow'],
      ['Select all rows', 'Mod+A'],
      ['First / last row', 'Home / End'],
      ['Page up / down', 'PageUp / PageDown'],
    ],
  },
  {
    title: 'Tree editing',
    items: [
      ['Edit value / key', 'Enter or F2'],
      ['Insert new item', 'Insert'],
      ['Duplicate', 'Mod+D'],
      ['Copy / cut / paste', 'Mod+C / X / V'],
      ['Delete', 'Delete'],
      ['Move item up / down', 'Alt+ArrowUp / Down'],
      ['Finish editing', 'Enter · Tab for next'],
      ['Cancel editing', 'Escape'],
    ],
  },
];

export function AboutDialog() {
  const open = useAppStore((state) => state.dialog === 'about');
  const setDialog = useAppStore((state) => state.setDialog);
  return (
    <Modal open={open} onOpenChange={(value) => !value && setDialog(null)} title="About JSON Studio" size="md">
      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-3">
          <div className="brand-gradient flex h-12 w-12 items-center justify-center rounded-2xl text-white shadow-panel">
            <Braces className="h-6 w-6" />
          </div>
          <div>
            <div className="text-base font-semibold text-fg">JSON Studio</div>
            <div className="flex items-center gap-2 text-xs text-fg-muted">
              Version 1.0 <Badge tone="ok">free</Badge>
            </div>
          </div>
        </div>
        <p className="text-sm leading-relaxed text-fg-muted">
          A fast, beautiful JSON workspace that runs completely in your browser. No account, no uploads, no server – your documents never leave your device.
        </p>
        <div className="grid gap-2 text-xs sm:grid-cols-2">
          <Feature icon={<Code2 />} title="Four views">Code, tree, form and table editing, with an optional split view.</Feature>
          <Feature icon={<ListTree />} title="Built for huge files">Virtualized rows, paged loading and time-sliced algorithms.</Feature>
          <Feature icon={<Zap />} title="Rich toolkit">Format, minify, sort, repair, escape, encode, query and convert.</Feature>
          <Feature icon={<Database />} title="Tabs & sessions">Multiple documents with automatic local session restore.</Feature>
          <Feature icon={<Shield />} title="Private by design">Everything is local. Share links embed the document in the URL.</Feature>
          <Feature icon={<ExternalLink />} title="Open source friendly">Static build – deploy anywhere, including Cloudflare Pages.</Feature>
        </div>
        <div className="rounded-lg border border-line bg-surface-2 p-3 text-xs text-fg-muted">
          Store huge documents, query with JSONPath, JMESPath or JavaScript, validate against JSON Schema, and convert to YAML, TOML, XML or CSV – all offline.
        </div>
      </div>
    </Modal>
  );
}

function Feature({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-line bg-surface-2 p-2.5">
      <div className="mb-1 flex items-center gap-1.5 text-[13px] font-medium text-fg [&>svg]:h-3.5 [&>svg]:w-3.5 [&>svg]:text-accent">
        {icon}
        {title}
      </div>
      <div className="text-[11px] leading-relaxed text-fg-muted">{children}</div>
    </div>
  );
}
