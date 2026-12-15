# QA plan & audit report

**Product:** JSON Studio  
**Production URL:** https://jsonstudio.pages.dev/  
**Repository:** https://github.com/buddhimaaushan/jsonstudio  
**Build under test:** `main` with the QA fixes in this report (production build via `vite build`)  
**Date:** 2026-12-15  
**Verdict:** **Pass for production.** No open P0/P1/P2 defects. Residual P3 / informational items are listed at the end.

---

## 1. Objectives & scope

Verify that JSON Studio is production-ready across:

1. Core document management and every editing view.
2. Formatting, repair, tools, search, compare, schema, queries, statistics, converters and sharing.
3. Large-document analysis and limit behavior.
4. Data correctness (big integers, high-precision decimals, duplicate keys).
5. Persistence and undo/redo across reloads.
6. UI consistency, responsive layout, light/dark themes, touch behavior.
7. Accessibility (automated Lighthouse/axe checks + keyboard paths).
8. Performance characteristics on realistic and large inputs.
9. Privacy/security characteristics of a fully client-side app.
10. Cross-browser compatibility and automated regression coverage.

Out of scope: cryptographic review, formal penetration testing, physical iOS/Android hardware, and the planned post-128 MB editing engine (Phase 3).

---

## 2. Test approach

| Layer | What was run / reviewed |
| --- | --- |
| Static checks | `npm run typecheck` (TypeScript 5.9), production build |
| Unit/component tests | `npm test` — 150 Vitest tests |
| Browser regression | `npm run test:e2e` — Playwright on Chromium, Firefox and WebKit desktop; Pixel 7 (Chromium) and iPhone 13 (WebKit) mobile/touch projects |
| Accessibility | Lighthouse accessibility + axe audits on every view and major dialog, including menus open; keyboard-only paths |
| Exploratory UI audit | Desktop 1280×800 light/dark screenshots, iPhone 13 viewport, all four views, dialogs, empty/loading/error states |
| Functional matrix | Manual + automated checks of all product areas below |
| Performance | Production navigation/FCP timings, generated 6.9 MB document open/view switches, 20,005-row table column scan, prior large-file analyzer benchmarks |
| Security/privacy | Network inspection of first-party-only requests, local-storage review, share-link behavior, CSP/eval review |

---

## 3. Functional verification matrix

| Area | Checks | Result |
| --- | --- | --- |
| Documents & tabs | Welcome document, sample tab open, close tab, new empty document | Pass |
| Code view | Load, edit, syntax errors, repair, format/minify, labelled undo/redo, share-link load | Pass |
| Tree view | Browse, expand/collapse, inline edits, delete, keys/values, filter mode, keyboard navigation, touch long-press/drag | Pass |
| Form view | Typed fields, labels, toggles, array/object editing, F2 key rename, empty values | Pass (labels/touch targets fixed during QA) |
| Table view | Virtualized rows, column inference, scan-all 20,005 rows, view sort + Apply order + undo, keyboard cell edit, drill-down | Pass (keyboard/ARIA fixed during QA) |
| Split view | Tree edit mirrored immediately into code pane, shared undo | Pass |
| Search / filter | Match navigation/count, case/regex controls, read-only filter mode, clearing filter | Pass |
| Compare | Structural diff (added/removed/changed/moved), paste target, line mode entry, no-target guidance | Pass (empty-state guidance fixed) |
| Converter | Export YAML, import CSV as a new valid document; unit coverage for JSON/JSON5/YAML/TOML/XML/CSV/TSV/query string | Pass |
| Schema validation | Draft-07, 2019-09 and 2020-12 (auto-detected from `$schema`), invalid schema errors, worker path | Pass |
| Query panel | JSONPath UI run, result count/output, paths; JMESPath/JavaScript engines covered by unit tests | Pass |
| Statistics | Node/object/array/key/depth/unique-key stats | Pass |
| Undo/redo | Tree→code and code→tree, labelled commands, split-view, persisted history after reload | Pass |
| Persistence | Session restore, undo snapshot restore, theme/settings | Pass |
| Share links | Compress/embed in URL hash, open in a clean page, no server round-trip | Pass |
| Download | Full document download via Save → Download | Pass |
| Invalid JSON | Stays in code view with a clear error and repair path; no broken visual view | Pass |
| Empty document | Empty-state guidance, “Start with an object”, editable normal document | Pass |
| Large-file analyzer | Valid/invalid stats, duplicate key paths/offsets, report download (file); URL streaming verified previously | Pass |
| Lossless data | Big integers, 19–25 digit decimals, `1e400`, duplicate warnings, exact tree display | Pass |
| Input/limit guards | 128 MB editing ceiling, 1 GB analysis ceiling, code-editor cap, error toasts | Pass (documented limits) |
| Privacy | No analytics/server calls; all requests first-party | Pass |

