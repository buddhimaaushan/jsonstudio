import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Eye, Filter, Replace, Search, X } from 'lucide-react';
import { toast } from 'sonner';
import type { TreeModel } from '../../model/TreeModel';
import { createMatcher, searchIter, type SearchMatch, type SearchScope } from '../../lib/json/search';
import { searchInWorker } from '../../lib/json/searchClient';
import { LIMITS } from '../../lib/limits';
import type { JsonPath, JsonValue } from '../../lib/json/types';
import { runSliced } from '../../lib/utils';
import { Button } from '../ui/Button';
import { Input, Select } from '../ui/Controls';
import { Tip } from '../ui/Tooltip';

interface SearchResultState {
  matches: SearchMatch[];
  included: JsonPath[];
  truncated: boolean;
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function applyReplacement(text: string, query: string, replacement: string, regex: boolean, caseSensitive: boolean): string {
  try {
    if (regex) {
      let source = query;
      let flags = 'g';
      if (source.length > 1 && source.startsWith('/') && source.lastIndexOf('/') > 0) {
        const last = source.lastIndexOf('/');
        flags = source.slice(last + 1).includes('g') ? source.slice(last + 1) : source.slice(last + 1) + 'g';
        if (!caseSensitive && !flags.includes('i')) flags += 'i';
        source = source.slice(1, last);
      } else if (!caseSensitive) flags += 'i';
      return text.replace(new RegExp(source, flags), replacement.replace(/\$/g, '$$$$'));
    }
    const flags = caseSensitive ? 'g' : 'gi';
    return text.replace(new RegExp(escapeRegExp(query), flags), replacement.replace(/\$/g, '$$$$'));
  } catch {
    return text;
  }
}

interface Props {
  model: TreeModel;
  docText: string;
  docTreeDirty: boolean;
  onReveal: (node: import('../../model/TreeNode').TreeNode) => void;
  onClose: () => void;
}

export function TreeSearchBar({ model, docText, docTreeDirty, onReveal, onClose }: Props) {
  const [query, setQuery] = useState('');
  const [regex, setRegex] = useState(false);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [scope, setScope] = useState<SearchScope>('all');
  const [showReplace, setShowReplace] = useState(false);
  const [replaceText, setReplaceText] = useState('');
  const [filter, setFilter] = useState(false);
  const [result, setResult] = useState<SearchResultState | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [current, setCurrent] = useState(0);
  const [rerun, setRerun] = useState(0);
  const token = useRef(0);
  const filterRef = useRef(filter);
  filterRef.current = filter;

  const run = () => setRerun((value) => value + 1);

  useEffect(() => {
    const my = ++token.current;
    if (!query) {
      setResult(null);
      setError(null);
      model.setMatches(new Set());
      if (filterRef.current) model.setFilter(null);
      return;
    }
    const options = { query, regex, caseSensitive, scope };
    const built = createMatcher(options);
    if (typeof built !== 'function') {
      setError(built.error);
      setResult(null);
      model.setMatches(new Set());
      return;
    }
    const timer = setTimeout(async () => {
      setRunning(true);
      try {
        let found: SearchResultState;
        if (regex) {
          // Regexes run in a worker with a hard timeout (ReDoS protection).
          found = await searchInWorker(docTreeDirty ? { value: model.value } : { text: docText }, options, LIMITS.searchResults);
        } else {
          const outcome = await runSliced(searchIter(model.value, options, LIMITS.searchResults), () => token.current !== my);
          if (token.current !== my || !outcome.done) return;
          found = outcome.value as SearchResultState;
        }
        if (token.current !== my) return;
        setResult(found);
        setError(null);
        setCurrent(0);
        const ids = new Set<number>();
        for (const match of found.matches) {
          const node = model.getNodeAt(match.path);
          if (node) ids.add(node.id);
        }
        model.setMatches(ids);
        if (filterRef.current) model.setFilter(model.nodesForPaths(found.included));
      } catch (err) {
        if (token.current === my) setError(err instanceof Error ? err.message : 'Search failed');
      } finally {
        if (token.current === my) setRunning(false);
      }
    }, 180);
    return () => clearTimeout(timer);
  }, [query, regex, caseSensitive, scope, model, rerun, model.editVersion, docText, docTreeDirty]);

  const total = result?.matches.length ?? 0;

  const goTo = (index: number) => {
    if (!result || !total) return;
    const next = ((index % total) + total) % total;
    setCurrent(next);
    const node = model.revealPath(result.matches[next].path);
    if (node) onReveal(node);
  };

  const toggleFilter = (value: boolean) => {
    setFilter(value);
    if (value && result) model.setFilter(model.nodesForPaths(result.included));
    else model.setFilter(null);
  };

  const replaceAt = (match: SearchMatch | undefined): boolean => {
    if (!match) return false;
    const node = model.getNodeAt(match.path);
    if (!node) return false;
    let changed = false;
    if (match.valueMatch && !node.isContainer) {
      const original = node.value;
      let next: JsonValue;
      if (typeof original === 'string') next = applyReplacement(original, query, replaceText, regex, caseSensitive);
      else {
        try {
          next = JSON.parse(replaceText) as JsonValue;
        } catch {
          next = replaceText;
        }
      }
      if (next !== original) {
        model.setValue(node, next);
        changed = true;
      }
    }
    if (match.keyMatch && node.parent?.type === 'object') {
      const nextKey = applyReplacement(String(node.key), query, replaceText, regex, caseSensitive);
      if (nextKey !== node.key && !Object.prototype.hasOwnProperty.call(node.parent.value, nextKey)) {
        model.renameKey(node, nextKey);
        changed = true;
      }
    }
    return changed;
  };

  const replaceCurrent = () => {
    if (!result || !total) return;
    replaceAt(result.matches[current]);
    run();
  };

  const replaceAll = () => {
    if (!result || !total) return;
    model.history.beginBatch('Replace');
    let count = 0;
    for (const match of result.matches) if (replaceAt(match)) count++;
    model.history.endBatch();
    toast.success(`Replaced ${count} occurrence${count === 1 ? '' : 's'}`);
    run();
  };

  const iconButton = 'rounded-md p-1.5 text-fg-muted hover:bg-surface-hover hover:text-fg disabled:opacity-40 [&>svg]:h-4 [&>svg]:w-4';

  return (
    <div className="absolute right-4 top-3 z-20 w-[min(560px,calc(100%-2rem))] rounded-xl border border-line bg-surface-2/95 p-2 shadow-panel backdrop-blur animate-slide-down max-sm:static max-sm:mx-2 max-sm:my-1.5 max-sm:w-auto">
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg border border-line bg-bg px-2 focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/30 max-sm:basis-full">
          <Search className="h-4 w-4 shrink-0 text-fg-subtle" />
          <input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === 'Enter') goTo(current + (event.shiftKey ? -1 : 1));
              if (event.key === 'Escape') {
                event.preventDefault();
                onClose();
              }
            }}
            placeholder="Search in document…"
            className="h-full min-w-0 flex-1 bg-transparent text-sm text-fg placeholder:text-fg-subtle outline-none"
            spellCheck={false}
          />
          <span className="shrink-0 text-[11px] text-fg-subtle tabular">
            {running ? '…' : error ? 'error' : total ? `${Math.min(current + 1, total)} / ${total}${result?.truncated ? '+' : ''}` : query ? '0' : ''}
          </span>
        </div>
        <Tip content={caseSensitive ? 'Case sensitive' : 'Ignore case'}>
          <button type="button" className={`${iconButton} ${caseSensitive ? 'bg-accent-soft text-accent' : ''}`} onClick={() => setCaseSensitive((v) => !v)} aria-label="Match case">
            <span className="text-[12px] font-semibold">Aa</span>
          </button>
        </Tip>
        <Tip content="Regular expression">
          <button type="button" className={`${iconButton} ${regex ? 'bg-accent-soft text-accent' : ''}`} onClick={() => setRegex((v) => !v)} aria-label="Use regular expression">
            <span className="font-mono text-[12px] font-semibold">.*</span>
          </button>
        </Tip>
        <Select
          size="xs"
          value={scope}
          onChange={(value) => setScope(value as SearchScope)}
          options={[
            { value: 'all', label: 'Keys + values' },
            { value: 'values', label: 'Values' },
            { value: 'keys', label: 'Keys' },
          ]}
        />
        <Tip content="Previous match (Shift+Enter)">
          <button type="button" className={iconButton} onClick={() => goTo(current - 1)} disabled={!total} aria-label="Previous">
            <ChevronUp />
          </button>
        </Tip>
        <Tip content="Next match (Enter)">
          <button type="button" className={iconButton} onClick={() => goTo(current + 1)} disabled={!total} aria-label="Next">
            <ChevronDown />
          </button>
        </Tip>
        <Tip content={filter ? 'Show the whole document' : 'Show only matches and their parents (read-only)'}>
          <button
            type="button"
            className={`${iconButton} ${filter ? 'bg-accent-soft text-accent' : ''}`}
            onClick={() => toggleFilter(!filter)}
            disabled={!total}
            aria-label="Filter"
            aria-pressed={filter}
          >
            <Filter />
          </button>
        </Tip>
        <Tip content="Replace">
          <button type="button" className={`${iconButton} ${showReplace ? 'bg-accent-soft text-accent' : ''}`} onClick={() => setShowReplace((v) => !v)} aria-label="Toggle replace">
            <Replace />
          </button>
        </Tip>
        <button type="button" className={iconButton} onClick={onClose} aria-label="Close search">
          <X />
        </button>
      </div>
      {showReplace && (
        <div className="mt-1.5 flex items-center gap-1.5 max-sm:pl-0 sm:pl-7">
          <Input
            value={replaceText}
            onChange={(event) => setReplaceText(event.target.value)}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === 'Enter') replaceCurrent();
            }}
            placeholder="Replace with…"
            className="h-8 min-w-0 flex-1"
          />
          <Button size="xs" onClick={replaceCurrent} disabled={!total}>
            Replace
          </Button>
          <Button size="xs" variant="primary" onClick={replaceAll} disabled={!total}>
            Replace all
          </Button>
        </div>
      )}
      {error && <div className="mt-1.5 px-2 text-xs text-err">{error}</div>}
      {result?.truncated && (
        <div className="mt-1.5 flex items-center gap-2 px-2 text-[11px] text-warn">
          <Eye className="h-3.5 w-3.5" /> Showing the first {total} matches. Refine your search to narrow results.
        </div>
      )}
      <div className="mt-1 px-2 text-[11px] text-fg-subtle">
        {model.readOnly ? <span className="text-accent">Filter active – editing is disabled</span> : 'Enter / Shift+Enter to navigate · Esc to close'}
      </div>
    </div>
  );
}
