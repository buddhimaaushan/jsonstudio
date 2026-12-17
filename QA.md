# QA plan & audit report

**Product:** JSON Studio  
**Production URL:** https://jsonstudio.pages.dev/  
**Repository:** https://github.com/buddhimaaushan/jsonstudio  
**Build under test:** `main` with this QA cycle's fixes (production `vite build`)<br>
**QA cycles:** 2026-12-15 (initial full QA); 2026-12-16 cycle 2 (regression, responsive, touch and functionality audit); 2026-12-16 cycle 3 (deep-dive edge-case, large-document, conversion and keyboard audit); 2026-12-17 follow-up (deep-nesting horizontal scrolling across Code, Tree, Form and Table); 2026-12-17 follow-up (File menu naming and grouping); 2026-12-17 follow-up (Compare opens with automatic diff)<br>
**Verdict:** **Pass for production.** No open P0/P1/P2 defects. Residual P3 / informational items are listed in section 11.

---

## 1. Objectives & scope

Verify that JSON Studio is production-ready across:

1. Core document management and every editing view (Code, Tree, Form, Table, Split).
2. Formatting, repair, text tools, search/replace, compare, schema validation, queries, statistics, converters and sharing.
3. Large-document handling, streaming analyzer and documented limits.
4. Data correctness: big integers, high-precision decimals, `1e400`, duplicate keys.
5. Persistence, close confirmation and unified undo/redo across views and reloads.
6. UI consistency, responsive layout at phone/tablet/laptop/desktop widths, light/dark themes, touch behaviour.
7. Accessibility: automated Lighthouse/axe checks, keyboard navigation, focus visibility and accessible names.
8. Performance on realistic and large inputs.
9. Privacy/security of a fully client-side app.
10. Cross-browser compatibility (Chromium, Firefox, WebKit) and mobile/touch emulation.

Out of scope: cryptographic review, formal penetration testing, physical iOS/Android hardware, and a streaming editor above the documented 128 MB editing ceiling.

---

## 2. QA plan & approach

| Phase | Activity | Result |
| --- | --- | --- |
| 1. Static & dependencies | `npm run typecheck`, `npm run build`, `npm audit --omit=dev --audit-level=high` | Clean; 0 vulnerabilities |
| 2. Automated regression | Unit tests, E2E on Chromium/Firefox/WebKit desktop + Pixel 7 (Chromium) and iPhone 13 (WebKit) mobile/touch profiles | **150/150 unit**, **133/133 Playwright** |
| 3. Live & privacy | Live asset/version check, network request log, response headers, share-link hash handling, local storage review, script-injection strings | First-party only; safe |
| 4. Responsive visual audit | Geometry/overflow scan and screenshot review at 320×568, 360×740, 390×844, 640×800, 768×1024, 1024×768, 1280×800, 1440×900 (light/dark; every view, panels, dialogs, menus) | Layout defects found and fixed (QA-14–QA-19, QA-26–QA-30) |
| 5. Functional deep-dive | Scripted/exploratory flows for tabs, views, tools, search, queries, schema, compare, converters, open (file/URL/paste/samples), analyzer, share, clipboard, settings, close/reload | Pass |
| 6. Accessibility | Lighthouse on all views, panels and dialogs; keyboard traversal of Form/Table actions and document tabs; focus/opacity checks; touch target sizes | All audited surfaces 100 |
| 7. Performance | Cold load, generated ~6.9 MB document open/view switches, 100k-record sample, 20.2 MB analyzer run | Pass; see section 7 |
| 8. Cycle 3 deep-dive | Tree/Form/Table edge operations, multi-select/copy/paste/sort, deep nesting, XML/CSV/TOML/YAML/JSON5/TSV/query-string round-trips, huge (>32 MB) document fallback, background duplicate scan, drag/drop, share preview/raw links, all keyboard shortcuts, command-palette focus trap, 320px/landscape/mobile panels | 6 new defects fixed; all checks pass |
| 9. Deep-nesting UX follow-up (2026-12-17) | Horizontal scrolling with real indentation across Code, Tree, Form and Table; deep Code auto-unwraps, Tree focus auto-reveals rows horizontally, Table breadcrumb trail scrolls; geometry/screenshot checks across views | QA-39 fixed; deep regression tests added in all desktop engines |
| 10. File menu follow-up (2026-12-17) | Renamed the primary **Save** menu button to **File** (it holds download, save-to-disk, copy, share, convert and compare) and grouped its items under Save & export / Share & copy / Convert & compare; command-palette category renamed to File; checked at 320–1440px | QA-40 fixed; existing regression assertions extended, no change in test count |
| 11. Compare auto-run follow-up (2026-12-17) | Opening **File → Compare documents…** with two open documents now computes and shows the structural diff immediately from the active/other pair, with no need to click **JSON structure** or any other control; each open remounts clean state and the debounce applies only to live edits | QA-41 fixed; desktop regression test added (3 engines) |
| 12. Fix & regression | Every defect fixed, regression tests added, docs updated, CI + Cloudflare deployment verified | Complete |

### Test environments

