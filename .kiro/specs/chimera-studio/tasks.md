# Implementation Plan: Chimera Studio

## Overview

The work was built in seven groups, in order: 1 Geometry and export, 2 Single-user editing, 3 Fit Lab, 4 Multiplayer,
5 Polish and delivery, 6 Submission hardening, and 7 Fit requirements, shelf bracket and bug audit. Fit Lab also depends directly on the geometry build from group 1.
All tasks are complete and covered by the suites in `tests/unit` and `tests/e2e`.

## Tasks

- [x] 1. Geometry and export
  - [x] 1.1 Pin `forma-3d@0.4.5` (exact version in package.json and lockfile). _R8_
  - [x] 1.2 Scene types, unit/axis constants and `GLB_TO_SCENE`. _R1.3, R8.1_
  - [x] 1.3 Template compiler scene → Forma-Pipe build steps. _R3.5_
  - [x] 1.4 Worker build with strict eval, timeout and size limits; multi-part GLB. _R8.3_
  - [x] 1.5 STL/3MF/GLB export of parts only, named `<room>-r<n>`. _R7.2_
  - [x] 1.6 Known-size asymmetric orientation/scale test (GLB, STL, 3MF). _R8.2_
- [x] 2. Single-user editing
  - [x] 2.1 Operation schemas, pure `applyOperations` with semantic validation. _R3.2, R3.4_
  - [x] 2.2 SQLite rooms/revisions/proposals, immutable revisions. _R1, R6.5_
  - [x] 2.3 Prompt endpoint: AI plan → validate → build → fit → proposal; clarifying questions. _R3_
  - [x] 2.4 Apply/discard, direct inspector edits, history. _R4_
  - [x] 2.5 Meta Model API (Muse Spark 1.3) provider + fixture provider; provider errors logged server-side. _R3.7_
  - [x] 2.6 Scene tree, inspector, Siro conversation with stages and local context, history UI. _R3.6_
  - [x] 2.7 Expanded safe primitive palette: sphere, cone/frustum, hollow pipe and torus; manual and AI paths.
- [x] 3. Fit Lab
  - [x] 3.1 Reference volumes (object/clearance) with add/edit and local visibility. _R2_
  - [x] 3.2 Forma clearance + intersect fit check with tolerance. _R5.1–R5.3_
  - [x] 3.3 Fit Lab panel: status, overlap, focus, propose cutout, ask AI. _R5.4_
  - [x] 3.4 Deterministic blocked → clear fixture tests through the live code path. _R5.5_
- [x] 4. Multiplayer
  - [x] 4.1 Room links, join with display name, presence and selection highlight. _R6.1, R6.3_
  - [x] 4.2 `revision:new` broadcast, selection preservation, teammate labels. _R6.2_
  - [x] 4.3 Stale preview detection and regenerate. _R4.3_
  - [x] 4.4 Undo as a shared revision. _R4.5_
  - [x] 4.5 Reconnect handling and restart persistence test. _R6.4, R6.5_
- [x] 5. Polish and delivery
  - [x] 5.1 Halloween workshop theme, focus states, reduced motion, narrow-width drawers. _R9_
  - [x] 5.2 Export dialog with revision, parts, units, fit warning and slicer wording. _R7_
  - [x] 5.3 Playwright two-browser, stale, keyboard and narrow-viewport flows. _R6, R9_
  - [x] 5.4 README setup, `.env.example`, demo script; live AI smoke test script. _R3.7_
  - [x] 5.5 Kiro hook running core geometry/room tests when rule files change.
- [x] 6. Submission hardening
  - [x] 6.1 Landing copy for the target user and workflow; server AI mode on landing and in the Siro header. _R10.1, R10.2_
  - [x] 6.2 Second example (dev board cradle) through the same planner, Forma build and Fit Lab. _R10.3_
  - [x] 6.3 Guided demo with history-derived progress and non-AI collision/repair paths. _R10.4_
  - [x] 6.4 Fit Lab limits note; export errors shown in the dialog. _R10.5, R10.6_
  - [x] 6.5 Per-IP and global AI rate limits for public deployments. _R10.7_
  - [x] 6.6 Unit tests (`tests/unit/tour.test.ts`) and browser test (`tests/e2e/tour.spec.ts`); screenshots only refresh
    with `UPDATE_SCREENSHOTS=1`.