---

## 4. Automated regression results

| Suite | Result |
| --- | --- |
| TypeScript | Clean |
| Unit tests | **150/150 passing** |
| Playwright E2E (desktop + mobile profiles) | Chromium, Firefox, WebKit desktop + Pixel 7 and iPhone 13 profiles — **76/76 passing** across app, QA and mobile suites |
| Playwright mobile/touch | Pixel 7 (Chromium) and iPhone 13 (WebKit): layout, coarse-pointer targets, long-press context menu, grip touch-drag |
| Production build | Pass |
| GitHub Actions CI | Green after the initial setup; QA fixes rerun in CI before deployment |
| Cloudflare Pages | Git-connected project `jsonstudio`, auto-deploy from `main`, production URL `jsonstudio.pages.dev` |

---

## 5. UI / UX audit

Reviewed at 1280×800 (light and dark) and 390×844 (iPhone 13 dark), plus dialogs.

**Passed**
- Consistent header, tab bar, toolbars, segmented controls and status bar across all four views.
- Light and dark themes both legible; syntax colours, borders and surfaces consistent.
- Desktop layouts have no page-level horizontal overflow; mobile has no page overflow and uses compact mode switcher.
- Dialogs, toasts, tooltips, focus rings, loading states and empty states are coherent.
- Code view line wrapping works on mobile; tree rows are 44 px and actions have larger targets on coarse pointers.
- Table horizontal scrolling works for wide schemas; sticky header and actions remain usable.
- Visual hierarchy on Form and Compare views is clear.

**Fixed during this QA pass**
- Compare with only one document said “No differences”; now shows a guided “Choose a document to compare” empty state.
- Added reduced-motion support for users who prefer it.
- **Code search over dialogs (follow-up QA):** CodeMirror’s built-in search panel used vendor z-index 300/500, so it painted above the dimmed dialog overlay while Settings or Keyboard shortcuts was open. CodeMirror floating layers are now capped below app chrome and modal overlays; a regression test opens the panel, opens Settings, and verifies the layer order.

---

## 6. Accessibility audit

Lighthouse/axe results after fixes:

| Surface | Accessibility | Notes |
| --- | --- | --- |
| Code view | 100 | — |
| Tree view | 100 | — |
| Form view | **100** | Was 0.90: unlabelled inputs and sub-24px targets — fixed |
| Table view | **100** | Cell keyboard access + accessible names added |
| Compare dialog | 100 | — |
| Convert dialog | **100** | Was 0.94: unlabelled textareas — fixed |
| Share dialog | **100** | Was 0.94: unlabelled link input — fixed |
| Settings dialog | 100 | — |
| Go-to dialog | 100 | — |
| Open dialog | 100 | — |
| Open dropdown menu | **100** | Was 0.96: `aria-hidden` focusables — fixed with non-modal menus |
| Best practices / SEO | 100 | All audited surfaces |

**Accessibility fixes applied**
- Form inputs/textarea/toggles have explicit accessible names (`welcome`, `private`, etc.).
- Form touch targets are ≥24 px: rename labels, switches, action buttons, null-type chips and show-more controls.
- Table cells are keyboard-focusable (`role=button`, Enter/Space edits) with names that include the visible cell text.
- Form key rename is reachable with **F2** (`aria-keyshortcuts`).
- Convert/Share/string-editor/goto inputs have explicit labels.
- Dropdown and context menus are non-modal to remove `aria-hidden` focusable descendants; menu-open Lighthouse is clean.
- Reduced-motion media query added.

**Residual accessibility limitation**
- The table is a virtualized grid of `div`s; it exposes editable cells as buttons but not full `table/grid/row/columnheader` semantics. Screen-reader users can edit cells but cannot navigate the grid by row/column as in a native table. Tracked as P3 below.

---

## 7. Performance

| Measurement | Result |
| --- | --- |
| Production code-view FCP (cached local measurement) | ~292 ms |
| Open/parse generated **6.9 MB** JSON → Valid JSON | **~1.44 s** |
| Switch to Tree view on that document | **~318 ms** |
| Switch to Table view on that document | **~205 ms** |
| Table scan-all on 20,005 rows | Completed in E2E within the 15 s test budget |
| Prior large-file analyzer benchmark | 490 MB / 45M nodes in ~7.2 s (~68 MB/s), flat memory |
| Main bundle | ~199 KB gzip; CodeMirror chunk ~133 KB gzip; schema worker ~148 KB (loaded on demand) |

These are local-machine measurements; they will vary by hardware and network. No performance regressions were observed in normal-size documents.

---

## 8. Security & privacy review