- **Desktop:** Chromium, Firefox and WebKit at 1280×800 (Playwright), plus exploratory Chromium viewports above.
- **Mobile/touch emulation:** Pixel 7 (Chromium) and iPhone 13 (WebKit) with `hasTouch`/`isMobile`; coarse-pointer media queries, `tap()`, touch pointer events.
- **Production build:** `vite build` served by `vite preview` for E2E; deployed at https://jsonstudio.pages.dev/ for live checks.

---

## 3. Automated regression results

| Suite | Result |
| --- | --- |
| TypeScript | Clean (`tsc --noEmit`) |
| Unit tests | **150/150 passing** (10 files) |
| Playwright desktop | **41 tests × 3 engines = 123/123**: app 8 + QA 33 per engine |
| Playwright mobile/touch | **5 tests × 2 profiles = 10/10** (Pixel 7 / iPhone 13) |
| **Total Playwright** | **133/133 passing** |
| Production build | Pass |
| Dependency audit | `npm audit --omit=dev`: 0 vulnerabilities |
| GitHub Actions CI | Green on `main` after each push (typecheck, unit, build, all 5 Playwright projects) |
| Cloudflare Pages | Git-connected project `jsonstudio`, auto-deploy from `main`, live at `jsonstudio.pages.dev` |

E2E coverage includes: welcome views and split view, unified undo across views, persisted undo after reload, labelled Minify undo, lossless numbers, analyzer duplicates/report/open-in-editor/URL analysis, schema draft-2020-12, full converters including XML attribute round-trips, paste/file/URL/YAML-URL open, share links, downloads, invalid/empty docs, query engines, tree search/filter/replace, table edit/sort/apply/undo/scan-all, form editing/array/deep-nesting operations, deep horizontal scrolling in Code/Tree/Form and Table breadcrumbs, automatic compare results on open and reopen, close confirmation/close all, session persistence, keyboard tabs, command-palette focus trap, global format/minify/search shortcuts, 320px dialogs, and the regression tests listed in section 10.

---

## 4. Functional verification matrix