- [x] 7. Fit requirements, shelf bracket and bug audit
  - [x] 7.1 `requiredClearance` on clearance volumes (0–50 mm, rounded to 0.001) through the schema, `applyOperations`
    and the Fit Lab; `too_close` status, pair ranking, room status priority and `isFailing` in `src/shared/fit.ts`.
    Tests: `tests/unit/clearance.test.ts`. _R11.1–R11.3_
  - [x] 7.2 Cutout margin = requirement + 0.5 mm (operation limit 60 mm); `cutoutFor` works for a part within the
    margin that does not overlap; `approximate` flag when `intersect()` fails. Tests: `clearance.test.ts`,
    `audit-fit.test.ts`. _R11.4, R11.5_
  - [x] 7.3 Client: Fit Lab "Measured / Required" with text and icon verdict, Required clearance field in the inspector
    and add-reference form with range checks, preview requirement summary, `≥ N mm` ghost labels, export warning on
    any failing status, and the faceted-solids limits note. Browser tests: `tests/e2e/shelf.spec.ts`. _R11.6, R11.7_
  - [x] 7.4 Shelf bracket example (shelf board, Screwdriver path with 1 mm required), fixture planner for wall plate,
    arm and rib, three example cards in an empty room. Tests: `tests/unit/shelf.test.ts`, `tests/e2e/shelf.spec.ts`.
    _R11.8, R10.3_
  - [x] 7.5 Bug audit, server and data: 413 for oversized bodies, 404 for a malformed proposal id on discard, staging
    GLB buckets removed after commit, fractional `requiredClearance` rounding, Siro history turns cut to 600
    characters, Fit Lab measurement shown for clear pairs. Tests: `tests/unit/audit.test.ts`,
    `tests/unit/audit-fit.test.ts`. _R4.2, R5.4, R11.1_
  - [x] 7.6 Bug audit, client: inspector focus kept after Enter, no-op "10.0" edits do not commit, client range checks
    match server limits, inspector validation message with `role="alert"`, `NumberField` `max`, reconnect, rename and
    export dialog error handling, SiroAssistant/DemoTour focus restored only if lost (fixes a flaky keyboard test).
    Tests: `tests/e2e/audit.spec.ts`, `tests/unit/audit.test.ts`. _R4.4, R6.4, R9.1, R10.6_

## Task Dependency Graph

```mermaid
flowchart LR
  G1["1. Geometry and export"] --> G2["2. Single-user editing"]
  G2 --> G3["3. Fit Lab"]
  G1 --> G3
  G3 --> G4["4. Multiplayer"]
  G4 --> G5["5. Polish and delivery"]
  G5 --> G6["6. Submission hardening"]
  G6 --> G7["7. Fit requirements, shelf bracket and bug audit"]
```

The waves below follow the order in which the existing sub-tasks were completed, one sub-task per wave.

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["1.3"] },
    { "id": 3, "tasks": ["1.4"] },
    { "id": 4, "tasks": ["1.5"] },
    { "id": 5, "tasks": ["1.6"] },
    { "id": 6, "tasks": ["2.1"] },
    { "id": 7, "tasks": ["2.2"] },
    { "id": 8, "tasks": ["2.3"] },
    { "id": 9, "tasks": ["2.4"] },
    { "id": 10, "tasks": ["2.5"] },
    { "id": 11, "tasks": ["2.6"] },
    { "id": 12, "tasks": ["2.7"] },
    { "id": 13, "tasks": ["3.1"] },
    { "id": 14, "tasks": ["3.2"] },
    { "id": 15, "tasks": ["3.3"] },
    { "id": 16, "tasks": ["3.4"] },
    { "id": 17, "tasks": ["4.1"] },
    { "id": 18, "tasks": ["4.2"] },
    { "id": 19, "tasks": ["4.3"] },
    { "id": 20, "tasks": ["4.4"] },
    { "id": 21, "tasks": ["4.5"] },
    { "id": 22, "tasks": ["5.1"] },
    { "id": 23, "tasks": ["5.2"] },
    { "id": 24, "tasks": ["5.3"] },
    { "id": 25, "tasks": ["5.4"] },
    { "id": 26, "tasks": ["5.5"] },
    { "id": 27, "tasks": ["6.1"] },
    { "id": 28, "tasks": ["6.2"] },
    { "id": 29, "tasks": ["6.3"] },
    { "id": 30, "tasks": ["6.4"] },
    { "id": 31, "tasks": ["6.5"] },
    { "id": 32, "tasks": ["6.6"] },
    { "id": 33, "tasks": ["7.1"] },
    { "id": 34, "tasks": ["7.2"] },
    { "id": 35, "tasks": ["7.3"] },
    { "id": 36, "tasks": ["7.4"] },
    { "id": 37, "tasks": ["7.5"] },
    { "id": 38, "tasks": ["7.6"] }
  ]
}
```

## Notes

- Run the full unit suite with `npm test` and the browser suite with `npm run test:e2e`.
- `npm run test:core` runs the focused geometry, fit, rooms and export suites. The
  `.kiro/hooks/core-tests-on-rule-change.json` hook triggers it.
- No property-based tests were written. All tests are example-based.
