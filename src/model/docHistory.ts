import { useSyncExternalStore } from 'react';
import { LIMITS } from '../lib/limits';

/**
 * Document-level undo/redo log shared by every view (code, tree, form, table).
 *
 * Every entry knows how to undo and redo itself:
 *  - tree entries run the TreeModel's inverse operations and re-sync/adopt the
 *    model the operation belongs to,
 *  - code entries replay text splices (forward for redo, inverted for undo).
 * Consecutive typing bursts in the code editor are merged into one entry.
 *
 * In addition, documents up to `LIMITS.historySnapshotMaxChars` keep a bounded
 * mirror of the text state after every undoable step. This mirror is serialized
 * to IndexedDB with the document so undo/redo survives a reload; restored entries
 * simply apply the stored state text via a registered applier.
 */

export type HistoryOrigin = 'tree' | 'code' | 'command';

export interface HistoryEntryInput {
  label: string;
  origin: HistoryOrigin;
  undo: () => void;
  redo: () => void;
  /**
   * Optional object kept alive by this entry (tree entries reference their TreeModel).
   * Used to bound memory: detached models older than the retention budget are pruned.
   */
  retain?: object;
  /**
   * Text state of the document after this operation. Supplied by tree/command
   * entries when a snapshot mirror is maintained (small documents); code entries
   * derive the new state from their text splices instead.
   */
  snapshot?: string;
}

export interface TextChange {
  from: number;
  to: number;
  insert: string;
}

export type TextChangeApplier = (groups: TextChange[][]) => void;

export interface HistorySnapshot {
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  redoLabel: string | null;
}

export interface PersistedHistoryEntry {
  label: string;
  origin: HistoryOrigin;
}

/** Serializable undo/redo state: states[i] is the text before entry i, states[i+1] after it. */
export interface PersistedHistory {
  version: 1;
  states: string[];
  /** Index of the current state: number of undoable entries on the undo side. */
  cursor: number;
  /** Labels for the entries between states (entries.length === states.length - 1). */
  entries: PersistedHistoryEntry[];
}

const EMPTY_SNAPSHOT: HistorySnapshot = { canUndo: false, canRedo: false, undoLabel: null, redoLabel: null };

/** Merge one group of splices (all coordinates relative to the text before the group) into a string. */
export function applyTextChanges(text: string, changes: readonly TextChange[]): string {
  const ordered = changes.slice().sort((a, b) => b.from - a.from);
  let result = text;
  for (const change of ordered) {
    result = result.slice(0, change.from) + change.insert + result.slice(change.to);
  }
  return result;
}

interface InternalEntry {
  label: string;
  origin: HistoryOrigin;
  undo: () => void;
  redo: () => void;
  /** Code entries: still accepting adjacent typing transactions. */
  open?: boolean;
  lastAt?: number;
  forward?: TextChange[][];
  backward?: TextChange[][];
  apply?: TextChangeApplier;
  retain?: object;
}

const TYPING_GROUP_MS = 700;
const HISTORY_LIMIT = 300;
/**
 * Approximate source-text characters of detached tree models that history entries may
 * keep alive. The most recent detached model is always retained; older ones are pruned
 * (dropping the affected prefix of the undo/redo stacks) once the budget is exceeded.
 */
const DETACHED_MODEL_BUDGET = 16 * 1024 * 1024;

/** True when a single-character edit continues typing at the caret left by the previous edit. */
function continuesTyping(groups: TextChange[][], next: TextChange): boolean {
  const lastGroup = groups[groups.length - 1];
  const previous = lastGroup?.[lastGroup.length - 1];
  if (!previous) return false;
  const caret = previous.from + previous.insert.length;
  if (next.insert.length === 1 && next.from === caret && next.to === caret) return true;
  if (next.insert === '' && next.from === caret - 1 && next.to === caret) return true;
  if (next.insert === '' && next.from === caret && next.to === caret + 1) return true;
  return false;
}

/** Provides the current stored text of a document (used to seed a snapshot mirror on first use). */
let documentTextProvider: ((docId: string) => string | null) | null = null;

export function setHistoryDocumentTextProvider(provider: ((docId: string) => string | null) | null): void {
  documentTextProvider = provider;
}

export interface SnapshotMirrorOptions {
  maxChars?: number;
  memoryChars?: number;
}