| Area | Checks performed | Result |
| --- | --- | --- |
| Documents & tabs | Welcome, open sample/second document, new empty document, duplicate, rename (double-click/F2), close/middle-click/context, close others/all, close confirmation, disable confirmation, session restore with multiple docs/rename/active tab | Pass |
| Document tabs keyboard | Roving tabindex, ArrowLeft/ArrowRight switch and focus, F2 rename, focus-visible close button, coarse-pointer close visibility | Pass (QA-30) |
| Code view | Load/edit, syntax errors, format/minify/sort/escape/unescape, search panel replace-all + undo, repair, line wrap/numbers, font size, share-link/content restore; normal docs wrap, deeply nested (≥24 leading whitespace) and >2M documents auto-switch to horizontal scrolling so indentation stays aligned | Pass (QA-39) |
| Tree view | Browse, expand/collapse, inline key/value edit, Insert, type conversion, multi-select Shift+Arrow + delete/undo, Alt+Arrow reorder, context Sort by key/value, copy/paste with unique key, drag reorder, touch long-press and grip drag, copy JSONPath/JSON Pointer, mobile toolbar/search; deep rows widen with real indentation, pane scrolls horizontally, and keyboard/reveal focus auto-scrolls the target row into view with readable value and actions | Pass (QA-15, QA-28, QA-29, QA-39) |
| Form view | Field labels, string/number/boolean/null conversion, add property, duplicate/remove, array reorder/remove, touch-visible actions, 320–390 layout, F2 rename; deep nesting auto-opens about 6 JSON levels, keeps real indentation at every depth, wraps actions and widens the card; deeper expansion scrolls horizontally | Pass (QA-14, QA-16, QA-33, QA-39) |
| Table view | Virtualization, column inference, scan-all 20,005 rows, view sort + Apply order + undo, exact numeric sort, primitive/mixed arrays, boolean toggle edit, missing nested-column add, cell edit, add property/item, delete/undo, nested drill-down, accessible names; breadcrumb trail scrolls horizontally, auto-reveals the newest crumb, and root remains reachable at narrow widths | Pass (QA-26, QA-27, QA-39) |
| Deep-nesting horizontal scrolling (all views) | Deep indentation preserved instead of squeezed/truncated: Code auto-unwrap + horizontal scroller; Tree row min-width + horizontal auto-reveal; Form card grows + pane scroll; Table scrollable breadcrumb trail; shallow/mobile layouts keep normal widths and wrapping for normal JSON | Pass (QA-39) |
| Split view | Toggle, code + tree, secondary mode switch (Form), resize separator, shared undo/sync, close split | Pass |
| Formatting & tools | Format, Minify, sort A→Z/Z→A, Escape/Unescape Unicode, escape/unescape JSON string, Base64, URL encode/decode, Stringify/Parse; undo steps; lossless numbers preserved | Pass |
| Format on unsaved tree edits | Tree edit → Minify/Format label and undo restores pre-format edit, second undo restores model edit | Pass (verified in exploratory script) |
| Duplicate documents | Unsaved Tree edit copied via serialization before duplication | Pass (QA-20) |
| Search / filter | Tree search/replace-all + undo, regex error display, filter read-only, clearing filter, CodeMirror search/replace, mobile tree search responsive | Pass (QA-15, QA-29) |
| Query panel | JSONPath default/explicit + path reveal in Tree, special keys (`a.b`, `x y`, quotes), JMESPath, JavaScript, invalid query error, open result as document, copy result | Pass |
| Schema validation | Valid, issues, draft-2020-12, invalid schema JSON error, issue click reveals/selects row in Tree, Clear and panel close remove markers, markers/tab ownership cleanup, schema edit clears markers | Pass (QA-23) |
| Statistics | Nodes, objects, arrays, keys, unique keys, max depth, strings/numbers/bools/nulls, refresh | Pass |
| Compare | Structural added/removed/changed/moved, identical ignoring key order/number format, pasted target, no-target guidance, pasted invalid JSON error + “compare as text lines” fallback, swap sides, line mode ignore whitespace (all internal spacing) and ignore case | Pass (QA-24) |
| Converters | Export JSON/JSON5/YAML/TOML/XML/CSV/TSV/Query string; YAML download; imports YAML/XML/TSV/Query string/CSV; invalid doc alert + disabled Copy/Download; switch to Import remains usable | Pass (QA-21) |
| Open from file | CSV/YAML auto-converted to JSON tab (`people.csv` → `people.json`, `settings.yaml` → `settings.json`), multi-file input opens all, drag/drop zone opens all dropped files, analyzer handoff for oversized files fixed | Pass (QA-22, QA-38) |
| Open from URL / paste | URL JSON/YAML fetch → new tab with clean `.json` name (no `.yaml.json`), error toast/dialog remains, URL analyzer + open-in-editor, paste YAML as new document, header clipboard paste, URL tab shortcut from empty workspace | Pass (QA-25, QA-35) |
| XML attributes | Import `<root id="7">…` → `@_id`, export back as `<root id="7">`; repeated elements become arrays; no invalid `<@_id>` tags | Pass (QA-34) |
| Keyboard shortcuts | Format (`Mod+Enter`) in Code/Tree, Minify (`Shift+Alt+M`) in Code/Tree/Form, Ctrl+F from Form/Table switches to Tree search; new/open/close/tab navigation/split/go-to/search all verified | Pass (QA-37) |
| Command palette | Focus trap (Shift+Tab from input wraps to last result, Tab from last wraps to input), Escape closes from result buttons, restores focus to trigger, no-match/run commands | Pass (QA-36) |
| Large-document limit path | 38 MB / 1.5M-item file skips CodeMirror with fallback message; Tree opens in ~0.78 s; Table opens in ~1.6 s; 2.1 MB duplicate-key warning arrives via background worker | Pass |
| Empty workspace | Close all → Open URL button opens URL tab, New/Open/sample cards | Pass (QA-25) |
| Share links | Copy link from menu/dialog, Preview popup, raw base64 fallback link, clean page load, hash removed, `shared.json` active, unicode + exact big integer/raw decimal round-trip, invalid hash fallback error, oversized link disabled controls | Pass (QA-31) |
| Clipboard | Copy document, tree Copy JSONPath (`$.welcome`) and JSON Pointer (`/welcome`), header Paste from clipboard, Share dialog Copy link, drag/drop file onto workspace | Pass |
| Settings | Theme light/dark/system, font size applies to editor and line numbers scale, line numbers toggle, indent, line wrap, reset defaults, persistence across reload, confirm-close toggle | Pass (QA-17) |
| Command palette | Open, no-match state, run Minify, Escape close, shortcuts `?` | Pass |
| String editor | Opens for long/multiline values, saves to model + code, undo restores | Pass |
| Invalid JSON | Stays in code view, error status click focuses editor, Tree switch refused, Format refused with toast, Repair path | Pass |
| Local analyzer | Valid file open-in-editor, invalid file message, duplicate paths/offsets + report download, 20.2 MB file valid stats, URL analyze + open-in-editor | Pass |
| Large sample | Built-in 100k-record sample generated and parsed to Valid JSON | Pass |
| Persistence | IndexedDB session restore (multiple tabs, rename, content, active doc), undo/redo history after reload, large-file delay documented | Pass |
| Privacy | No analytics/third-party requests; everything local; share data only in URL hash | Pass |
| XSS/safety | HTML/script-looking JSON string values never injected (`img`/`script` counts 0) | Pass |

---

## 5. UI / UX & responsive audit

Reviewed at 320×568, 360×740, 390×844, 640×800, 768×1024, 1024×768, 1280×800 and 1440×900 in light/dark; checked every view, headers, tab strip, status bar, side panels and all dialogs/menus.

**Passed**
- No page-level horizontal overflow at any tested viewport; compact header fits 320–1024 without clipping; desktop toolbar switches to a shorter icon layout below `lg`.
- Light and dark themes both legible; consistent borders, surfaces, focus rings, toasts, menus and skeletons.
- CodeMirror search panel remains below modal layers; CodeMirror floating layers are capped (z-index 20/30).
- Dialog headers/bodies scroll safely; modal height respects `100vh-4rem`.
- Three supporting views (Tree/Form/Table) preserve the editor pane width after `min-w-0` fixes.
- Bottom table helper text truncates cleanly at 320 instead of clipping.

