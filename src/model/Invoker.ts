export interface HistoryEntry {
  label: string;
  redo: (() => void)[];
  undo: (() => void)[];
}

/** Minimal undo/redo controller used by TreeModel (the default Invoker or the document log). */
export interface HistoryController {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly undoLabel: string | null;
  readonly redoLabel: string | null;
  exec(label: string, redo: () => void, undo: () => void): void;
  beginBatch(label: string): void;
  endBatch(): void;
  undo(): string | null;
  redo(): string | null;
  clear(): void;
}

/** Undo/redo stack with support for batching several operations into one step. */
export class Invoker implements HistoryController {
  private undoStack: HistoryEntry[] = [];
  private redoStack: HistoryEntry[] = [];
  private batch: HistoryEntry | null = null;

  constructor(
    private readonly limit = 300,
    private readonly onChange?: () => void,
  ) {}

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  get undoLabel(): string | null {
    return this.undoStack[this.undoStack.length - 1]?.label ?? null;
  }

  get redoLabel(): string | null {
    return this.redoStack[this.redoStack.length - 1]?.label ?? null;
  }

  /** Run `redo` now and remember both directions. */
  exec(label: string, redo: () => void, undo: () => void): void {
    redo();
    if (this.batch) {
      this.batch.redo.push(redo);
      this.batch.undo.push(undo);
      return;
    }
    this.push({ label, redo: [redo], undo: [undo] });
  }

  beginBatch(label: string): void {
    if (!this.batch) this.batch = { label, redo: [], undo: [] };
  }

  endBatch(): void {
    const batch = this.batch;
    this.batch = null;
    if (batch && batch.undo.length) this.push(batch);
  }

  undo(): string | null {
    const entry = this.undoStack.pop();
    if (!entry) return null;
    for (let i = entry.undo.length - 1; i >= 0; i--) entry.undo[i]();
    this.redoStack.push(entry);
    this.onChange?.();
    return entry.label;
  }

  redo(): string | null {
    const entry = this.redoStack.pop();
    if (!entry) return null;
    for (const fn of entry.redo) fn();
    this.undoStack.push(entry);
    this.onChange?.();
    return entry.label;
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
    this.batch = null;
    this.onChange?.();
  }

  private push(entry: HistoryEntry): void {
    this.undoStack.push(entry);
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack = [];
    this.onChange?.();
  }
}
