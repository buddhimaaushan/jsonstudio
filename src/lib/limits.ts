/**
 * Central performance and safety limits.
 *
 * A browser cannot build a full object model of an arbitrarily large JSON file:
 * 512 MB of JSON typically becomes multiple GB of JS objects and a 512 MB string
 * is already close to V8's maximum string length. The editor therefore has two
 * modes:
 *   - interactive editing up to `editableBytes` (safe on typical desktops),
 *   - streaming validation/statistics up to `maxImportBytes` (no object model).
 */
export const LIMITS = {
  /** Largest file accepted at all (streaming analysis). */
  maxImportBytes: 1024 * 1024 * 1024,
  /** Largest file opened in the interactive editor. */
  editableBytes: 128 * 1024 * 1024,
  /** Warn before opening files this large. */
  warnBytes: 16 * 1024 * 1024,
  /** CodeMirror is skipped above this many characters (tree/form/table still work). */
  codeEditorChars: 32 * 1024 * 1024,
  /** Documents above this size are not persisted in the local session. */
  persistBytes: 128 * 1024 * 1024,
  /** Large documents are persisted only after this much idle time. */
  persistLargeDelayMs: 8000,
  /** Auto-parse is disabled above this many characters (parse on demand instead). */
  autoParseChars: 2_000_000,
  /** Tree search result cap. */
  searchResults: 20_000,
  /** Query result cap. */
  queryResults: 50_000,
  /** Undo/redo history snapshots are persisted across reloads up to this document size (characters). */
  historySnapshotMaxChars: 512 * 1024,
  /** In-memory budget of snapshot state characters kept per document (oldest undo depth is trimmed). */
  historySnapshotMemoryChars: 8 * 1024 * 1024,
  /** Stored snapshot budget per document in IndexedDB. */
  historyPersistCharsPerDoc: 2 * 1024 * 1024,
  /** Stored snapshot budget across all documents in IndexedDB. */
  historyPersistCharsTotal: 8 * 1024 * 1024,
  /** Table column inference scan limit. */
  tableScanRows: 20_000,
  /** Row count above which table sorting is refused. */
  tableSortRows: 1_000_000,
  /** Max characters per side in the compare view. */
  compareChars: 8 * 1024 * 1024,
  /** Share-link soft limit (URLs cannot carry huge documents). */
  shareSoftChars: 4 * 1024 * 1024,
  /** Hard cap for a decoded share payload. */
  sharePayloadBytes: 8 * 1024 * 1024,
  /** Hard cap for decompressed share content. */
  shareDecodedBytes: 64 * 1024 * 1024,
} as const;

/** Human-readable limits used in messages and docs. */
export const LIMIT_LABELS = {
  maxImport: '1 GB',
  editable: '128 MB',
  codeEditor: '32 M characters',
  persist: '128 MB',
  historyPersist: '512 KB',
} as const;