**UX and responsive fixes made during the QA cycles**
- **Phone/tablet tool access (QA-19):** below `lg`, Format, Repair, Text tools and Command palette are now in a scrollable **More tools** menu; Query/Schema/Statistics moved into it for narrow layouts so the header fits at 320–1023px. Submenus work with touch taps.
- **Mobile Form actions (QA-16):** row actions (Duplicate/Remove, Move up/down) are visible on coarse pointers with ≥28px targets and never rely on hover.
- **Keyboard reveal (QA-16, QA-30):** Form/Table row actions reveal on `group-focus-within`; inactive document tab close buttons become visible on keyboard focus and on coarse pointers.
- **Touch close affordance (QA-30):** dirty active document tabs show the close X (not only an unsaved dot) on touch screens.
- **Tree toolbar (QA-28):** on small screens the Expand/Collapse/Add/Search toolbar sits above the tree in normal flow instead of covering the root row.
- **Tree search on phones (QA-15):** search input expands to the full bar; action buttons wrap instead of shrinking the input to 0px or clipping Close search off-screen.
- **Modal footer wrapping (QA-18):** Analyze/Share/Open/String-editor-style footers wrap at narrow widths; Analyze's limit caption appears only at `lg+`; all footer buttons remain on-screen at 320px.
- **Mobile dialogs (QA-18):** Open dialog tabs wrap at 320px; Share buttons wrap with Preview aligned right; modal body/header padding tightens on small screens.
- **Compare text options (QA-24):** Ignore whitespace now ignores internal spacing in a line, not just leading/trailing edge whitespace.
- **Settings copy (QA-17):** font-size hint now accurately says Code editor font size.
- **Deep nesting in Form (QA-33):** Form auto-opens about six JSON levels, keeps full indentation at every depth, wraps action clusters and enforces a readable minimum field width. Deeper containers open one level at a time; the card widens and the Form pane scrolls horizontally once expanded content exceeds the viewport. The built-in 500-level sample and deep regression documents render and expand cleanly without crashing.
- **Command palette (QA-36):** keyboard focus is trapped inside the palette, Escape works from result buttons as well as the input, and focus returns to the trigger on close.
- **Deep-nesting horizontal scrolling in every view (QA-39):** Code view auto-disables wrapping for deeply nested (or huge) documents so lines scroll horizontally with indentation intact; Tree rows widen at depth so key/value/actions stay readable and horizontal scroll automatically follows keyboard/reveal focus; Form keeps true indentation with a widening card and horizontal pane scroll; Table drill-down breadcrumbs scroll horizontally and keep the newest segment visible. Normal documents keep their existing wrap/width behaviour.
- **File menu naming and grouping (QA-40):** the primary dropdown in the header was labelled **Save** even though it also holds copy, share, convert and compare. It is now labelled **File** with a `FileJson` icon and chevron (visible name at ≥768px, icon-only on phones with accessible name “File menu”) and its items are grouped as **Save & export** (Download, Save to disk…), **Share & copy** (Copy to clipboard, Copy share link, Share link…) and **Convert & compare** (Convert / import…, Compare documents…). The command palette groups these commands under **File** too.
- **Compare auto-run on open (QA-41):** opening **File → Compare documents…** with two open documents now shows the structural diff immediately for the active document and the first other open document; no click on the **JSON structure / Text lines** selector (or any other control) is required. The dialog body is freshly mounted on each open, the first diff runs without the 220 ms paste debounce, and a spinner is shown while it resolves, so previous-session state can never leave the result area blank. Text mode and live paste edits still debounce to avoid recomputing on every keystroke.

---

## 6. Accessibility audit

Lighthouse Accessibility / Best Practices / SEO scores on the deployed build after fixes:

| Surface | Accessibility | Notes |
| --- | --- | --- |
| Code view | 100 | — |
| Tree view | 100 | — |
| Form view | 100 | Was 0.90 in the first QA cycle; labels and ≥24px targets fixed |
| Table view | 100 | Keyboard cell editing, names include visible text, row actions revealed on focus; lossless number names fixed |
| Query / Schema / Stats panels | 100 | — |
| Settings dialog | 100 | — |
| Keyboard shortcuts dialog | 100 | — |
| About dialog | 100 | — |
| Go-to dialog | 100 | — |
| Open dialog (File / URL / Paste / Samples) | 100 | — |
| Convert dialog (Export / Import) | 100 | — |
| Compare dialog | 100 | — |
| Share dialog | 100 | — |
| String editor dialog | 100 | — |
| Analyze dialog | 100 | Valid/invalid states audited |
| Command palette | 100 | — |
| Open dropdown / context menus | 100 | Non-modal menus; max-height scroll safety |
| Empty workspace / empty document / invalid document | 100 | — |

**Accessibility improvements in QA cycle 2**
- Tree search button now includes screen-reader-only text “Search in document” so the icon-only phone button has a name while desktop keeps its visible text in the accessible name.
- Row action buttons in Form/Table now have focus rings and reveal on keyboard focus within the row; focus is not lost behind `opacity:0`.
- Document tabs use roving `tabIndex`, ArrowLeft/ArrowRight switching/focus, F2 rename, and focus-visible close controls.
- Table nested-value drill buttons now have contextual names (`Open skills`, `Open 0.tags`, etc.) and 24px minimum height; empty-cell add buttons are 24px and focus-visible.
- Coarse-pointer rule makes `.form-row-actions` visible and sizes Form/Table row actions to 28px; tab close buttons are 24px; CM search buttons/labels are ≥32px on touch.
- Dialog footers wrap rather than overflowing; disabled Copy/Download in Convert error state prevents misleading actions.
- Schema errors are cleared/owned per document model and do not leak stale markers across tabs.
- Command palette declares `aria-modal="true"`, traps Tab/Shift+Tab inside the palette (including result buttons) and restores focus to the trigger on Escape; Lighthouse remains 100 on the palette and all audited surfaces.

