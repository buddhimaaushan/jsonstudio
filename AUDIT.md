# Audit — UI, UX & performance

Date: 2026-12-12 · Scope: the whole app (code, tree, form, table views, panels, dialogs, persistence, converters, workers)

## Method

- Static review of the tree model, editor bridge, persistence layer, converters and shortcuts.
- Regression tests added for every tree-model issue found (see `src/model/audit.test.ts`).
- Automated browser walkthroughs of all views, panels, dialogs and error paths (Chromium, production build).
- Lighthouse audits of the code, tree and table views.
- CPU profiles, Long Tasks API and `performance.memory` on a 17 MB / 1.4M-node document.
- All checks re-run after fixes: `tsc` clean, **37/37 tests pass**, production build OK, **Lighthouse 100/100/100** on all three views.

## Baseline after fixes

| Metric | Result |
| --- | --- |
| First contentful paint (local preview) | **216 ms** |
| Initial JS (gzip) | **190 KB** (CodeMirror's 132 KB, converters and workers load lazily) |
| CSS (gzip) | 9.6 KB |
| 17 MB / 1.4M-node document — open | sample generated in a worker; ~0.5 s main-thread parse |
| Typing in a 17 MB document | no re-parse (parse on demand via **Check** / view switch / format) |
| Expanding a 100,000-item array | **one 139 ms task**, 105 rows |
| Scrolling a 100,000-row virtualized tree | **no long tasks** |
| Search across 1.4M nodes (capped at 5,000 matches) | ~1.5 s, two 112 ms tasks (time-sliced) |
| **Large-file analyzer — 86 MB / 7.9M nodes** | **1.2 s · 71 MB/s**, worker, low memory |
| **Large-file analyzer — 490 MB / 45M nodes (512 MB class)** | **7.2 s · 68 MB/s**, worker, UI responsive |
| JS heap with the 17 MB document | 92–102 MB |
| Lighthouse (code / tree / table) | **100 / 100 / 100**, no failures |

## Fixed during this audit

### Critical — data corruption / crashes
1. **Object property removal corrupted the child cache.** Deleting any non-first object key spliced the wrong cached child, so later edits, duplicates and moves operated on the wrong key/value. Undo also re-inserted properties at the end.
2. **Duplicating/moving object properties ignored the real index.** Duplicates landed at the end and object moves could not be undone in place. Fixed via a single numeric `indexOf()` used everywhere (context menu, drag & drop, paste, Alt+↑/↓, undo).
3. **CodeMirror crash at end-of-document errors.** An error at the end of the text (e.g. `{ "broken": `) produced a decoration past the document length → `RangeError: Position 13 is out of range…`, repeatedly thrown inside the editor update loop. Error decorations are now clamped and skipped when empty.
4. **Stale document race when switching views.** Code edits are debounced (160 ms) and parsed later (260 ms). Switching to Tree/Form/Table/Query within that window could show or act on the *old* document. Text changes now mark the parse stale, `prepareMode` re-parses, and every action flushes pending editor edits first (`download`, `share`, `convert`, `repair`, tools, panels).
5. **Persistence never updated `savedText` and rewrote every document.** A saved document reappeared as “Unsaved” after reload; every autosave re-encoded all open docs (17 MB included) → multiple 150–450 ms long tasks. Persistence now stores each document separately, skips unchanged ones, restores the active tab, and delays large documents.
6. **Empty new documents were reported as invalid JSON** (red status, error markers, unusable visual views). Empty text is now a neutral state with a friendly “start with an object/array” panel.

### High
7. **Double download on Ctrl/⌘+S** (CodeMirror handler + global handler). Global shortcuts now ignore already-handled events.
8. **`?` shortcut never opened help** because Shift was part of the key. Works now.
9. **Global shortcuts fired behind open dialogs**, changing documents unexpectedly.
10. **Tree keyboard navigation did not work after clicking a row** (the tree container never received focus). Rows now focus the tree; `aria-activedescendant` tracks the focused row.
11. **Hover-only row actions unmounted an open ⋯ menu** when the pointer moved toward it. Menus stay pinned while open.
12. **Filter mode silently made Form/Table read-only** (edits were discarded without feedback). The tree-only filter is cleared when leaving the tree, and search highlights are cleared too.
13. **Missing Tailwind theme tokens** (`accent-fg`, `surface-hover`): the primary File menu button (then labelled Save) had low contrast (Lighthouse failure) and *all* hover backgrounds were missing. Added; contrast fixed.
14. **Icon-only header buttons had no accessible names** at narrow widths; sliders were unlabelled; CodeMirror had no `aria-label`. All fixed.
15. **App could hang on “Loading…”** if IndexedDB was wedged (e.g. during deletion). Boot now times out after 4 s and the error boundary uses a safe session reset.
16. **Worker failure broke schema validation silently.** Null-message guard added plus an automatic main-thread Ajv fallback.
17. **Unhandled conversions could corrupt values**: TOML dates, `Infinity`/`NaN` from JSON5, BigInts were stored as objects/numbers and serialized as `{}` or `null`. Importers now normalise everything to plain JSON.

### Medium / polish
18. Search results could freeze the panel: query results are capped (20,000) and previews truncated (20 KB).
19. File/URL imports are capped at 256 MB; share links at 8 MB encoded / 64 MB decoded.
20. Table header overlaid the first row and overflowed into the neighbouring split pane; fixed with a single clipped scroll container and a virtualization offset.
21. Toast overlapped the status bar; Stats “Clear” left a dead panel; stale schema results survived document switches; search highlights lingered after leaving the tree; stats now refresh.
22. Inline editors committed on Enter during IME composition (CJK input); now composition-safe.
23. Redundant/double parsing at boot is coalesced into one in-flight parse per document.
24. App-level **ErrorBoundary** with reload / copy error / reset session.
25. Close-others / close-all now ask once when unsaved edits exist.

### Second pass — every remaining audit item
26. **Lossless big integers.** Values beyond `Number.MAX_SAFE_INTEGER` are parsed with `lossless-json`'s `parseNumber` hook and stored as `bigint`, so formatting, copying, drag & drop, the tree/form/table editors and downloads all keep the exact digits. Status statistics show a “BigInts” count, and schema validation normalizes them safely.
27. **Duplicate-key detection.** A fast scanner reports every duplicate object path after parsing (for documents under 2 MB), shown as a status-bar warning and a toast after formatting. Lossless parsing is configured to match `JSON.parse` (last value wins) so it never silently falls back to a lossy parser.
28. **Parse on demand.** Documents over 2 MB are no longer re-parsed while typing. The status bar shows “Not checked” with a **Check** action; switching views, formatting, schema validation and queries parse on demand. Medium documents use a longer debounce.
29. **Sample generation in a worker.** The 100k-record sample is generated off the main thread (with main-thread fallback), removing the ~1 s generation freeze.
30. **Regex search in a worker with a 10 s timeout.** Catastrophic backtracking can no longer freeze the UI; the worker is terminated and a clear error is shown (verified with `(a+)+$`).
31. **URL import timeout.** Fetches abort after 30 s with a specific timeout message; size limits enforced before and after reading.
32. **Persistence warnings.** Oversized documents (>32 MB) and storage failures now surface a one-time “Session not saved” toast instead of failing silently.
33. **Table sorting semantics.** Sorting is visibly “view sort” with an **Apply order** button that persists the order through the model (undoable); key-column sorting is supported; adding a property starts editing its key cell.
34. **Form property naming.** Adding a property immediately opens an inline key editor (duplicate names rejected), and labels can be renamed by double-clicking.
35. **Responsive layout verified at 380 px.** The header fits exactly (compact menu for tools, undo/redo, panels and help; Open/Save/Settings remain), while the tab bar and status bar scroll horizontally. Displays are hidden with important variants so base button styles can't override them.
36. **Compare / diff view.** A virtualized, line-by-line diff between any two open documents or pasted text, with add/remove counts, whitespace/case options and swap, capped and computed lazily.
37. **Undo history reconciliation.** Restoring a code tab whose text changed while unmounted starts fresh code history, so Ctrl+Z in code cannot revert tree-owned edits; the tree's own undo still applies (verified end-to-end).

## Third pass — large-file architecture & raised caps

A browser cannot parse a 512 MB JSON file into editable objects instantly: native `JSON.parse` would allocate several GB and block for many seconds, and a 512 MB string is near V8's maximum string length. The app now has two explicit modes instead of one unsafe cap:

| Cap | Old | New | Where |
| --- | --- | --- | --- |
| Import / streaming analysis | 256 MB | **1 GB** | `LIMITS.maxImportBytes` |
| Interactive editing | 256 MB (guard only) | **128 MB** safe ceiling | `LIMITS.editableBytes` |
| Code editor | always mounted | skipped above **32 M chars** (manual override) | `LIMITS.codeEditorChars` |
| Local session persistence | 32 MB | **128 MB** (large docs saved after 8 s idle) | `LIMITS.persistBytes` |
| Compare | 1 MB/side | **8 MB/side** | `LIMITS.compareChars` |
| Tree search results | 5,000 | **20,000** | `LIMITS.searchResults` |
| Query results | 20,000 | **50,000** | `LIMITS.queryResults` |
| Table column scan / sort limit | 5,000 / 200,000 | **20,000 / 1,000,000** | `LIMITS.tableScanRows/tableSortRows` |

New in this pass:
- **Streaming large-file analyzer** (Open menu or automatically for files > 128 MB): a worker streams the file through a custom byte-level validator/counter. No objects or tokens are allocated, memory stays flat, and the UI shows live progress. 86 MB was processed in 1.2 s (71 MB/s); 490 MB with 45M nodes in 7.2 s (68 MB/s) — verified in the browser with zero errors.
- **Custom `StreamingJsonScanner`** (replaces a tokenizer library): validates full JSON grammar (numbers, literals, escapes, unicode escapes, nesting, trailing commas, control characters) across arbitrary chunk boundaries, including multi-byte UTF-8 characters. 28 dedicated tests with 1-byte chunking.
- **Byte-level scanner tests**: valid/invalid cases and exact node/key/depth counts.
- **Code editor safety guard**: above 32 M characters the code view shows an explanation with “Open tree view” and an explicit “Open code editor anyway” override, preventing accidental CodeMirror freezes on 128 MB documents.
- **URL imports** are read as a byte-limited stream (no unbounded `response.text()`), and oversized URLs point users to the analyzer.
- **Persistence warnings** and session limits now follow the centralized `LIMITS`.
- **All limits are in one file**: `src/lib/limits.ts`.

Remaining reality check: 512 MB files are **analysis-only**; editing them in-browser would require a database-backed, indexed text engine rather than a JS object model. At ~7 s for 490 MB, even validation is fast rather than literally instant.

## Fourth pass — Phase 2 product gaps

Implemented after the large-file pass:

| Area | What changed | Verification |
| --- | --- | --- |
| Large URL analysis | **Analyze** works for remote URLs: the scanner worker fetches the URL with a 30 s connect timeout and streams `response.body` through the byte-level scanner (no download into memory). Opening a URL whose `Content-Length` or streamed size exceeds 128 MB hands it to the analyzer automatically; Open → URL has an explicit **Analyze** button (up to 1 GB, CORS permitting). | Dev-server test endpoint: duplicate URL analyzed (3 duplicates reported), 140 MB URL streamed and rejected at the right byte with clear error. |
| Analyzer duplicates & report | `StreamingJsonScanner` tracks key hashes per object (100,000-key cap per object with `duplicateCheckLimited` flag), reports duplicate count and first byte offsets; the dialog shows a warning card and **Download report** exports a JSON report (source, validity, error offset, full stats). | Scanner tests for cross-chunk duplicates, separate objects, capped huge objects; browser verification of dialog + downloaded `dupes.report.json`. |
| Touch UX | Coarse-pointer detection (`useCoarsePointer`): tree rows grow to 44 px, caret/action buttons/toolbar/multi-select bar get larger hit areas, table row actions stay visible on touch. Tree rows support **long-press** (480 ms, 10 px slop, haptic tick) opening the context menu, a **grip handle** (`GripVertical`, `touch-action: none`) drives pointer-based drag reordering with auto-scroll and drop indicators, and the context menu has **Move up / Move down** items. Fixed the `Alt+ArrowDown` keyboard move (same-parent index needs +2). | Browser: synthetic touch pointerdown on a row opened the context menu at 480 ms with Move up/down; synthetic touch drag from the grip moved `try` before `welcome` with drop indicator + undo entry. Desktop layout unchanged. |
| Unified undo | New document-level log (`model/docHistory.ts`, 300 steps). `TreeModel` accepts an injected `HistoryController`; `TreeDocHistory` records inverse tree operations into the document log with the model they belong to. CodeMirror's native history is removed: transactions are recorded as text splices (typing bursts < 700 ms / single-char edits merged; paste/multi-char edits are separate steps) and replayed through the editor or, when unmounted, by patching text + re-parsing. Undoing a tree edit in code view serializes the model into the editor; undoing an old tree edit after intermediate code edits re-adopts and serializes the original model. Header Undo/Redo buttons and shortcuts read the same log in every view. | 10 new unit tests (log ordering, grouping, inverse order, redo clearing, cross-origin tree↔code flows, model re-adoption, per-document isolation, injected controller). Browser on the production build: tree Delete → Ctrl+Z in Code restored `"private": true` in CodeMirror; Ctrl+Shift+Z redid it; typing `false` in Code → Ctrl+Z in Tree restored `true`; Ctrl+Shift+Z redid `false`. |
| Structural compare | `lib/json/structDiff.ts`: key-order-insensitive structural diff with exact decimal/bigint comparison, LCS-aligned arrays, added/removed/changed/moved rows, small added/removed containers expanded to leaf rows (≤ 24 leaves, depth ≤ 24) so moved values are matched even inside new containers, large containers summarized, 20,000-row cap. Compare dialog defaults to **JSON structure** with **Text lines** still available; badges per kind; friendly invalid-JSON error with one-click switch to text lines. | 13 new unit tests (key order, semantic numbers, moved across paths/arrays, partial-container move, LCS insert/remove, large-array fallback, bigint/raw decimals, truncation). Browser: pasted variant showed `+2 added −1 removed ~1 changed`, exact 21-digit change `…999 → …998`. |
| Table scan all | Table toolbar shows **Scan all columns** when rows exceed 20,000: time-sliced 10,000-row chunks with progress, cancel, 1,000,000-row guard; discovered keys are merged into columns and the status switches to “columns scanned from all N rows”. Any edit/navigation cancels or resets the scan. | Browser: 20,005-row endpoint initially showed `1 columns` + Scan button; after scan showed `a` + `late` columns and “columns scanned from all 20,005 rows”. |
| Lossless decimals | New `RawNumber` wrapper (`lib/json/rawNumber.ts`): `parseJson` runs the lossless parser when a pre-scan finds >15 significant digits or extreme exponents; safe integers/round-tripping decimals stay numbers, huge integers stay BigInt, everything else keeps its source lexeme. Handled across `getType`/`isContainer`/`deepClone`/previews, serializer (sync + async; native fast path skipped when raw values exist), numeric parsing/editing/setValue equality, tree/table/form display & editors, stats, search, code completion index, structural diff, per-format export, query/schema engines (native-number clone only when needed), and clipboard/duplicate/paste paths. | 12 new unit tests (round trips for long decimals and `1e400`/`1e-400`, formatting, clone, model editing/duplication/history no-op, search/stats, diff, native conversion). Browser: URL document with 19–25-digit decimals, `1e400` and a 30-digit integer displayed exactly in Tree and survived Format (Ctrl+Enter) in Code. |

## Fifth pass — fixing the remaining issues & risks

Every code issue/risk listed at the end of Phase 2 was addressed:

| Issue | Fix | Tests / verification |
| --- | --- | --- |
| Old tree models retained by undo history (memory) | History entries carry `retain: model`; `setParsed`/`dropDoc` call `noteDetachedModel(model, textLength)`. `DocumentHistory` tracks detached models (oldest first) with a ~16M source-char budget, always keeps the newest, prunes the oldest and truncates only the dependent undo prefix / redo suffix; references no longer present in either stack are dropped on every push. | 2 new unit tests (retention budget pruning, redo-stack pruning); live-model entry drops the oldest depth rather than leaking. |
| Analyzer duplicate detection hash collisions | Removed FNV-1a hashing. `StreamingJsonScanner` now stores the exact raw key bytes (one code unit per byte) per object, capped at 100,000 keys **or 4 MB of key bytes**; exceeded caps set `duplicateCheckLimited`. Escaped equivalents remain separate by design. | Scanner tests: exact duplicate matching of UTF-8/emoji/escaped keys across 1-byte chunks, escaped equivalents not merged, giant keys hitting the byte cap (39 scanner/reader tests total). |
| URL analysis stall timeout | New `lib/json/streamReader.ts` (`readChunksWithStallTimeout`) applies a 30 s inactivity timeout per chunk (connect timeout unchanged), cancels the reader on stall and throws a clear message; the scan worker uses it for URLs only. | 5 unit tests with fake readers (normal, empty chunks, stall before first chunk, stall between chunks, disabled timer). |
| Split-view edits last-writer-wins | When a code editor is mounted, `TreeDocHistory.record` (and tree undo/redo in `applyTreeHistoryStep`) immediately mirrors the model into the document text, store and editor via `syncModelToCode`. ≤ 2M chars: synchronous, so the code pane never shows stale text; > 2M: sliced `stringifyAsync` with the code editor locked read-only (`EditorApi.setLocked`) until the newest token commits. Stale async results are discarded by token; pending syncs are cancelled on parse/drop/undo/close. | New test: tree edit with mounted editor syncs text + `syncText` immediately and keeps the model live; lazy behavior preserved without an editor. Browser (split Code + Tree): deleting `"b"` in the tree immediately showed `{\n  "a": 1\n}` in CodeMirror, Ctrl+Z in the code pane restored both panes and toasted “Undone: Delete”. |
| Tree undo in Code: main-thread blocking + format loss | Explicit format actions store `DocumentFormatStyle` ({indent: minify?0, sortKeys, escapeUnicode}) per document; `syncTextFromTree`, `serializeModelSync`, split sync and tree-undo serialization all reuse it. Large documents use sliced async serialization with the editor locked instead of blocking. Resetting via a plain Format clears overrides. | Tests: minify/sort-desc style reused after tree edit and undo, reset falls back to settings; browser: Minify via palette → header/toolbar undo labelled via `Undone: Minify document`; editing a tree value in split view kept the code pane minified (`{"a":7,"b":2}`) and undo kept it minified. |
| Code undo re-parsed on every step | `applyTextHistory` moved to `commands.ts`; it eagerly parses only when a visual view is mounted (`mode !== 'code'` or split view). In a code-only view the debounced parser / on-demand parsing handles it. Code edits still refresh visual views immediately when undone from tree/form/table. | Existing unified-history tests + browser undo in split view (tree pane refreshed). |
| Typing grouping merged distant edits within 700 ms | `recordTextChange` only appends when the single-character edit continues at the caret left by the previous edit: insert at caret, backspace at caret−1, or forward-delete at caret. Time window stays 700 ms. | 2 new unit tests: distant edits stay separate steps; backspace/forward-delete sequences group and undo as one step in reverse order. |
| Whole-text tools cleared history / generic labels | `replaceDocumentText(docId, text, label)` no longer clears the log: from the Code view the whole-document replacement is dispatched with a `historyLabel` annotation (Format document / Minify document / Sort keys / Escape Unicode / Repair document / tool label); from visual views the replacement is applied + re-parsed and recorded as a labelled forward/backward whole-text entry. Repair and text tools read the current text through `outputText` (flushing typing and serializing tree edits first). | New tests: labelled visual whole-text replacement undo/redo re-parses; older tree history survives and undoes correctly after the tool entry; format action from code view records label “Sort keys” and stores the style. Browser: `Undone: Minify document` / `Redone: Minify document`. |
| RawNumber fragile across structuredClone / postMessage | `RawNumber` now carries an enumerable `__jsonStudioRawNumber` brand; `isRawNumber` recognises both instances and cloned plain objects; all display/search/export/sort/convert paths use `.raw` / `numericText` instead of `String()`; `toNativeNumbers` is iterative. (`JSON.stringify` on a raw value without the app serializer still emits the branded object by design; app paths use the iterative serializer or conversion helpers.) | New tests: structuredClone copy is still a number primitive in type helpers, preview, serializer, diff and native conversion; deep-clone keeps the raw value. |
| Query/export conversion cost + sort mis-order for high-precision decimals | Added exact `compareDecimalText` / `compareNumericValues` (arbitrary length, signs, exponents, zero); TreeModel sort tokens compare numeric values exactly; Table sorting detects JSON number tokens and compares them exactly; `toNativeNumbers` is stack-safe (20,000-level test). Conversion clones only when a raw decimal is actually present (unchanged necessary cost for third-party engines). | New tests: exact comparison table (negatives, zero, exponents, 1e400), TreeModel sort of raw decimals/BigInts asc/desc, iterative 20k-deep conversion. |
| README claimed JSON Schema draft-07+ | README feature list and SidePanel now state **draft-07** accurately (Ajv default). | Docs/UI text. |
| History not persisted across reload | Kept intentionally session-scoped (reloading restores documents, not undo closures), now stated explicitly in README/AUDIT like other desktop editors. | — |

## Sixth pass — pre-deployment polish

Production-readiness pass before deploying, addressing every remaining polish item from the plan except cross-reload undo persistence (kept session-scoped by design):

| Item | What changed | Tests / verification |
| --- | --- | --- |
| RawNumber boundary hardening | `RawNumber.toJSON()` now throws a descriptive error so any future plain `JSON.stringify` misuse fails loudly instead of emitting an internal marker object. `types.safeStringify` / `previewValue` no longer use `JSON.stringify`: a new bounded, stack-safe `serializeJsonLike` understands RawNumber/bigint, never triggers `toJSON`, and stops previewing huge containers after `max + 1` characters (previews of matches inside giant objects are cheap, deep nesting is capped with `"…"`). | New tests: `JSON.stringify(raw)` throws, structured-clone copies still serialize through the app serializer, exact preview/cell text without markers, bounded preview of a 50k-element array, 5,000-deep preview, bigint + raw cells. |
| Native-number conversion cache | `toNativeNumbers` caches the converted copy (or the identity for raw-free documents) in a `WeakMap` keyed by the root object. `TreeModel.afterEdit()` calls `invalidateNativeNumbers(root.value)` on every edit/undo/redo so in-place mutations never see stale copies; replaced documents are garbage-collected with their cache entry. | New test: repeated conversion returns the same cached object, raw-free docs return identity, a tree edit produces a fresh conversion with the updated value. |
| Analyzer duplicate samples | `StreamingJsonScanner` now tracks container path segments (object keys as raw bytes, array indices) and decodes duplicate keys (UTF-8 + JSON escapes) to report `duplicateSamples: { path, key, offset }[]` (up to 8, aligned with `duplicateOffsets`). The dialog warning card lists sample paths with byte offsets, the summary mentions an example path, and the JSON report includes the samples. | 3 new scanner tests: paths across objects/arrays/unicode/escaped keys with exact offsets, root-array/nested paths, alignment when duplicates exceed the sample cap. Browser: warning card showed `$.a (byte 7), $.b.x (byte 24), $.list[0].k (byte 46)`. |
| Analyzer → editor for URLs | The analyzer’s **Open in editor** button now also works for analyzed URLs whose measured size is ≤ 128 MB (it closes the dialog and fetches the URL into a document, reusing the existing CORS/error handling). | Browser: analyzed `/dupes.json` over URL → clicked Open in editor → document opened with the 3-duplicate status warning and “Document loaded from URL” toast. |
| Duplicate warnings for documents > 2 M chars | Extracted `findDuplicateKeys` into dependency-free `lib/json/duplicates.ts`; added `duplicates.worker.ts` + `duplicatesClient.ts` (1.5 kB worker chunk). `parseJson` now returns `duplicates: undefined` above the 2 M synchronous limit instead of `[]`, and `runParse` launches the worker after a successful parse, applying the warning only if the document text is still unchanged and valid. | Browser: opened a 3.4 MB document with two duplicate keys → parse succeeded and the status bar showed “2 duplicate keys” after the background worker finished. Existing duplicate tests still pass through the re-exported module. |
| Undoable formatting of unsaved tree edits | `applyFormat` captures the previous style; when formatting a tree-dirty document (which `outputText` has serialized first) it keeps the live model and records a `command` history entry that toggles `{ text, format style }` between pre-format and formatted serialization, leaving the model’s own edit history intact underneath. Plain text formatting from Code view or visual views was already recorded/labelled in the fifth pass. | New test: tree edit → Minify → `Minify document` step; undo restores pre-format text + previous style and keeps the model; redo re-minifies; undoing again undoes the tree edit on the same model. Browser: format on unsaved tree edit → Undo button showed “Undone: Minify document”. |
| JSON Schema drafts 2019-09 / 2020-12 | New `schemaDraft.ts` picks the dialect from `$schema` (default draft-07). The schema worker lazily instantiates `Ajv`, `Ajv2019` or `Ajv2020`; the main-thread fallback dynamically imports the matching Ajv build. Side panel text and README updated. | 5 new tests: draft detection table, draft-07 `required/type`, 2019-09 `dependentRequired`, 2020-12 `prefixItems` + `items: false`, invalid schema error. Browser (worker path): 2020-12 schema with `dependentRequired` reported “must have property c when property a is present”. |
| Playwright E2E suite | Added `@playwright/test`, `playwright.config.ts` and `e2e/app.spec.ts` (7 Chromium tests at 1280×800): production build served via `vite preview`, all four views, tree→code unified undo, split-view mirror + undo, labelled Minify undo/redo, lossless decimals/big integers in the tree, analyzer duplicate paths + report download (`dupes.report.json`), and draft 2020-12 schema validation in the worker. `npm run test:e2e` runs it. | **7/7 passed** (31.6 s) locally against the production build. |
| CI workflow | Added `.github/workflows/ci.yml`: Node 22, `npm ci`, typecheck, unit tests, production build, Chromium install + E2E, dist artifact and failure report (7-day retention) on pushes to `main` and pull requests. | Not executed here (no git repository in this workspace). |
| Post-polish Lighthouse | Re-ran Lighthouse on the production build after the polish pass. | **100 accessibility / 100 best practices / 100 SEO** on Code, Tree and Table views, zero failures. |
| README / UI copy | README feature list, architecture notes and Known limitations updated for every item above; schema panel copy mentions all three drafts; analyzer copy mentions exact raw-key comparison, caps and samples; new Getting started note for CI. | Docs reviewed against implementation. |

## Seventh pass — cross-reload undo, cross-browser/touch E2E, deployment

| Item | What changed | Verification |
| --- | --- | --- |
| Persisted undo/redo history | `DocumentHistory` now maintains a bounded **text-snapshot mirror** for documents ≤ 512 KB (`LIMITS.historySnapshotMaxChars`): `states[]` (state after each entry), cursor, labels/origins. Code edits derive the next state from their splices; tree entries supply the serialized model state (cheap at this size); format-on-tree-dirty supplies its formatted state; whole-text replacements derive from splices. Memory is capped (`historySnapshotMemoryChars` 8M chars: oldest undo depth trimmed), and `exportSnapshots(maxChars)` trims oldest undo states then farthest redo states for storage (2M chars/doc, 8M total). `persistence.ts` writes the payload with the IndexedDB document and tracks history revisions; `loadSession` returns histories; `App` restores them via `restorePersistedHistory`, accepting only when state[cursor] matches the restored text. Snapshot entries replay by writing stored state text through the editor (`syncText`) or text store + re-parse, never recording new edits. | 7 new unit tests: snapshot seeding/grouping/export, restore undo/redo replay, malformed payload rejection, storage-budget trimming, memory-budget depth trimming, mirror reset/re-seed, undo past tracked range. E2E on Chromium, Firefox and WebKit: Minify + Format in the editor → reload → Ctrl+Z twice (labels `Format document`, `Minify document`) and Ctrl+Shift+Z twice restore both states. |
| Cross-browser E2E | Playwright projects added for desktop Chromium, Firefox and WebKit (1280×800), plus emulated Pixel 7 (Chromium mobile) and iPhone 13 (WebKit mobile) with `isMobile`/`hasTouch`. Mobile spec (`e2e/mobile.spec.ts`) asserts no horizontal overflow, `(pointer: coarse)` active, tree rows ≥ 40 px (44 px), enlarged toolbar buttons, long-press (pointerType touch) opening the Move up/down context menu, and grip touch-drag reordering with drop indicator. CI installs all three engines. | **28/28 E2E tests pass** across 5 projects: 8 desktop tests × 3 engines + 2 touch/mobile tests × 2 mobile projects. |
| Deployment | Created a **Git-connected** Cloudflare Pages project `jsonstudio` with the clean subdomain **https://jsonstudio.pages.dev/** (source: `buddhimaaushan/jsonstudio`, production branch `main`, build `npm run build` → `dist`, `NODE_VERSION=22`). Earlier direct-upload project `json-studio` was only a staging step. `_headers` verified live (immutable asset cache, revalidated app shell, `nosniff`, referrer policy). Pushing to `main` now triggers both GitHub CI and a production Pages deployment. | Project API response confirmed `subdomain=jsonstudio.pages.dev`, source GitHub repo; live URL and automatic deployment verified. |

## Eighth pass — full QA & UI/functionality audit

A full QA pass against the production build is documented in [`QA.md`](./QA.md). Defects found and fixed in this pass:

- **Form accessibility:** inputs/toggles lacked accessible names and several controls were below the 24 px touch-target minimum. Added explicit labels, larger switches/buttons/chips, and F2 key renaming; Form Lighthouse accessibility 0.90 → 100.
- **Table keyboard access:** editable cells were mouse-only and had no accessible names. Cells are now keyboard-focusable buttons with names that include visible text; Enter/Space edits; table Lighthouse remains 100.
- **Dialog labels:** Convert (0.94) and Share (0.94) textareas/inputs lacked labels; string-editor and go-to inputs were also tightened. All audited dialogs now 100.
- **Compare guidance:** with only one document, Compare said “No differences”; it now explains how to choose/paste a second side.
- **Menu accessibility:** open dropdown/context menus triggered an `aria-hidden` focusable-descendant audit; menus are now non-modal and menu-open Lighthouse is 100.
- **Reduced motion:** added `prefers-reduced-motion` handling.

Follow-up from visual QA:

- **Code search panel layering:** CodeMirror’s built-in search panel uses vendor z-index 300/500 and painted above Settings and Keyboard shortcuts dialogs while they were open. `.cm-panels` and `.cm-tooltip` are now capped below the side panel and modal layers (z-index 20/30); a Playwright regression test checks the layer order.

Automated evidence after the fixes: **150/150 unit tests**, **76/76 Playwright tests** across Chromium/Firefox/WebKit + Pixel 7/iPhone 13 profiles, Lighthouse 100 Accessibility/Best Practices/SEO on Code/Tree/Form/Table and all audited dialogs. Residual findings (P3/Info) are listed in `QA.md`; no P0/P1/P2 issues are open.

## Ninth pass — QA cycle 2: responsive, touch, accessibility & edge-case audit

A second full QA pass against the production build is documented in [`QA.md`](./QA.md) (cycle 2, 2026-12-16). It re-ran all automated suites, audited 320–1440px layouts and dialogs, and exercised deeper functional and touch flows.

Fixed in this pass:

- **Mobile/tablet tool access (QA-19):** below `lg` (1024px), Format/Repair/Text tools/Command palette were unreachable and 640–1023px had no More tools at all. Added a scrollable compact **More tools** menu for all `<lg` with Format and Text tools submenus, Repair JSON, command palette and panel toggles; folded Query/Schema/Statistics into it below `lg`.
- **Mobile tree search (QA-15, QA-28, QA-29):** search input collapsed to 0px and controls ran off-screen; toolbar overlapped the root row. Small screens now get a static toolbar/search row with a full-width input, wrapping controls, and screen-reader-only text on the icon-only search button.
- **Form layout and hidden row actions (QA-14, QA-16):** Form widened the workspace to 450px at a 390px viewport and clipped row actions; actions were also hover-only/invisible on touch and invisible during keyboard focus. Fixed via `min-w-0` on Workspace/Form, coarse-pointer visible actions with ≥28px targets, `group-focus-within` reveal and focus rings; Table row actions are 24–28px too.
- **Phone dialog overflow (QA-18):** Analyze footer actions rendered at negative x at 390/320px, Share buttons overflowed at 320px and Open dialog tabs overflowed at 320px. Modal footers/rows now wrap; Analyze limit caption is `lg+`; Open tabs wrap; tested at 320px and mobile projects.
- **Font size setting (QA-17):** CodeMirror font size was overridden by `.cm-editor { font-size: inherit }`; removed the override, scaled line numbers in `em`, and corrected the hint to “Code editor font size”.
- **Duplicate document (QA-20):** duplicating a tab with unsaved Tree edits or pending code typing copied stale text; now awaits `outputText` (flush + serialize) first.
- **Convert dialog error state (QA-21):** invalid JSON export put the error text in the output box while Copy/Download stayed enabled, and switching to Import mid-export could leave `busy` stuck. Added an explicit alert, disabled actions on error, and reset busy on direction switch.
- **Oversized file handoff (QA-22):** choosing a >128 MB file through Open → File switched to the analyzer and immediately closed it; removed the clobbering `close()`.
- **Schema/Query state ownership (QA-23):** schema error markers persisted across document switches/schema edits, and in-flight query/schema results could land on another document; added marker ownership cleanup and request tokens.
- **Compare line options (QA-24):** “Ignore whitespace” only trimmed line edges; comparator now ignores all intra-line whitespace (plus optional case).
- **Empty workspace Open URL (QA-25):** button opened the dialog on the File tab; now opens the URL tab.
- **Table accessibility & polish (QA-26, QA-27):** lossless RawNumber cells had empty accessible names; fixed and added contextual `Open …` names on nested-value drill buttons (24px min height). Footer helper text truncates at 320px.
- **Tabs & touch targets (QA-30–QA-32):** document tabs now roving-focusable with ArrowLeft/Right switching, F2 rename, 24px focus-visible close buttons and visible close X on coarse pointers; CM search controls are ≥32px on touch; Share is disabled for too-long links.

Evidence after this cycle: **150/150 unit tests**, **106/106 Playwright tests** (desktop 32 × Chromium/Firefox/WebKit = 96; mobile 5 × Pixel 7/iPhone 13 = 10), clean typecheck/build, `npm audit --omit=dev` 0 vulnerabilities, 42 viewport/dialog geometry checks clean, Lighthouse 100 Accessibility/Best Practices/SEO on the final deployed build, and first-party-only network traffic.

## Tenth pass — QA cycle 3: deep-dive edge, large-document & keyboard audit

A third full QA pass is documented in [`QA.md`](./QA.md) (cycle 3, 2026-12-16). It re-ran typecheck/build/unit/E2E, exercised deeper tree/table/form operations and conversions, probed large-document paths and all keyboard shortcuts, and audited 320px/landscape layouts and live accessibility.

Fixed in this pass:

- **Deep Form nesting (QA-33):** Form recursively auto-opened every small container; a depth-18 document crashed the Chromium renderer, depth-12 caused horizontal overflow, and the built-in 500-level `deep-nesting.json` sample hung/crashed on switching to Form. Form now auto-opens about six JSON levels (deeper containers expand manually one level at a time), wraps/truncates headers, wraps action clusters (ignoring pointer events while hidden), preserves true indentation at every depth, and widens the card so the Form pane scrolls horizontally for very deep expansion. The built-in sample and a 44-level regression test render/expand without crash and verify horizontal scrolling.
- **XML attributes (QA-34):** XML export used `ignoreAttributes: true`, producing invalid `<@_id>` elements instead of attributes. Export now uses `ignoreAttributes: false` with `@_` prefix; import → export round-trips `<root id="7">` and repeated elements.
- **Converted URL filenames (QA-35):** `qa-feed.yaml` from a URL was named `qa-feed.yaml.json`; URL open now uses `jsonName()` and only adds `.json` when no extension exists (`qa-feed.json`).
- **Command palette accessibility (QA-36):** added focus trapping across input/results, Escape from any palette focus, `aria-modal="true"`, and trigger focus restoration on close.
- **Global shortcuts (QA-37):** bound the documented `Shift+Alt+M` Minify shortcut globally, made `Mod+Enter` Format work in Tree/Form/Table, and made Ctrl+F from Form/Table switch to Tree and open document search.
- **Multiple dropped files (QA-38):** the Open dialog drop zone opened only the first file; it now handles every dropped file, matching the multiple file input.

Additional verification: 38 MB / 1.5M-item document open → CodeMirror fallback (~9.2 s including parse), Tree switch (~0.78 s), Table switch (~1.6 s); 2.1 MB background duplicate warning (~0.72 s); all documented keyboard shortcuts; XML/CSV/TSV/YAML/TOML/JSON5/query-string edge conversions; raw base64 share-link fallback and Preview popup; deep Form manual expansion.

Evidence: **150/150 unit tests**, **121/121 Playwright tests** (desktop 37 × Chromium/Firefox/WebKit = 111; mobile 5 × Pixel 7/iPhone 13 = 10), clean typecheck/build, `npm audit --omit=dev` 0 vulnerabilities, Lighthouse 100 Accessibility/Best Practices/SEO on the final deployed build, first-party-only network and verified headers.

## Deep-nesting horizontal scrolling follow-up (QA-39, 2026-12-17)

Extended horizontal scrolling with true indentation from Form to every view:

- **Code view:** line wrap is automatically bypassed when any line has ≥24 leading whitespace characters (≈12 two-space nesting levels) or the document exceeds 2M characters, so deeply nested lines scroll horizontally instead of wrapping into unreadable continuations. Normal documents still wrap by default; the Line wrap setting hint documents the deep/large override and toggling wrap off still works.
- **Tree view:** rows deeper than 6 levels get a depth-based minimum width so key/value/actions are never squeezed to zero width. The tree pane scrolls horizontally, and keyboard navigation, search reveals and JSONPath/schema reveals auto-scroll horizontally to keep the focused row's value and actions visible; navigating back to shallow rows returns the scroll position.
- **Form view:** already widened the card and scrolled horizontally for deep expansion (QA-33); retained and covered by the deep regression test.
- **Table view:** drill-down breadcrumbs are now a horizontally scrollable `<nav aria-label="Table path">` that auto-reveals the newest crumb; status/scan controls stay pinned and the root crumb remains reachable by scrolling back.

Regression coverage: deep Code auto-unwrap + horizontal scroll, deep Tree keyboard focus auto-reveal + visible value/actions, deep Table breadcrumb scroll + root return, plus deep Form expand/scroll across Chromium, Firefox and WebKit.

Evidence after this follow-up: **150/150 unit tests**, **130/130 Playwright tests** (desktop 40 × Chromium/Firefox/WebKit = 120; mobile 5 × Pixel 7/iPhone 13 = 10), clean typecheck/build, Lighthouse 100 on the deployed views.

## File menu naming follow-up (QA-40, 2026-12-17)

The primary header dropdown was labelled **Save** although it contains Download, Save to disk, Copy to clipboard, Copy share link, Share link, Convert / import and Compare documents. Users looking for Compare could not find it and the label did not describe the menu's scope.

- Renamed the trigger to **File** with a `FileJson` icon and a chevron on desktop (visible name at ≥768px; icon-only on phones with `aria-label="File menu"`).
- Grouped the menu under **Save & export** (Download, Save to disk…), **Share & copy** (Copy to clipboard, Copy share link, Share link…) and **Convert & compare** (Convert / import…, Compare documents…).
- Renamed the command-palette category for `save.*` commands from “Save & share” to **File**.
- Updated desktop/mobile E2E selectors and extended the download test to assert the trigger name and section labels (150 unit, 130 Playwright at that point).

## Compare automatic-diff follow-up (QA-41, 2026-12-17)

Opening **File → Compare documents…** did not reliably show the diff until the **JSON structure** mode button was clicked: the dialog persisted state between opens and the initial run depended on a reset effect plus a 220 ms debounce.

- `CompareDialog` now mounts its body only while open, initializing the active document, first other open document and **JSON structure** mode directly from the store, so every open starts fresh with no stale state.
- The first comparison runs immediately on mount (no debounce) with a spinner shown while it resolves; the 220 ms debounce is kept only for live edits (typing pasted JSON, toggles).
- Regression test opens Compare with two tabs and asserts `1 difference`, `~1 changed` and the `$:` row appear without clicking any mode button, then switches to Text lines, closes and reopens to verify automatic fresh results in Chromium, Firefox and WebKit.

Evidence after this follow-up: **150/150 unit tests**, **133/133 Playwright tests** (desktop 41 × Chromium/Firefox/WebKit = 123; mobile 5 × Pixel 7/iPhone 13 = 10), clean typecheck/build.

## Open findings & limitations

| # | Severity | Area | Finding | Recommendation |
| --- | --- | --- | --- | --- |
| 1 | Low | Data | Integers and decimals are lossless for JSON, but duplicate keys still cannot be preserved in an object model (detected and warned), and third-party formats/queries/schema see raw decimals as doubles. `RawNumber` instances rely on app helpers for serialization: `toJSON()` now throws on plain `JSON.stringify`, while structured-clone copies are recognised by the app helpers and converted before external engines. | Documented; consider raw-key preservation only if a non-object model is ever added. |
| 2 | Low | Converters | YAML/JSON5/TOML libraries have their own numeric limits (YAML/JSON5 use doubles; smol-toml rejects huge integers with an error). | Documented; surface the converter error (already shown). |
| 3 | Low | Performance | Parsing/serializing a document near the 128 MB editing ceiling still takes seconds on the main thread when explicitly requested (Check/format/view switch). Typing is unaffected; the code editor is disabled above 32 M chars. Tree→code sync above 2M chars is sliced and locks the code pane until done. | Move the document model to a worker/database if editing beyond 128 MB is required. |
| 4 | Info | Limits | 512 MB files are validated/profiled in the analyzer (≈7 s, ~68 MB/s) but cannot be edited in-browser; editing ceiling 128 MB; share links ~4 MB; sessions 128 MB. | Use `src/lib/limits.ts` to tune the editing ceiling on stronger machines; true 512 MB editing needs a streaming indexed engine. |
| 5 | Low | Analyzer | Duplicate detection compares raw key bytes exactly (escaped equivalents may not merge), reports up to 8 path/key/offset samples, and caps tracking at 100,000 keys / 4 MB of key bytes per object (flagged). URL analysis needs CORS and fails after a 30 s stall; a steady slow stream can run long. | Acceptable trade-offs for flat memory. |
| 6 | Info | Table | Columns are inferred from the first 20,000 rows; older rows require the opt-in full scan (capped at 1,000,000 rows, time-sliced). Numeric column detection uses JSON-number syntax. | Fine for interactive use. |
| 7 | Low | Queries | JMESPath/JSONPath engines may not perform arithmetic on BigInt values (JSON output remains exact); raw decimals are approximated as doubles inside queries/schema validation/non-JSON exports, which needs a stack-safe clone of the document when raw decimals exist (now cached per revision and invalidated on edits). | Convert BigInts to numbers inside query evaluation if this becomes a use case. |
| 8 | Low | History | Unified undo is a single 300-step log per document. Snapshot persistence covers documents ≤ 512 KB (stored budgets 2M chars/doc, 8M total; memory mirror 8M chars; trimming drops the oldest undo depth). Larger documents keep session-scoped history, and pending unsaved tree-only edits (`treeDirty`) are only persisted after syncing to text. Typing bursts merge only while edits continue at the caret within 700 ms. Formatting unsaved tree edits, Format/Minify/Sort from code view, Repair and text tools are all recorded as labelled undoable steps. | Acceptable bounded persistence; raise limits in `src/lib/limits.ts` if needed. |
| 9 | Info | Parity | Compare now has structural JSON diff (moved-value matching by exact value; >24-leaf containers summarized; large arrays index-aligned); no schema-driven form generation yet. JSON Schema supports draft-07/2019-09/2020-12 (older drafts fall back/unsupported). JS queries need `unsafe-eval` under strict CSP. Touch was verified with Playwright device emulation (Pixel 7 Chromium, iPhone 13 WebKit, coarse pointer) rather than physical hardware. | Optional physical-device pass on real iOS/Android hardware. |

## Verification notes

- **150/150 unit tests pass** (10 files): tree-model audit, big integers, lossless decimals + clone branding + exact decimal comparison + RawNumber boundary/preview/cache, duplicate keys, reordering, stream scanner chunks/invalid inputs/raw-key duplicates/paths/key-byte cap, stream reader stall timeouts, structural diff, document history grouping/retention/pruning + persisted snapshot mirror, registry split sync + format style + labelled whole-text history + undoable unsaved-tree formatting, converters, queries, schema drafts, formatting.
- **28/28 Playwright E2E tests pass** against the production build (`npm run test:e2e`): desktop Chromium, Firefox and WebKit (8 tests each: views switching, unified tree→code undo, split-view sync + shared undo, labelled Minify undo/redo, lossless decimals/big integers, analyzer duplicate paths + report download, schema draft 2020-12, cross-reload undo/redo history), plus mobile touch tests on emulated Pixel 7 (Chromium) and iPhone 13 (WebKit) (coarse-pointer 44 px rows/large targets, long-press context menu, grip touch-drag reorder).
- **Lighthouse (production build, post-polish):** Accessibility 100, Best Practices 100, SEO 100 on Code, Tree and Table views, with no failing audits.
- **Live deployment:** Cloudflare Pages project `jsonstudio` at https://jsonstudio.pages.dev/ (GitHub-connected; automatic production deployments from `main`; `_headers` cache/security headers verified).
- End-to-end browser checks cover: big-integer and decimal round trips with duplicate keys, duplicate warnings, worker sample generation, regex timeout, parse-on-demand + Check, table sort/apply/key editing + **Scan all columns**, form key editing, structural compare dialog (including the moved-value case `⇄ $.extra.normal: moved from $.normal`), BigInt/raw-decimal stats/schema, mobile 380 px layout, **unified undo tree↔code with real keyboard events**, **split-view tree edit mirrored into CodeMirror immediately + undo from the code pane**, **labelled Format (Minify) undo/redo preserved as a style through tree edits**, **undoable Minify on unsaved tree edits**, **analyzer duplicate sample paths and Open-in-editor for analyzed URLs**, **background duplicate warnings on a 3.4 MB document**, **streaming worker validation with a 2020-12 schema**, **long-press context menu and touch drag reorder**, the 32 M-char code guard, the 1 GB import guard, URL analysis/duplicate report, and the streaming analyzer on 86 MB and 490 MB files.
- Accessibility audits were run on code, tree and table views after the audit fixes (100/100/100). Lighthouse was not re-run after Phase 2; the new controls carry ARIA labels (`Drag to move`, scan buttons/status text) and keyboard shortcuts were re-verified in the browser.
- Performance figures are from the local production/dev build on this machine; they will vary with hardware.