export class DocumentHistory {
  private undoStack: InternalEntry[] = [];
  private redoStack: InternalEntry[] = [];
  private applying = false;
  private listeners = new Set<() => void>();
  /** Detached tree models retained by entries, in detach order (oldest first), with approximate weights. */
  private detachedModels: Array<{ model: object; weight: number }> = [];
  private readonly detachedBudget: number;
  snapshot: HistorySnapshot = EMPTY_SNAPSHOT;
  /** Increments on every history change (used by persistence to detect updates). */
  revision = 0;

  /* Text-state mirror (only while tracking snapshots for small documents). */
  private snapStates: string[] | null = null;
  private snapEntries: PersistedHistoryEntry[] = [];
  private snapCursor = 0;
  private snapChars = 0;
  private readonly snapMaxChars: number;
  private readonly snapMemoryBudget: number;

  constructor(
    private readonly onChange?: () => void,
    detachedBudget = DETACHED_MODEL_BUDGET,
    private readonly docId?: string,
    snapshotOptions?: SnapshotMirrorOptions,
  ) {
    this.detachedBudget = detachedBudget;
    this.snapMaxChars = snapshotOptions?.maxChars ?? LIMITS.historySnapshotMaxChars;
    this.snapMemoryBudget = snapshotOptions?.memoryChars ?? LIMITS.historySnapshotMemoryChars;
  }

  get canUndo(): boolean {
    return this.snapshot.canUndo;
  }

  get canRedo(): boolean {
    return this.snapshot.canRedo;
  }

  get undoLabel(): string | null {
    return this.snapshot.undoLabel;
  }

  get redoLabel(): string | null {
    return this.snapshot.redoLabel;
  }