**Residual accessibility limitation**
- The table is a virtualized grid of `div`s; editable cells are focusable buttons with descriptive names, but it does not expose full `table/grid/row/columnheader` roles. Tracked as P3/documentation.

---

## 7. Performance

Measurements on the final production build, local headless Chromium (will vary by hardware/network):

| Measurement | Result |
| --- | --- |
| Cold page load (load event) | ~317 ms (FCP ~184 ms, DCL ~124 ms) |
| Open generated **6.87 MB** JSON → Valid JSON | **~1.30 s** |
| Switch that document to Tree view | **~451 ms** |
| Switch that document to Table view | **~330 ms** |
| Built-in **17 MB / 100,000-record** sample generate → Valid JSON | **~0.80 s** |
| Streaming analyzer, **20.16 MB / 2.24M nodes** file | Valid; **~4.1 s** end-to-end including Playwright file handoff |
| Table scan-all, 20,005 rows | Completes inside E2E budget |
| **38 MB / 1.5M-item** file open → CodeMirror fallback message | ~9.2 s including parse/handshake; no CodeMirror DOM |
| Switch the 38 MB doc to Tree / Table | ~0.78 s / ~1.6 s |
| Capture duplicate warning for a 2.1 MB document (background worker) | ~0.72 s |
| Prior large-file worker benchmark (reference, unchanged in this cycle) | 490 MB / 45M nodes in ~7.2 s (~68 MB/s), flat memory |

No performance regressions or console errors were observed during these runs.

---

## 8. Security & privacy review

- **Network:** deployed app load makes only first-party requests (document, hashed JS/CSS, lazy CodeMirror chunk); no analytics, fonts, telemetry or third-party calls.
- **Storage:** documents/undo history live in IndexedDB; settings in `localStorage`; nothing is uploaded.
- **Share links:** gzip + base64url payload is embedded in the URL hash; successful load removes the hash; oversized links disable copy/share/preview; invalid hashes show an error and fall back to the welcome document. No server copy exists.
- **Privacy headers:** production `_headers` verified live — immutable hashed assets, revalidated shell, `X-Content-Type-Options: nosniff`, referrer policy.
- **Content safety:** JSON string values containing `<img onerror>`/`<script>` are rendered as text in Code/Tree/Form/Table; no injected elements or script execution; React escaping and CodeMirror rendering hold.
- **Dependencies:** `npm audit --omit=dev`: 0 vulnerabilities.
- **CSP:** no strict CSP is set; the optional JavaScript query engine uses `new Function`, so a future strict CSP must allow `unsafe-eval` for that engine. Documented trade-off.
- No secrets, tokens or credentials are committed.

---

## 9. Compatibility & responsive matrix

| Environment | Result |
| --- | --- |
| Chromium desktop 1280×800 | Pass |
| Firefox desktop 1280×800 | Pass |
| WebKit desktop 1280×800 | Pass |
| Pixel 7 (Chromium mobile/touch) | Pass |
| iPhone 13 (WebKit mobile/touch) | Pass |
| 320×568 narrow viewport | Pass after footer/tab wrap fixes (QA-18) |
| 360×740, 390×844 phones | Pass |
| 640×800, 768×1024 tablets | Pass with More tools menu (QA-19) |
| 1024×768, 1280×800, 1440×900 laptops/desktops | Pass |
| Light / dark / system themes | Pass |

Physical iOS/Android hardware was not available. Mobile coverage uses Playwright device emulation for touch/coarse-pointer behaviour, long-press, tap interactions and responsive viewports.

---

## 10. Findings & fixes

### Previous QA cycle (2026-12-15) — resolved

| ID | Severity | Finding | Resolution |
| --- | --- | --- | --- |
| QA-1 | High | Form inputs unlabelled; sub-24px controls (Form Lighthouse 0.90) | Explicit accessible names, ≥24px targets; Form 100 |
| QA-2 | Medium | Table cells mouse-only with no accessible names | Keyboard-focusable cells, Enter/Space edit, descriptive names |
| QA-3 | Medium | Convert/Share inputs unlabelled (0.94); string-editor/goto inputs | Labels added; all audited dialogs 100 |
| QA-4 | Low | Compare showed “No differences” with no second document | Guided empty state |
| QA-5 | Low | Form key rename mouse-only | F2 support + `aria-keyshortcuts` |
| QA-6 | Low | Open menu `aria-hidden` focusable descendants | Non-modal menus; menu-open Lighthouse 100 |
| QA-7 | Low | No reduced-motion handling | `prefers-reduced-motion` styles |
| QA-8 | Info | Table lacks full grid/row/columnheader semantics | Accepted residual |
| QA-9 | Info | Physical devices unavailable | Mobile/touch emulation used |
| QA-10 | Info | No CSP; JS query engine needs `unsafe-eval` | Documented |
| QA-11 | Info | Lighthouse tooling here lacks Performance score | Manual timing benchmarks recorded |
| QA-12 | Info | Undo snapshots persisted only ≤512 KB; tree-only pending edits need sync | Documented |
| QA-13 | Low | CodeMirror search panel (vendor z-index 300/500) painted above modals | `.cm-panels` z 20, `.cm-tooltip` z 30; regression test |

