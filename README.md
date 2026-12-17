# JSON Studio

A fast, beautiful, **100% client-side** JSON workspace – an alternative to jsoneditoronline.org that deploys for free on Cloudflare Pages (or any static host). No accounts, no uploads, no server: every document stays in your browser.

![views](https://img.shields.io/badge/views-code%20%C2%B7%20tree%20%C2%B7%20form%20%C2%B7%20table-818cf8) ![size](https://img.shields.io/badge/deploy-static%20%C2%B7%20free-4ade80)

**Live:** https://jsonstudio.pages.dev/

## Features

### Views
- **Code view** – CodeMirror 6 with JSON syntax highlighting, bracket matching, folding, search & replace, line numbers, wrapping for normal documents, precise inline error markers, and document-aware autocomplete (property names + sample values); deeply nested or very large documents switch to horizontal scrolling so indentation stays aligned.
- **Tree view** – virtualized, keyboard-driven hierarchical editor. Inline key/value editing, drag & drop, multi-select (Shift/Ctrl), duplicate, paste, move, sort, type conversion, copy JSONPath/JSON Pointer. On touch screens: 44 px rows, long-press context menu with Move up / Move down, and a grip handle for drag-and-drop reordering. Deep rows keep full indentation, widen the tree pane for horizontal scrolling, and auto-reveal focused rows horizontally.
- **Form view** – friendly structured inputs for every field, toggles for booleans, multi-line editors for long strings, inline adding/removing/reordering; deeply nested forms keep real indentation and scroll horizontally as deeper levels are expanded.
- **Table view** – spreadsheet-like grid for arrays of objects, sortable columns, drill-down into nested values with a horizontally scrollable breadcrumb trail, inline cell editing, and an optional **Scan all columns** pass for heterogeneous data whose fields appear after the first 20,000 rows.
- **Split view** – show two views of the same document side by side *only when you ask for it*.
- **Multiple document tabs** – open many documents at once, reorder by dragging, rename by double-clicking, close with middle click.

### Editing & tools
- Format / minify / sort keys (asc & desc, natural ordering) / escape & unescape Unicode
- **Lossless numbers** – integers beyond 2^53 keep their exact digits (BigInt), and decimals that cannot round-trip through a double (for example `19.999999999999999999` or `1e400`) keep their exact source lexeme through editing, formatting, exact sorting and export. Raw numbers carry a clone-safe brand so they stay numbers even after `structuredClone`/worker transfer, and `RawNumber.toJSON()` throws a clear error if one ever reaches a plain `JSON.stringify` call instead of the app serializer
- **Duplicate-key detection** with path warnings (JSON objects keep the last value)
- **Unified undo & redo** – one document-level operation log shared by Code, Tree, Form and Table: a tree edit can be undone from the code editor and a code edit can be undone from the tree, in true chronological order. Format / Minify / Sort keys / Repair / text tools are recorded as labelled, undoable steps, explicit formatting choices are preserved across later tree undo, formatting unsaved tree edits is itself an undoable step (text + style toggle), and in split view tree edits are mirrored into the code pane immediately
- **Repair JSON** – fixes comments, single quotes, trailing commas, unquoted keys, Python literals and more (jsonrepair)
- **Search & replace** – literal or regular expression (regex runs in a worker with a timeout), case sensitivity, keys/values scope, "filter" mode that narrows the tree to matches
- **Compare documents** – **structural JSON diff** (key order ignored, semantic number equality, values reported as added / removed / changed / moved) plus a classic line-by-line text diff, between tabs or pasted text. Open it from **File → Compare documents…** or the command palette (`Ctrl/⌘ K`)
- Text tools: escape/unescape JSON strings, Base64, URL encode/decode, stringify/parse
- Import: JSON, JSON5, YAML, TOML, XML, CSV, TSV, query strings (auto-converted to JSON)
- Export/convert to any of those formats
- Open from file, URL, clipboard, drag & drop, or built-in samples
- **Share links** – the compressed document is embedded in the URL hash (nothing uploaded)
- **JSON Schema validation** in a Web Worker with clickable error paths — draft-07, 2019-09 and 2020-12 are supported and picked from the schema's `$schema` (draft-07 by default)
- **Queries** – JSONPath, JMESPath or JavaScript, with JSONPath results revealing in the tree
- **Statistics** – node counts, depth, key counts, number ranges, longest string and more
- **Command palette** (`Ctrl/⌘ K`) with every action, global keyboard shortcuts, context menus
- Dark & light themes, code font size, indentation, page size, line wrap and more
- **Large-file analyzer** – local files (including those too large for the editor) and remote URLs are streamed through a worker at ~70 MB/s (validated: 490 MB / 45M nodes in ~7 s), reporting validity, node statistics and **duplicate keys** (with sample JSONPaths, decoded keys and byte offsets) without building objects; the result can be copied or downloaded as a JSON report. URL streams have a 30 s connect timeout and a 30 s inactivity (stall) timeout, and an analyzed URL that fits the editing limit can be opened in the editor from the analyzer dialog. Editor documents above 2 M characters get their duplicate-key warnings from a background worker after parsing
- Automatic session restore (IndexedDB) and share-link loading

### Built for large documents
- Lazy, **virtualized tree** – only the visible rows are rendered, only expanded branches are materialized
- **Paged loading** for huge arrays/objects ("Show more" / "Show all")
- **Sparse children** – a collapsed 1,000,000-item array costs one object
- Iterative (stack-safe) parsing, formatting, stats and search; time-sliced so the UI stays responsive
- **Parse on demand** for documents over 2 MB (no re-parse while typing) and **worker-based** sample generation and regex search
- Code-split converters, query engines and the schema validator keep the initial bundle small

## Tech stack

React 19 · TypeScript · Vite · Tailwind CSS v4 · Zustand · CodeMirror 6 · Radix UI · Sonner · lossless-json · jsdiff

## Getting started

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # static production build in dist/
npm run preview    # preview the production build
npm run test       # unit tests (vitest)
npm run test:e2e   # Playwright browser smoke tests against the production build
npm run typecheck  # TypeScript check
```

`npm run test:e2e` builds the app, serves it with `vite preview` and runs the **133-test** Playwright suite: 41 desktop tests on each of **Chromium, Firefox and WebKit** (all views, split-view resize, unified/cross-reload undo, lossless numbers, analyzer file/URL runs, draft 2020-12 schema, converters incl. XML attributes, query engines, search/replace, table/form/deep-nesting editing, deep horizontal scrolling in Code/Tree/Form/Table, compare options and automatic compare on open, keyboard shortcuts, command-palette focus trap, share links, close confirmations, session restore, keyboard tabs, responsive/320px dialogs) and 5 touch tests on emulated **Pixel 7 (Chromium)** and **iPhone 13 (WebKit)** (coarse-pointer rows and targets, long-press context menu, grip touch-drag, More tools touch formatting access, visible Form row actions, usable mobile tree search and phone dialog footers). Install browsers once with `npx playwright install chromium firefox webkit`.

GitHub Actions CI (`.github/workflows/ci.yml`) runs the typecheck, unit tests, production build and the full Playwright suite (all three engines) on every push and pull request.

## Deploy to Cloudflare Pages (free)

Option A – dashboard (recommended):

1. Push this repository to GitHub/GitLab.
2. Cloudflare dashboard → **Workers & Pages → Create → Pages → Connect to Git**.
3. Build command: `npm run build` · Output directory: `dist`.
4. Deploy. Every push to the main branch redeploys automatically.

Option B – CLI:

```bash
npm run build
npx wrangler pages deploy dist --project-name jsonstudio --branch main
```

The project is connected to **GitHub** (`buddhimaaushan/jsonstudio`) in Cloudflare Pages: every push to `main` builds and deploys automatically to https://jsonstudio.pages.dev/. The Cloudflare build settings are `npm run build` → `dist` with `NODE_VERSION=22`.

`wrangler.jsonc` and `public/_headers` are included: hashed assets get a one-year immutable cache and the app shell is always revalidated.

Because it is a pure static SPA with hash-based share links, no routing or server functions are required.

## Keyboard shortcuts

| Action | Shortcut |
| --- | --- |
| Command palette | `Ctrl/⌘ K` |
| Search in document | `Ctrl/⌘ F` |
| Format document | `Ctrl/⌘ Enter` |
| Minify | `Shift Alt M` |
| New / open / close document | `Alt N` · `Alt O` · `Alt W` |
| Download / save to disk | `Ctrl/⌘ S` · `Ctrl/⌘ Shift S` |
| Views: code / tree / form / table | `Ctrl Alt 1…4` |
| Toggle split view | `Ctrl \` |
| Next / previous tab | `Ctrl Shift ]` · `Ctrl Shift [` |
| Tree: navigate / expand / collapse | arrows, `Space`, `Home`/`End` |
| Tree: edit / insert / duplicate / delete | `Enter`, `Insert`, `Ctrl/⌘ D`, `Del` |
| Tree: move item up/down | `Alt ↑` / `Alt ↓` |
| Shortcuts help | `?` |

## Architecture notes

```
src/
  lib/json/      parsing (with precise error locations), lossless number handling
                 (BigInt + RawNumber), iterative formatting, stats, search,
                 structural diff, converters, queries, schema client, share links
  model/         TreeModel: lazy virtualized tree with in-place row splicing and
                 paged containers; docHistory: one undo log per document shared
                 by every view; registry: live models + tree/code history bridge
  store/         Zustand app + settings stores, IndexedDB session persistence
  components/    views (code/tree/form/table), layout chrome, dialogs, UI kit
  workers/       streaming JSON scanner, background duplicate-key scan, JSON Schema validation (Ajv draft-07/2019-09/2020-12) and regex search off the main thread
```

The tree model is the single source of truth for all visual views. The code view is a CodeMirror document that serializes to/from the tree when switching views (and on download). Undo/redo is a document-level log (`model/docHistory.ts`): CodeMirror's native history is replaced by this log, and tree operations record inverse closures into the same stack. Typing is merged only while the edit continues at the caret (insert / backspace / forward-delete) within 700 ms. Undoing a tree edit while the code editor is visible re-serializes the model into the editor; undoing a code edit while a visual view is visible patches the text and re-parses, so every view stays consistent. In split view, tree edits are mirrored into the mounted code pane right away (synchronously up to 2M characters, then via sliced async serialization with the editor briefly read-only). Tree history entries keep their model alive; detached models beyond a ~16M-character retention budget are pruned together with the dependent history prefix. Format choices are stored per document (`registry.setDocumentFormatStyle`) and reused whenever a model is serialized again. Code-only undo skips eager re-parsing (the debounced parser or view switch handles it). For documents up to 512 KB the log also maintains a bounded **text-snapshot mirror** (`states[]` + cursor + labels) that is saved in the IndexedDB session record; on reload the states are restored as snapshot entries that write stored text through the editor/text store (only when the current state matches the saved text).

## Known limitations

- **Editing ceiling:** interactive editing is supported up to **128 MB** (docs > 2 MB parse on demand; the CodeMirror code view is skipped above 32M characters, with a manual override — Tree/Form/Table remain available). Files from **128 MB to 1 GB** open in the streaming **large-file analyzer** (validated: 490 MB / 45M nodes in ~7 s at ~68 MB/s, low memory, UI responsive). A browser cannot instantaneously build a JS object graph of a 512 MB JSON file — that would require several GB of RAM — so files this large are analysis-only. Limits live in `src/lib/limits.ts`.
- The analyzer validates syntax, counts nodes and detects duplicate object keys by comparing the **raw key bytes exactly** (no hashing, so no false positives). Escaped equivalents such as `"a"` and `"\u0061"` are not merged. Up to 8 duplicate samples are reported with decoded JSONPath, key and byte offset; tracking is capped at 100,000 keys or 4 MB of key bytes per object to bound memory (a capped run is flagged in the report). URL analysis requires the server to allow cross-origin (CORS) requests, fails with a clear message if the response stalls for 30 seconds, and a *steady* slow download can take as long as it needs. An analyzed URL that fits the editing limit can be opened in the editor from the dialog.
- **Numbers are lossless for JSON**: large integers are BigInt, and decimals that cannot round-trip through a double are kept as a raw-number lexeme (`RawNumber`). Sorting (tree and table) compares decimals exactly at any precision. Query engines, JSON Schema validation and non-JSON exports (YAML/JSON5/TOML/XML) still approximate raw decimals as doubles because those libraries only understand native numbers; the stack-safe conversion result is cached per document revision (invalidated on every tree edit) and skipped entirely when no raw decimals are present. A RawNumber instance throws if passed directly to `JSON.stringify`; a structured-clone copy is handled by the app helpers, so always go through `stringifySync/stringifyAsync` or `toNativeNumbers()`. Duplicate object keys are detected and reported (synchronously up to 2 M characters, in a background worker above that), but JSON objects cannot represent them — the last value wins.
- YAML/JSON5/TOML converters use their own parsers, which may not preserve integers beyond 2^53 (smol-toml refuses them and reports an error).
- The local session persists documents up to **128 MB** (the UI warns above that); share links are practical up to ~4 MB (URL limits).
- Tables infer columns from the first 20,000 rows and show a **Scan all columns** button to scan the rest (time-sliced, up to 1,000,000 rows). Tree search caps at 20,000 matches, query results at 50,000 and compare at 8 MB per side / 30,000 diff rows / 20,000 structural rows (all indicated). JSON Schema validation supports **draft-07, 2019-09 and 2020-12** (picked from `$schema`; unknown `$schema` URIs fall back to draft-07, older drafts such as draft-04/06 are not supported).
- User regex searches run in a worker with a 10-second timeout, so a catastrophic expression can no longer freeze the app (it is stopped with a clear message).
- Undo is a single document-level log (up to 300 steps) shared by all views. **Undo/redo persists across reloads for documents up to 512 KB** (text-snapshot history stored with the session in IndexedDB; in-memory snapshots are capped at ~8M characters and stored history at 2M chars per document / 8M chars total, which trims the oldest undo depth on large histories). Larger documents keep a session-scoped history, and pending unsaved tree-only edits (`treeDirty`) are only persisted once synced to text. Typing bursts are merged only while consecutive single-character edits stay at the caret within 700 ms, so a pause splits a step but jumping elsewhere does not merge unrelated edits. Formatting, Repair and text tools are recorded as labelled undoable steps (including formatting on top of unsaved tree edits, which toggles text + format style while keeping the tree model's history). The oldest detached tree models are dropped once their retention budget (~16M source characters) is exceeded, which trims the oldest undo depth rather than keeping unbounded models in memory. Structural compare treats numbers semantically (`1` equals `1.0`) and matches moved values by exact value; added/removed containers larger than 24 leaves or deeper than 24 levels are summarized, so moves inside them are not matched; array alignment falls back to index comparison for very large arrays. Touch interactions are verified in Playwright with coarse-pointer emulation on Pixel 7 (Chromium) and iPhone 13 (WebKit) including long-press and touch-drag, but not on physical hardware. The JavaScript query engine uses `new Function`, so a host page CSP that forbids `unsafe-eval` disables only that engine. Engine limits: CodeMirror is skipped above 32 M characters, and documents near 128 MB parse/serialize on the main thread when explicitly requested.
- See [`AUDIT.md`](./AUDIT.md) for the engineering audit and fixed issues, and [`QA.md`](./QA.md) for the full QA plan, functional/UI/accessibility results and residual findings.

## License

MIT – free to use, modify and deploy.
