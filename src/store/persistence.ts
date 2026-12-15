import { get, set, del, keys } from 'idb-keyval';
import type { Doc } from './app';
import { LIMITS } from '../lib/limits';
import { peekDocHistory, type PersistedHistory } from '../model/docHistory';

const PREFIX = 'json-studio:doc:';
const SESSION_KEY = 'json-studio:session';
const LARGE_DOC = 16 * 1024 * 1024;
/** Documents above this size are not persisted: encoding them would jank the UI. */
const MAX_PERSIST = LIMITS.persistBytes;
const LARGE_DELAY = LIMITS.persistLargeDelayMs;

interface SessionIndex {
  ids: string[];
  activeId: string | null;
}

interface StoredDoc {
  id: string;
  name: string;
  text: string;
  savedText: string;
  source: Doc['source'];
  createdAt: number;
  /** Bounded text-snapshot undo/redo history (small documents). */
  history?: PersistedHistory;
}

const persistedText = new Map<string, string>();
const persistedSaved = new Map<string, string>();
const persistedName = new Map<string, string>();
const persistedHistoryRev = new Map<string, number>();

/** Record that the persisted history payload corresponds to this history revision (used after restore). */
export function markHistoryPersisted(docId: string, revision: number): void {
  persistedHistoryRev.set(docId, revision);
}
const lastChange = new Map<string, number>();
const warned = new Set<string>();
let notifier: ((message: string) => void) | null = null;

export function setPersistenceNotifier(fn: (message: string) => void): void {
  notifier = fn;
}

function warn(key: string, message: string): void {
  if (warned.has(key)) return;
  warned.add(key);
  notifier?.(message);
}
let timer: ReturnType<typeof setTimeout> | undefined;
let lastIndex = '';

const keyFor = (id: string) => `${PREFIX}${id}`;

async function write(saveActiveId: string | null): Promise<void> {
  const docs = useDocs();
  if (!docs) return;
  const now = Date.now();
  let pending = false;
  let historyBudgetLeft = LIMITS.historyPersistCharsTotal;
  for (const doc of docs) {
    const history = peekDocHistory(doc.id) ?? null;
    const historyRevision = history?.revision ?? 0;
    // While a visual edit is unsaved (treeDirty) the stored text is the older synced text,
    // so the history is not rewritten until the document is synced again.
    const historyUnchanged = doc.treeDirty || persistedHistoryRev.get(doc.id) === historyRevision;
    const unchanged =
      doc.text === persistedText.get(doc.id) &&
      doc.savedText === persistedSaved.get(doc.id) &&
      doc.name === persistedName.get(doc.id) &&
      historyUnchanged;
    if (unchanged) continue;
    if (doc.text.length > MAX_PERSIST) {
      warn(`size:${doc.id}`, `“${doc.name}” is too large to keep in the local session (> ${Math.round(MAX_PERSIST / 1024 / 1024)} MB). Download it to keep your changes.`);
      continue;
    }
    if (doc.text.length >= LARGE_DOC && now - (lastChange.get(doc.id) ?? 0) < LARGE_DELAY) {
      pending = true;
      continue;
    }
    let historyPayload: PersistedHistory | undefined;
    if (!doc.treeDirty && history && historyBudgetLeft > 0) {
      const payload = history.exportSnapshots(Math.min(LIMITS.historyPersistCharsPerDoc, historyBudgetLeft));
      if (payload) {
        historyPayload = payload;
        historyBudgetLeft -= payload.states.reduce((sum, state) => sum + state.length, 0);
      }
    }
    const stored: StoredDoc = {
      id: doc.id,
      name: doc.name,
      text: doc.text,
      savedText: doc.savedText,
      source: doc.source,
      createdAt: doc.createdAt,
      history: historyPayload,
    };
    try {
      await set(keyFor(doc.id), stored);
      persistedText.set(doc.id, doc.text);
      persistedSaved.set(doc.id, doc.savedText);
      persistedName.set(doc.id, doc.name);
      // Remember the revision even when the snapshot mirror is inactive/empty so unchanged docs are skipped.
      persistedHistoryRev.set(doc.id, doc.treeDirty ? -1 : historyRevision);
    } catch {
      warn('storage', 'The local session could not be saved (storage is full or unavailable). Download important documents.');
    }
  }
  const index: SessionIndex = { ids: docs.filter((doc) => persistedText.has(doc.id)).map((doc) => doc.id), activeId: saveActiveId };
  const serialized = JSON.stringify(index);
  if (serialized !== lastIndex) {
    lastIndex = serialized;
    try {
      await set(SESSION_KEY, index);
    } catch {
      /* ignore */
    }
  }
  if (pending) timer = setTimeout(() => void write(saveActiveId), 1500);
}

/** Provided by the caller so this module doesn't import the store (cycle-free). */
let docsProvider: (() => Doc[] | null) | null = null;
export function setDocsProvider(provider: () => Doc[] | null): void {
  docsProvider = provider;
}
function useDocs(): Doc[] | null {
  return docsProvider?.() ?? null;
}

export interface LoadedSession {
  docs: Doc[];
  activeId: string | null;
  /** Persisted snapshot histories keyed by document id (restored by the caller). */
  histories: Map<string, PersistedHistory>;
}

export async function loadSession(): Promise<LoadedSession | null> {
  try {
    const index = await get<SessionIndex>(SESSION_KEY);
    if (!index || !index.ids.length) {
      const stale = await keys();
      if (stale.length) await clearSession();
      return null;
    }
    const stored = await Promise.all(index.ids.map((id) => get<StoredDoc>(keyFor(id))));
    const docs: Doc[] = [];
    const histories = new Map<string, PersistedHistory>();
    for (const doc of stored) {
      if (!doc) continue;
      persistedText.set(doc.id, doc.text);
      persistedSaved.set(doc.id, doc.savedText);
      persistedName.set(doc.id, doc.name);
      const { history, ...fields } = doc;
      if (history) histories.set(doc.id, history);
      docs.push({ ...fields, parse: { status: 'idle' }, treeDirty: false });
    }
    if (!docs.length) return null;
    return { docs, activeId: index.activeId, histories };
  } catch {
    return null;
  }
}

export async function clearSession(): Promise<void> {
  try {
    const all = await keys();
    await Promise.all(all.filter((key): key is string => typeof key === 'string' && key.startsWith(PREFIX)).map((key) => del(key)));
    await del(SESSION_KEY);
  } catch {
    /* ignore */
  }
}

export async function forgetPersistedDoc(id: string): Promise<void> {
  persistedText.delete(id);
  persistedSaved.delete(id);
  persistedName.delete(id);
  persistedHistoryRev.delete(id);
  lastChange.delete(id);
  try {
    await del(keyFor(id));
  } catch {
    /* ignore */
  }
}

/** Persist the open documents. Debounced; large documents wait longer. */
export function scheduleSave(docs: Doc[], activeId: string | null): Promise<void> {
  for (const doc of docs) if (doc.text !== persistedText.get(doc.id)) lastChange.set(doc.id, Date.now());
  clearTimeout(timer);
  return new Promise((resolve) => {
    timer = setTimeout(() => void write(activeId).then(resolve), 700);
  });
}