### QA cycle 2 (2026-12-16) — all fixed

| ID | Severity | Area | Finding | Resolution |
| --- | --- | --- | --- | --- |
| QA-14 | High | UI / Form mobile | Form card/workspace min-content expanded to 450px at a 390px viewport; input/action rows clipped off-screen | `min-w-0` on Workspace root, Form root and scroller; full-width card restored |
| QA-15 | High | UI / Tree search mobile | Search input collapsed to 0px; controls overflowed, Close search clipped off-screen on phones | Wrapping search row, full-basis input below `sm`, replace-row padding/min-width fixes |
| QA-16 | High | Touch / Form | Duplicate/Remove/Move row actions stayed `opacity:0` without hover and were unusable on touch; keyboard focus also stayed invisible (Form & Table) | Coarse-pointer actions visible + 28px targets; `group-focus-within` reveal; focus rings; 24–28px action buttons |
| QA-17 | High | Settings | Font size setting did not affect the editor (external `.cm-editor { font-size: inherit }` overrode CodeMirror theme); hint also claimed tree support that did not exist | Removed override; em-scaled line numbers; hint now Code editor font size; regression test |
| QA-18 | High | Dialogs mobile | Analyze footer actions rendered at negative x (off-screen) at 390/320px; Share buttons overflowed at 320px; Open dialog tabs overflowed at 320px | Wrapping modal footers/shared rows; Analyze caption `lg+` only; wrapping Open tabs; 320px + mobile E2E tests |
| QA-19 | High | Mobile/tablet tool access | Below `lg` (1024px) Format/Repair/Tools/Command palette were inaccessible; 640–1023px had neither desktop toolbar nor More tools | Compact **More tools** menu for all `<lg`: Undo/Redo, Format submenu, Repair JSON, Text tools submenu, Query/Schema/Statistics, Split, Command palette, Keyboard shortcuts; panels folded into it; max-height scrollable menus |
| QA-20 | Medium | Documents | Duplicating a tab while Tree edits were unsaved (`treeDirty`) or code typing pending copied stale text | `duplicateDocument` awaits `outputText` (flush + serialize) before copying; regression test |
| QA-21 | Medium | Convert dialog | Invalid doc export displayed an error string in the output box while Copy/Download stayed enabled; switching to Import during an in-flight export could leave `busy` stuck | Explicit error state/alert, actions disabled on error, busy reset on direction switch; regression test |
| QA-22 | Medium | Open dialog | Choosing a >128 MB file via Open → File opened the analyzer dialog and `handleFile` immediately closed it | Removed clobbering `close()`; analyzer dialog stays open |
| QA-23 | Medium | Schema/Query state | Schema error markers persisted after switching documents/editing schema, and in-flight query/schema requests could apply to another document | Marker ownership refs + cleanup; request tokens guard async results; regression test |
| QA-24 | Medium | Compare | Text-mode “Ignore whitespace” only trimmed line edges (jsdiff line option), so `{ "a" : 1 }` still differed from `{"a":1}` | Comparator strips all intra-line whitespace (and lowercases when Ignore case); regression test |
| QA-25 | Medium | Empty workspace | “Open URL” button (and `doc.url` command definition) opened the dialog on the File tab | Sets `openDialogTab('url')` before opening; regression test |
| QA-26 | Low | Table accessibility | RawNumber/raw-decimal cells exposed an empty accessible label (`typeof object` branch); nested drill buttons had only `[ n ]` names | `isRawNumber` handled first in label builder; contextual `Open …` drill labels; `min-h-6` |
| QA-27 | Low | Table mobile | Footer helper text clipped hard at 320px | Truncating flex item with ellipsis |
| QA-28 | Low | Tree mobile | Expand/Collapse/Add/Search toolbar overlapped the root row on phones | Toolbar/search bar become static flow children below `sm`, in a dedicated row above the tree; geometry regression |
| QA-29 | Low | Tree accessibility | Search button had no accessible name below `md` (text hidden, icon only) | Added screen-reader-only “Search in document” text inside the button (keeps visible text matching accessible name on desktop) |
| QA-30 | Low | Tabs | Document tabs were not keyboard-focusable/navigable; inactive close button hidden on coarse pointers; tab close target was 20px | Roving tab index, ArrowLeft/Right, F2 rename, focus-visible close, 24px target, coarse-pointer X for dirty active tab; keyboard + touch E2E |
| QA-31 | Low | Share dialog | “Share…” remained enabled for links over the 4 MB soft limit (Copy/Preview disabled) | Disabled when `tooLong` or no link |
| QA-32 | Low | Touch targets | CodeMirror search buttons (~20–28px) and labels were below comfortable touch size; share row/buttons needed wrap | Coarse-pointer min-height 32px for CM search controls; wrapping share actions; 320px E2E check |