- **Network:** loading the deployed app makes only first-party requests (document, JS, CSS, CodeMirror chunk) — no analytics, telemetry or third-party calls.
- **Storage:** documents/settings/history stay in IndexedDB/local storage in the browser; nothing is uploaded.
- **Share links:** compressed data is embedded in the URL hash; removing it revokes the link; no server copy exists.
- **Imports/exports:** parsers run locally; external URL loading is user-initiated and subject to browser CORS.
- **Headers:** production `_headers` verified live — immutable hashed assets, revalidated shell, `X-Content-Type-Options: nosniff`, referrer policy.
- **CSP:** no restrictive CSP is set; the optional JavaScript query engine uses `new Function`, so a future strict CSP must allow `unsafe-eval` for that engine (documented). This is a documented trade-off, not a vulnerability by itself.
- No secrets, tokens or credentials were committed to the repository.

---

## 9. Compatibility & responsive

| Environment | Result |
| --- | --- |
| Chromium desktop 1280×800 | Pass |
| Firefox desktop 1280×800 | Pass |
| WebKit desktop 1280×800 | Pass |
| Pixel 7 (Chromium, mobile/touch) | Pass |
| iPhone 13 (WebKit, mobile/touch) | Pass |
| 390 px layout | No horizontal overflow; compact header; 44 px tree rows |
| Light/dark themes | Pass |

Physical iOS/Android hardware remains untested (see residual items). The WebKit + iPhone 13 and Chromium + Pixel 7 emulations exercise the mobile engines and touch/coarse-pointer behavior.

---

## 10. Findings summary

| ID | Severity | Area | Finding | Resolution |
| --- | --- | --- | --- | --- |
| QA-1 | High | Accessibility / Form | Inputs had no accessible labels; target-size audit failed; Form Lighthouse 0.90 | Fixed with explicit names and ≥24 px targets; Form now 100 |
| QA-2 | Medium | Accessibility / Table | Editable cells were mouse-only and had no accessible names | Fixed: keyboard focus, Enter/Space edit, descriptive ARIA names |
| QA-3 | Medium | Accessibility / Dialogs | Convert and Share inputs unlabelled (0.94); string-editor/goto inputs also needed names | Fixed; all audited to 100 |
| QA-4 | Low | UX / Compare | With one document open, Compare showed “No differences” with no target selected | Fixed: guided empty state |
| QA-5 | Low | Accessibility / Form | Renaming keys required a double-click (mouse only) | Fixed with F2 + keyboard shortcut metadata |
| QA-6 | Low | Accessibility / Menus | Open dropdown menu triggered `aria-hidden` focusable-descendant audit | Fixed via non-modal menus; menu-open Lighthouse 100 |
| QA-7 | Low | UX / Motion | No reduced-motion handling | Fixed with `prefers-reduced-motion` styles |
| QA-8 | Info | Accessibility / Table | No full table/grid/row semantic roles | Accepted residual; keyboard cell editing and names are available |
| QA-9 | Info | Compatibility | Physical devices not available in this environment | Covered by iPhone/Pixel device-emulation; physical pass recommended before a large mobile launch |
| QA-10 | Info | Security | No CSP; JS query engine needs `unsafe-eval` under strict CSP | Documented limitation |
| QA-11 | Info | Performance | Lighthouse tooling in this environment does not produce a performance score | Measured real interactions manually (section 7) |
| QA-12 | Info | Persistence | Undo snapshot history limited to documents ≤512 KB; physical tree-only pending edits persist after syncing | Documented limits in README |
| QA-13 | Low | UI / Code search panel | CodeMirror search panel used vendor z-index 300/500, painting above Settings/Keyboard shortcuts dialogs while open | Fixed: `.cm-panels` z-index 20 and `.cm-tooltip` z-index 30, below side panel/modal layers; regression E2E added |

No open P0, P1 or P2 defects.

---

## 11. Exit criteria & verdict

- [x] Typecheck and production build pass.
- [x] 150/150 unit tests pass.
- [x] 76/76 Playwright tests pass across Chromium, Firefox, WebKit and two mobile/touch profiles.
- [x] All audited surfaces score 100 for Lighthouse Accessibility, Best Practices and SEO.
- [x] No P0/P1/P2 defects open; fixes verified in the production build.
- [x] Privacy review shows only first-party requests and no server-side storage.
- [x] No layout overflow at desktop or phone widths; touch paths verified by emulation.
- [x] Git-connected Cloudflare Pages deployment is live and automatic.

**Verdict: production-ready.** Residual items are low-risk, documented, and can be scheduled as normal follow-up work.

---

## 12. Reproduce

```bash
npm ci
npm run typecheck
npm test
npx playwright install chromium firefox webkit
npm run test:e2e        # builds the app and starts an isolated preview server
npm run build
npm run preview         # then run Lighthouse against the listed views/dialogs
```

Manual reference screenshots and production evidence live in the QA session report and `AUDIT.md`.