  /** True while a text snapshot mirror is maintained for this history. */
  get tracksSnapshots(): boolean {
    return this.snapStates !== null;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Record an operation that has already been applied. */
  record(entry: HistoryEntryInput): void {
    if (this.applying) return;
    const { snapshot, ...rest } = entry;
    if (!this.snapStates) {
      // Seed the mirror with the document text before this operation (provider is optional).
      const base = documentTextProvider && this.docId ? documentTextProvider(this.docId) : null;
      this.trySeedSnapshots(base);
    }
    let snapshotAfter: string | null | undefined;
    if (this.snapStates) snapshotAfter = typeof snapshot === 'string' ? snapshot : null;
    this.push({ ...rest }, snapshotAfter);
  }

  /**
   * Tell the log that a TreeModel was detached from its document (the text was
   * re-parsed into a different model). Older detached models are pruned once the
   * retention budget is exceeded so their memory can be reclaimed.
   */
  noteDetachedModel(model: object, weight: number): void {
    this.pruneDetached();
    this.detachedModels = this.detachedModels.filter((record) => record.model !== model);
    this.detachedModels.push({ model, weight: Math.max(1, weight) });
    let total = this.detachedModels.reduce((sum, record) => sum + record.weight, 0);
    while (this.detachedModels.length > 1 && total > this.detachedBudget) {
      const oldest = this.detachedModels.shift() as { model: object; weight: number };
      total -= oldest.weight;
      this.dropModelEntries(oldest.model);
    }
    this.pruneDetached();
  }

  /**
   * Record a code-editor transaction. An `apply` callback receives change groups in the
   * order they must be dispatched (already reversed for undo). `baseText` optionally
   * supplies the document text before the change when seeding a fresh snapshot mirror.
   */
  recordTextChange(
    label: string,
    forward: TextChange[],
    backward: TextChange[],
    groupable: boolean,
    apply: TextChangeApplier,
    baseText?: string,
  ): void {
    if (this.applying || forward.length === 0) return;
    const now = Date.now();
    const top = this.undoStack[this.undoStack.length - 1];
    const group =
      groupable &&
      !!top &&
      top.origin === 'code' &&
      !!top.open &&
      now - (top.lastAt ?? 0) < TYPING_GROUP_MS &&
      continuesTyping(top.forward!, forward[0]);

    if (group) {
      if (this.snapStates) {
        const nextState = applyTextChanges(this.snapStates[this.snapCursor], forward);
        if (nextState.length > this.snapMaxChars) this.resetSnapshots();
        else {
          this.setSnapState(this.snapCursor, nextState);
          this.trimSnapshotMemory();
        }
      }
      top!.forward!.push(forward);
      top!.backward!.push(backward);
      top!.lastAt = now;
      this.notify();
      return;
    }

    let snapshotAfter: string | null | undefined;
    if (this.snapStates) {
      const nextState = applyTextChanges(this.snapStates[this.snapCursor], forward);
      snapshotAfter = nextState.length > this.snapMaxChars ? null : nextState;
    } else {
      const base = baseText ?? (documentTextProvider && this.docId ? documentTextProvider(this.docId) : null);
      if (this.trySeedSnapshots(base)) {
        const nextState = applyTextChanges(base as string, forward);
        snapshotAfter = nextState.length > this.snapMaxChars ? null : nextState;
      }
    }

    if (top) top.open = false;
    const entry: InternalEntry = {
      label,
      origin: 'code',
      open: groupable,
      lastAt: now,
      forward: [forward],
      backward: [backward],
      apply,
      undo: () => {
        entry.apply!(entry.backward!.slice().reverse());
      },
      redo: () => {
        entry.apply!(entry.forward!);
      },
    };
    this.push(entry, snapshotAfter);
  }

  undo(): string | null {
    if (this.applying) return null;
    const entry = this.undoStack.pop();
    if (!entry) return null;
    entry.open = false;
    this.applying = true;
    try {
      entry.undo();
    } finally {
      this.applying = false;
    }
    this.redoStack.push(entry);
    if (this.snapStates) {
      if (this.snapCursor > 0) this.snapCursor--;
      else this.resetSnapshots(); // undid a step older than the tracked snapshot range
    }
    this.notify();
    return entry.label;
  }

  redo(): string | null {
    if (this.applying) return null;
    const entry = this.redoStack.pop();
    if (!entry) return null;
    entry.open = false;
    this.applying = true;
    try {
      entry.redo();
    } finally {
      this.applying = false;
    }
    this.undoStack.push(entry);
    if (this.snapStates) {
      if (this.snapCursor < this.snapEntries.length) this.snapCursor++;
      else this.resetSnapshots();
    }
    this.notify();
    return entry.label;
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
    this.detachedModels = [];
    this.resetSnapshots();
    this.notify();
  }

  /* ------------------------- snapshot mirror ------------------------- */

  private resetSnapshots(): void {
    this.snapStates = null;
    this.snapEntries = [];
    this.snapCursor = 0;
    this.snapChars = 0;
  }

  private trySeedSnapshots(base: string | null | undefined): boolean {
    if (this.snapStates) return true;
    if (typeof base !== 'string' || base.length > this.snapMaxChars) return false;
    this.snapStates = [base];
    this.snapEntries = [];
    this.snapCursor = 0;
    this.snapChars = base.length;
    return true;
  }

  private setSnapState(index: number, next: string): void {
    const states = this.snapStates!;
    if (states[index] === next) return;
    this.snapChars += next.length - states[index].length;
    states[index] = next;
  }

  /** Discard redo-side mirror states/entries (a new edit branches from the cursor). */
  private truncateSnapshotsToCursor(): void {
    if (!this.snapStates) return;
    if (this.snapEntries.length > this.snapCursor) {
      for (let index = this.snapCursor + 1; index < this.snapStates.length; index++) this.snapChars -= this.snapStates[index].length;
      this.snapStates.length = this.snapCursor + 1;
      this.snapEntries.length = this.snapCursor;
    }
  }

  private appendSnapshot(label: string, origin: HistoryOrigin, stateAfter: string): void {
    if (!this.snapStates) return;
    this.truncateSnapshotsToCursor();
    this.snapEntries.push({ label, origin });
    this.snapStates.push(stateAfter);
    this.snapChars += stateAfter.length;
    this.snapCursor = this.snapEntries.length;
  }

  /** Keep the mirror within its memory budget, trimming the oldest undo depth (live log too). */
  private trimSnapshotMemory(): void {
    if (!this.snapStates) return;
    while (this.snapChars > this.snapMemoryBudget && this.snapCursor > 0) {
      const coveredUndo = this.snapCursor;
      const uncovered = this.undoStack.length - coveredUndo;
      if (uncovered < 0) {
        this.resetSnapshots();
        return;
      }
      // Drop all older/uncovered live undo entries plus the oldest covered entry.
      this.undoStack.splice(0, uncovered + 1);
      this.snapChars -= this.snapStates[0].length;
      this.snapStates.shift();
      this.snapEntries.shift();
      this.snapCursor--;
    }
    // Over budget with no undo side left: drop the farthest redo states (newest undone entries).
    while (this.snapChars > this.snapMemoryBudget && this.snapEntries.length > this.snapCursor) {
      const lastEntry = this.snapEntries.length - 1;
      this.snapChars -= this.snapStates[lastEntry + 1].length;
      this.snapStates.pop();
      this.snapEntries.pop();
      this.redoStack.shift();
    }
    this.pruneDetached();
  }

  /**
   * Snapshot payload for persistence, trimmed to at most `maxChars` total state
   * characters (oldest undo states first, then farthest redo states). Returns null
   * when no snapshot history is available.
   */
  exportSnapshots(maxChars: number): PersistedHistory | null {
    if (!this.snapStates || !this.snapEntries.length) return null;
    if (this.snapStates.length !== this.snapEntries.length + 1) return null;
    if (this.snapCursor < 0 || this.snapCursor > this.snapEntries.length) return null;
    const states = this.snapStates.slice();
    const entries = this.snapEntries.map((entry) => ({ ...entry }));
    let cursor = this.snapCursor;
    let chars = states.reduce((sum, state) => sum + state.length, 0);
    while (chars > maxChars && entries.length > 0) {
      if (cursor > 0) {
        chars -= states[0].length;
        states.shift();
        entries.shift();
        cursor--;
      } else if (states.length > cursor + 1) {
        chars -= states[states.length - 1].length;
        states.pop();
        entries.pop();
      } else break;
    }
    if (!entries.length) return null;
    return { version: 1, states, cursor, entries };
  }

  /**
   * Replace the current log with snapshot-based entries from a persisted payload.
   * `apply` writes a stored state text back into the live document/editor.
   */
  restoreSnapshots(payload: PersistedHistory, apply: (text: string) => void): boolean {
    if (!payload || payload.version !== 1) return false;
    if (!Array.isArray(payload.states) || !Array.isArray(payload.entries)) return false;
    if (payload.states.length !== payload.entries.length + 1) return false;
    if (!Number.isInteger(payload.cursor) || payload.cursor < 0 || payload.cursor > payload.entries.length) return false;
    for (const state of payload.states) if (typeof state !== 'string') return false;
    for (const entry of payload.entries) {
      if (!entry || typeof entry.label !== 'string') return false;
      if (entry.origin !== 'tree' && entry.origin !== 'code' && entry.origin !== 'command') return false;
    }
    const states = payload.states.slice();
    const meta = payload.entries.map((entry) => ({ ...entry }));
    const entries: InternalEntry[] = meta.map((item, index) => ({
      label: item.label,
      origin: item.origin,
      undo: () => apply(states[index]),
      redo: () => apply(states[index + 1]),
    }));
    this.undoStack = entries.slice(0, payload.cursor);
    this.redoStack = entries.slice(payload.cursor).reverse();
    this.detachedModels = [];
    this.snapStates = states;
    this.snapEntries = meta;
    this.snapCursor = payload.cursor;
    this.snapChars = states.reduce((sum, state) => sum + state.length, 0);
    this.notify();
    return true;
  }

  /* ------------------------------ internal ------------------------------ */

  private push(entry: InternalEntry, snapshotAfter?: string | null): void {
    const top = this.undoStack[this.undoStack.length - 1];
    if (top) top.open = false;
    this.undoStack.push(entry);
    this.redoStack = [];
    if (this.snapStates) {
      if (typeof snapshotAfter === 'string' && snapshotAfter.length <= this.snapMaxChars) {
        this.appendSnapshot(entry.label, entry.origin, snapshotAfter);
        this.trimSnapshotMemory();
      } else {
        this.resetSnapshots();
      }
    }
    if (this.undoStack.length > HISTORY_LIMIT) {
      const before = this.undoStack.length;
      this.undoStack.shift();
      this.onUndoPrefixRemoved(1, before);
    }
    this.pruneDetached();
    this.notify();
  }

  /** Mirror bookkeeping after `k` oldest live undo entries were removed (out of `uBefore`). */
  private onUndoPrefixRemoved(k: number, uBefore: number): void {
    if (!this.snapStates) return;
    const uncovered = Math.max(0, uBefore - this.snapCursor);
    const removedCovered = Math.max(0, k - uncovered);
    if (removedCovered <= 0) return;
    if (removedCovered > this.snapCursor) {
      this.resetSnapshots();
      return;
    }
    for (let index = 0; index < removedCovered; index++) this.snapChars -= this.snapStates[index].length;
    this.snapStates.splice(0, removedCovered);
    this.snapEntries.splice(0, removedCovered);
    this.snapCursor -= removedCovered;
  }

  /** Drop retention records for models that no longer appear in either stack. */
  private pruneDetached(): void {
    if (!this.detachedModels.length) return;
    const referenced = new Set<object>();
    for (const entry of this.undoStack) if (entry.retain) referenced.add(entry.retain);
    for (const entry of this.redoStack) if (entry.retain) referenced.add(entry.retain);
    this.detachedModels = this.detachedModels.filter((record) => referenced.has(record.model));
  }

  /**
   * Remove history entries that depend on a pruned model. Removing a model's
   * operations invalidates everything after them chronologically, so the stacks are
   * truncated rather than hole-punched.
   */
  private dropModelEntries(model: object): void {
    let undoCut = -1;
    this.undoStack.forEach((entry, index) => {
      if (entry.retain === model) undoCut = index;
    });
    if (undoCut >= 0) {
      const before = this.undoStack.length;
      this.undoStack.splice(0, undoCut + 1);
      this.onUndoPrefixRemoved(undoCut + 1, before);
    }

    // redoStack[0] is the newest undone entry; redo replays from the end (oldest) to 0.
    // If the oldest replayed pruned entry is at index k, entries 0..k depend on it.
    let redoCut = -1;
    this.redoStack.forEach((entry, index) => {
      if (entry.retain === model) redoCut = Math.max(redoCut, index);
    });
    if (redoCut >= 0) {
      this.redoStack.splice(0, redoCut + 1);
      if (this.snapStates) {
        const coveredRedo = this.snapEntries.length - this.snapCursor;
        // While mirroring, every redo entry is covered (mirrors restart at pushes).
        if (this.redoStack.length === coveredRedo - (redoCut + 1)) {
          const keepRedo = this.redoStack.length;
          for (let index = this.snapCursor + keepRedo + 1; index < this.snapStates.length; index++) {
            this.snapChars -= this.snapStates[index].length;
          }
          this.snapStates.length = this.snapCursor + keepRedo + 1;
          this.snapEntries.length = this.snapCursor + keepRedo;
        } else {
          this.resetSnapshots();
        }
      }
    }
    if (undoCut >= 0 || redoCut >= 0) this.notify();
  }

  private notify(): void {
    this.revision++;
    const top = this.undoStack[this.undoStack.length - 1];
    const next = this.redoStack[this.redoStack.length - 1];
    this.snapshot = {
      canUndo: !!top,
      canRedo: !!next,
      undoLabel: top?.label ?? null,
      redoLabel: next?.label ?? null,
    };
    for (const listener of this.listeners) listener();
    this.onChange?.();
  }
}

const globalListeners = new Set<() => void>();
const histories = new Map<string, DocumentHistory>();

function notifyGlobal(): void {
  for (const listener of globalListeners) listener();
}

export function getDocHistory(docId: string): DocumentHistory {
  let history = histories.get(docId);
  if (!history) {
    history = new DocumentHistory(notifyGlobal, undefined, docId);
    histories.set(docId, history);
    notifyGlobal();
  }
  return history;
}

export function peekDocHistory(docId: string): DocumentHistory | undefined {
  return histories.get(docId);
}

/** Drop the log for a closed document. */
export function dropDocHistory(docId: string): void {
  if (!histories.delete(docId)) return;
  notifyGlobal();
}

/** Forget every log (used when the whole session is replaced). */
export function clearAllDocHistories(): void {
  histories.clear();
  notifyGlobal();
}

function subscribeGlobal(listener: () => void): () => void {
  globalListeners.add(listener);
  return () => {
    globalListeners.delete(listener);
  };
}

/** Reactive undo/redo state for the header buttons and tooltips. */
export function useDocHistory(docId: string | null | undefined): HistorySnapshot {
  return useSyncExternalStore(subscribeGlobal, () => (docId ? (histories.get(docId)?.snapshot ?? EMPTY_SNAPSHOT) : EMPTY_SNAPSHOT));
}