### QA cycle 3 (2026-12-16) — deep-dive edge audit, all fixed

| ID | Severity | Area | Finding | Resolution |
| --- | --- | --- | --- | --- |
| QA-33 | High | Form / deep nesting | Form auto-expanded every small container recursively. A depth-12 document already scrolled horizontally; at depth ~18 the Chromium renderer crashed. The built-in `deep-nesting.json` sample (500 levels) made switching to Form hang/crash. | Auto-open containers through Form depth 12 (~6 JSON levels); deeper containers expand manually one level at a time. Headers wrap/truncate, action clusters wrap (`flex-wrap`, readable minimum field width) and ignore pointer events while hidden; indentation stays true at every depth. The card widens once expanded depth exceeds 8 and the Form pane scrolls horizontally when content exceeds the viewport. Deep sample and a 44-level regression test render/expand without overflow or crash; regression clicks the accessible Expand chevron and verifies horizontal scrolling works. |
| QA-34 | Medium | Converter / XML | XML export passed `ignoreAttributes: true`, emitting invalid `<@_id>7</@_id>` elements instead of attributes and breaking import → export round-trips. | Use `ignoreAttributes: false` with `attributeNamePrefix: '@_'`; import/export round-trip test verifies `<root id="7">` and repeated elements. |
| QA-35 | Medium | Open URL / naming | Convertible URL files got a doubled extension: `qa-feed.yaml` loaded as `qa-feed.yaml.json` because the URL path appended `.json` before `jsonName()`. | Run `jsonName()` on the decoded base name and only add `.json` when there is no extension; YAML URL regression test. |
| QA-36 | Medium | Accessibility / Command palette | Custom palette had no focus trap (`Shift+Tab` from input escaped to the page behind), Escape did nothing when focus was on a result button, and closing did not restore focus. | Tab/Shift+Tab cycling across input and result buttons, Escape handled at palette root, `aria-modal="true"`, trigger focus captured before focusing input and restored on Escape. Regression test. |
| QA-37 | Medium | Keyboard shortcuts | Documented Minify shortcut `Shift+Alt+M` was never bound; Format `Mod+Enter` worked only in Code view; Ctrl+F in Form/Table was swallowed with no search UI. | Global handlers for `Mod+Enter` and `Shift+Alt+M` (respecting text inputs outside CodeMirror); Ctrl+F from Form/Table switches to Tree and opens document search. Verified in all engines. |
| QA-38 | Low | Open dialog / drop | The dialog drop zone opened only the first of multiple dropped files, while the file input supports multiple. | Drop handler now iterates all dropped files like the input handler. |

### QA follow-up (2026-12-17) — deep-nesting UX across all views, fixed

| ID | Severity | Area | Finding | Resolution |
| --- | --- | --- | --- | --- |
| QA-39 | Medium | Deep nesting / all views | Horizontal scrolling for deep nesting existed only in Form. Code view wrapped deeply indented lines into unreadable continuations; Tree rows kept viewport width, squeezing deep values to zero width and losing focus horizontally when navigating by keyboard; Table breadcrumbs used `overflow-hidden`, clipping deep drill paths at narrow widths. | Code auto-disables line wrap when leading indentation ≥24 whitespace chars (or document >2M chars) and scrolls horizontally; Tree rows get a depth-based minimum width (`depth > 6`) and keyboard/reveal focus auto-scrolls the pane horizontally to show value + actions; Form keeps horizontal scroll with true indentation (QA-33); Table breadcrumb trail is a horizontally scrollable `<nav aria-label="Table path">` that auto-reveals the newest crumb. Regression tests cover Code, Tree and Table in all three desktop engines; normal docs retain wrapping/widths. |

### File menu follow-up (2026-12-17) — fixed

| ID | Severity | Area | Finding | Resolution |
| --- | --- | --- | --- | --- |
| QA-40 | Low | Header / naming | The primary header dropdown was labelled **Save**, but it contains Download, Save to disk, Copy, Share link, Convert/import and Compare documents. Users looking for Compare could not find it, and the label did not describe the menu's scope. | Renamed to **File** with a file icon and chevron on desktop (icon-only on phones with `aria-label="File menu"`); grouped items under **Save & export**, **Share & copy** and **Convert & compare**; command palette category renamed to **File**. Regression assertions check the trigger name and section labels in the download test and use the new name across desktop/mobile tests. |

### Compare auto-run follow-up (2026-12-17) — fixed

| ID | Severity | Area | Finding | Resolution |
| --- | --- | --- | --- | --- |
| QA-41 | Medium | Compare dialog / UX | Clicking **Compare documents…** could open the dialog with the result area empty until the user clicked the **JSON structure** mode button (state persisted from the previous open and the initial diff ran through a state-sync + 220 ms debounce path). | Compare now mounts a fresh body on every open initialized from the active document and the first other open document, runs the first structural diff immediately (no debounce; spinner shown while resolving) and keeps the debounce only for live edits (typing pasted JSON, toggles). Mode resets to **JSON structure** on every open. Regression test opens Compare with two tabs and asserts the diff/badges appear without clicking any mode button, then switches to Text lines, reopens and checks fresh automatic results in Chromium, Firefox and WebKit. |

