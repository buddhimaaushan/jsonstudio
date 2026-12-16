import { useEffect, useMemo, useRef, useState } from 'react';
import { Command, CornerDownLeft, Search } from 'lucide-react';
import fuzzysort from 'fuzzysort';
import { useAppStore } from '../store/app';
import { commands, type CommandDef } from '../commandList';
import { shortcutLabel } from '../lib/utils';

interface Entry {
  command: CommandDef;
  score: number;
}

export function CommandPalette() {
  const open = useAppStore((state) => state.paletteOpen);
  const setOpen = useAppStore((state) => state.setPaletteOpen);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const paletteRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (open) {
      // Capture the trigger before the palette input takes focus so Escape can restore it.
      returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setQuery('');
      setActive(0);
      inputRef.current?.focus();
    }
  }, [open]);

  const trapTab = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Tab') return;
    const root = paletteRef.current;
    if (!root) return;
    const focusables = [...root.querySelectorAll<HTMLElement>('input, button:not([disabled])')].filter((element) => element.offsetParent !== null);
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const current = document.activeElement;
    if (event.shiftKey) {
      if (current === first || !root.contains(current)) {
        event.preventDefault();
        last.focus();
      }
    } else if (current === last || !root.contains(current)) {
      event.preventDefault();
      first.focus();
    }
  };

  const closePalette = () => {
    setOpen(false);
    requestAnimationFrame(() => {
      if (returnFocus.current?.isConnected) returnFocus.current.focus();
    });
  };

  const results = useMemo<Entry[]>(() => {
    const source = commands.filter((command) => command.id !== 'doc.url');
    if (!query.trim()) {
      return source.map((command) => ({ command, score: 0 }));
    }
    const found = fuzzysort.go(query, source, {
      keys: ['title', 'category', 'keywords'],
      threshold: 0.2,
      limit: 60,
    });
    return found.map((item) => ({ command: item.obj, score: item.score }));
  }, [query]);

  useEffect(() => {
    setActive(0);
  }, [query]);

  useEffect(() => {
    const element = listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    element?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  if (!open) return null;

  const run = (entry: Entry | undefined) => {
    if (!entry) return;
    setOpen(false);
    // Defer so radix/aria teardown doesn't fight with dialogs opening.
    setTimeout(() => entry.command.run(), 10);
  };

  const grouped: { category: string; items: { entry: Entry; index: number }[] }[] = [];
  results.forEach((entry, index) => {
    const category = entry.command.category;
    let group = grouped.find((item) => item.category === category);
    if (!group) {
      group = { category, items: [] };
      grouped.push(group);
    }
    group.items.push({ entry, index });
  });

  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center bg-black/40 px-4 pt-[12vh] backdrop-blur-[2px] animate-fade-in" onMouseDown={() => setOpen(false)}>
      <div
        ref={paletteRef}
        className="w-full max-w-xl overflow-hidden rounded-2xl border border-line bg-surface shadow-panel animate-slide-up"
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            closePalette();
            return;
          }
          trapTab(event);
        }}
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
      >
        <div className="flex h-12 items-center gap-2 border-b border-line px-3">
          <Search className="h-4 w-4 shrink-0 text-fg-subtle" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Tab') trapTab(event);
              event.stopPropagation();
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                setActive((value) => Math.min(results.length - 1, value + 1));
              } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                setActive((value) => Math.max(0, value - 1));
              } else if (event.key === 'Enter') {
                event.preventDefault();
                run(results[active]);
              } else if (event.key === 'Escape') {
                event.preventDefault();
                closePalette();
              }
            }}
            placeholder="Type a command…"
            className="h-full flex-1 bg-transparent text-sm text-fg outline-none placeholder:text-fg-subtle"
            spellCheck={false}
          />
          <kbd className="kbd">Esc</kbd>
        </div>
        <div ref={listRef} className="max-h-[min(60vh,420px)] overflow-y-auto p-1.5">
          {results.length === 0 && <div className="px-3 py-8 text-center text-sm text-fg-subtle">No commands match “{query}”</div>}
          {grouped.map((group) => (
            <div key={group.category} className="mb-1">
              <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">{group.category}</div>
              {group.items.map(({ entry, index }) => (
                <button
                  key={entry.command.id}
                  type="button"
                  data-index={index}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => run(entry)}
                  className={`flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors ${
                    index === active ? 'bg-accent-soft text-accent' : 'text-fg hover:bg-surface-hover'
                  }`}
                >
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-surface-3 text-fg-subtle">
                    <Command className="h-3.5 w-3.5" />
                  </span>
                  <span className="flex-1 truncate">{entry.command.title}</span>
                  {entry.command.shortcut && <span className="shrink-0 text-[11px] text-fg-subtle">{shortcutLabel(entry.command.shortcut)}</span>}
                  {index === active && <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-fg-subtle" />}
                </button>
              ))}
            </div>
          ))}
        </div>
        <div className="flex items-center justify-between border-t border-line px-3 py-1.5 text-[11px] text-fg-subtle">
          <span className="flex items-center gap-2">
            <kbd className="kbd">↑</kbd>
            <kbd className="kbd">↓</kbd> navigate
            <kbd className="kbd">↵</kbd> run
          </span>
          <span>{results.length} commands</span>
        </div>
      </div>
    </div>
  );
}