No open P0, P1 or P2 defects.

---

## 11. Residual issues & limitations

| Ref | Severity | Item | Status / mitigation |
| --- | --- | --- | --- |
| R-1 | Info | Physical iOS/Android hardware testing unavailable | Covered by Pixel 7 / iPhone 13 emulation, touch/coarse-pointer tests and 320–1440px geometry audits; recommend a physical smoke pass before large mobile launch |
| R-2 | Info | Table is a virtualized `div` grid; editable cells are buttons, not full ARIA grid/row/columnheader roles | Keyboard editing and descriptive names available; full grid semantics is a future enhancement |
| R-3 | Info | No strict CSP; optional JavaScript query engine needs `unsafe-eval` | Documented trade-off; other engines work without it |
| R-4 | Info | Undo snapshot history persisted across reloads only for docs ≤512 KB; pending tree-only edits require sync | Documented limits (`src/lib/limits.ts`, README) |
| R-5 | Info | Raw decimals are approximated as doubles inside third-party query engines/schema/non-JSON exports and third-party import formats have numeric limits | Documented; app format/serialize path is lossless |
| R-6 | Info | Font size setting applies to the code editor; tree/form/table keep fixed touch-friendly density | Settings hint corrected to match; documented |
| R-7 | Info | Open dialog conversion silently falls back to raw text when a non-JSON extension fails conversion | Rare malformed-file case; invalid JSON is reported in the editor and Repair remains available |
| R-8 | Info | Persistence >128 MB / history trimming and huge-document analyzer limits are bounded by design | Documented; session warning for >128 MB |
| R-9 | Info | TOML has no null value (null keys are omitted on export); XML has no null and round-trips it as an empty element; third-party formats may approximate raw decimals | Converter notes shown in UI; JSON path is lossless |
| R-10 | Info | Form/Table intentionally show a limited number of levels/rows initially; deeply nested containers are manually expandable and all views switch to horizontal scrolling as depth grows | Code auto-unwraps deep/huge docs, Tree rows widen and auto-reveal focus horizontally, Form widens and scrolls, Table breadcrumbs scroll; keeps deeply nested documents responsive and readable |

---

## 12. Exit criteria & verdict

- [x] Typecheck clean and production build succeeds.
- [x] **150/150 unit tests** pass.
- [x] **133/133 Playwright tests** pass across Chromium, Firefox, WebKit and two mobile/touch device profiles (desktop 41 × 3 = 123; mobile 5 × 2 = 10).
- [x] All audited surfaces score 100 for Lighthouse Accessibility, Best Practices and SEO; keyboard/touch checks pass.
- [x] No open P0/P1/P2 defects; all QA cycle 2 findings fixed with regression coverage where practical.
- [x] Responsive audit passes at 320–1440px; dialog actions/tabs stay on-screen at 320px; header exposes tools at all widths via toolbar or More tools.
- [x] Deeply nested documents preserve real indentation and use horizontal scrolling in Code, Tree, Form and Table (Code/Tree/Form/Table regression tests pass in Chromium, Firefox and WebKit).
- [x] The File menu trigger and grouped sections are verified in desktop and mobile E2E (QA-40).
- [x] Compare shows the structural diff automatically on open (and on reopen) without clicking a mode button (QA-41, Chromium/Firefox/WebKit).
- [x] Privacy/security review passes: first-party-only network, local storage, safe hash links, XSS text handling, 0 vulnerable production dependencies.
- [x] Performance meets interactive expectations on generated 6.9 MB and 17 MB samples, a 38 MB document fallback path and a 20.2 MB analyzer file.
- [x] Git-connected Cloudflare Pages deployment live and automatic from `main`.

**Verdict: production-ready.** Residual items are low-risk, documented, and suitable for normal follow-up work.

---

## 13. Reproduce

```bash
npm ci
npm run typecheck
npm test                 # Vitest: 150 tests
npx playwright install chromium firefox webkit
npm run test:e2e         # Playwright: 133 tests across 5 projects (builds + previews production bundle)
npm run build
npm run preview          # serve production build for manual/Lighthouse checks
npm audit --omit=dev --audit-level=high
```

Manual Lighthouse checklist: Code/Tree/Form/Table views; open/close Query, Schema and Stats panels; Settings, Keyboard shortcuts, About, Go-to, Command palette, Open (all tabs), Convert, Compare, Share, String editor and Analyze dialogs.

---

## 14. Evidence summary

- E2E: `e2e/app.spec.ts` (8), `e2e/qa.spec.ts` (33), `e2e/mobile.spec.ts` (5) — **133/133** passing across the projects listed in `playwright.config.ts`.
- Live deployed URL: https://jsonstudio.pages.dev/; source: https://github.com/buddhimaaushan/jsonstudio.
- CI: GitHub Actions workflow `.github/workflows/ci.yml` (typecheck, unit, build, all Playwright projects) green on `main` after QA fixes.
- Deployment: Cloudflare Pages project `jsonstudio` connected to `main`; `_headers` and asset caching verified live.
- Temporary exploratory scripts/screenshots for this QA cycle live outside the repository; the durable regression coverage is in the committed E2E/unit suites.
