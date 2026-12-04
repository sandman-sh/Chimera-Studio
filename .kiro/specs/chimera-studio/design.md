# Design Document

## Overview

```
Browser (React + R3F)  ──HTTP /api──▶  Node service (Express 5)  ──worker_threads──▶  forma-3d 0.4.5 (WASM)
        ▲   │                               │        │
        │   └──Socket.IO (presence, ────────┘        ├── SQLite (node:sqlite): rooms, revisions, proposals
        │       revision:new, stages)                └── data/files/<room>/<revision>/model.glb, exports
        └──────────── GLB / STL / 3MF downloads (same origin)
```

One Node process serves the built frontend, the API, Socket.IO and file downloads on one origin. In development the
same process mounts Vite in middleware mode, so dev and prod share the origin layout.

## Architecture

### Geometry (`src/server/geometry/`)

- `compile.ts` turns a scene into a list of build steps, each a template-generated Forma-Pipe statement with a
  human label (`Round vertical edges of Base plate`). Numbers are formatted by `num()` which rejects non-finite
  values; names are never interpolated, only validated IDs.
- `worker.ts` runs in a `worker_threads` worker. For a build it evaluates `units("mm")`, then each step in strict
  mode, so a failure names its step. It exports a multi-part GLB (parts only), collects invariants, then adds
  reference boxes and runs Fit Lab.
- `engine.ts` queues jobs to one worker, enforces a 15 s timeout (terminate + respawn) and output size limits.
- Exports: parts are unioned with `add()` into one body named after the revision and exported as STL and 3MF; if
  the union fails strict checks the multi-object scene export is used. GLB download is the multi-part scene.

### Revisions and commits (`src/server/rooms.ts`, `db.ts`)

Tables: `rooms`, `revisions` (immutable: UPDATE and DELETE triggers abort), `proposals`.

- `proposeFromPrompt` → AI plan → validate/apply → build/fit → persist proposal (`ready`) → return.
- `applyProposal` → `BEGIN IMMEDIATE`, compare `rooms.current_revision_id` with `proposal.base_revision_id`, insert
  revision, move files, `COMMIT`, broadcast. Mismatch → `stale_base` 409 and proposal status `stale`.
- `directEdit` (inspector, example loader) → same pipeline, commits immediately with the same base check.
- `undo` → target = parent of the revision whose scene the current revision carries (`scene_source_id`), so repeated
  undo walks back instead of toggling. Committed as `kind: "undo"`.

### Multiplayer (`src/server/realtime.ts`)

Socket.IO room per room ID. Events: `room:join` (ack with current revision id), `presence` (list),
`presence:select`, `revision:new`, `room:renamed`, `proposal:stage` (to the requesting socket only). Presence is
memory-only; revisions are durable. Clients mark stale previews when `revision:new.parentId !== preview.base`.

### AI (`src/server/ai/`)

- `meta.ts`: Meta Model API Chat Completions (`muse-spark-1.3`) via `fetch`, `response_format` `json_schema` built from the
  zod schema (constrained decoding). Reads `META_API_KEY`, optional `META_BASE_URL`, `META_MODEL`,
  `META_REASONING_EFFORT`. 60 s timeout, one repair turn if validation fails.
- `fixture.ts`: deterministic planner for tests and offline demos (`AI_PROVIDER=fixture`). It understands the demo
  prompts only and says so otherwise.
- `plan.ts`: builds the system prompt (units, axes, actions, rules), the scene summary and fit summary; validates.

## Components and Interfaces

### Operations (`src/shared/operations.ts`)

`add_box`, `add_cylinder`, `add_sphere`, `add_cone`, `add_pipe`, `add_torus`, `move`, `set_position`, `resize`,
`edge_treatment`, `cut_rect`, `cut_hole`,
`cut_from_reference`, `remove_feature`, `remove_part`, `rename`, `add_reference`, `edit_reference`,
`remove_reference`.

Zod schemas define them once. The same schema produces the provider's tool `input_schema` (normalised to
`anyOf`, constraint keywords stripped) and validates the response. `applyOperations(scene, ops, ctx)` in
`src/shared/apply.ts` is pure and is the only way a scene changes. It performs semantic validation (IDs, bounds,
edge sizes vs dimensions, counts) and returns the new scene plus human-readable change lines, or a
`ValidationError` naming the operation index.

`cut_from_reference` is resolved at apply time into a concrete `rect_cut` using the overlap box that Forma
computed in the base revision's fit report, grown by the margin and extended through the part's thinnest axis.

### Fit Lab (`fitCheck()` in `src/server/geometry/forma-run.ts`, runs inside the worker; rules in `src/shared/fit.ts`)

For every part × reference pair:

1. Batched evals of `clearance(p, r)` lines (60 per eval) give `CLEAR min_dist` or `INTERSECTING` for every pair.
2. If `min_dist > 0.05` no intersection is computed. The pair is Too close when the volume has a
   `requiredClearance` and `min_dist < required − 0.001` (`REQUIREMENT_EPSILON_MM`), else Clear.
3. Else evaluate `x_fit = p | intersect(r)` strictly in its own eval. Empty result → Touching. Non-empty with every
   extent > 0.05 mm → Blocked, with Forma's overlap bbox, size and volume. Thinner slivers → Touching. Any other
   `intersect()` failure reports the bounding-box overlap as Blocked with `overlap.approximate = true`, and the UI says so.

Pair ranking is clear < too_close < touching < blocked. Room status: Blocked > Touching (clearance volumes only) >
Too close > Clear. `isFailing` is true for blocked, too close, and touching a clearance volume. Each pair records
`minDistance`, `requiredClearance` and `requirementMet` (both optional, so older reports still load). The report
records tolerance and method. Distances are rounded to 0.0001 mm.

Repair: the client proposes `cut_from_reference` with margin = `requiredClearance + 0.5` (`repairMargin()`,
`REPAIR_MARGIN_MM`). `cutoutFor()` in `src/shared/apply.ts` accepts any part within the margin of the volume, whether or
not it overlaps, and the operation's margin limit is 60 mm.

### Frontend (`src/client/`)

- `store.ts` (zustand): room, current revision, history, preview, selection, local visibility, comparison, camera
  requests, connection state, presence and the local 20-message Siro conversation.
- `Composer.tsx`: real conversation content branded as Siro (user/Siro bubbles, thinking state, questions and proposal
  messages). Sends up to ten prior turns as context; chat stays local while accepted revisions are shared.
- `SiroAssistant.tsx`: floating stitched-ghost launcher and large non-modal chat workshop. Its header uses pointer capture
  and direct `translate3d()` updates while dragging, clamps to the viewport, and supports maximize/restore. On narrow
  screens it fills the safe viewport and dragging is disabled.
- `Viewport.tsx`: R3F canvas, world is Z-up millimetres. GLB groups get `GLB_TO_SCENE` (scale 1000, rotation.x
  +90°). Committed parts: neutral standard material + edges. Selection: violet outline. Reference objects: violet
  ghosts. Clearance volumes: green tint + dashed edges. Preview: violet wireframe of changed parts. Collisions: ember
  overlap box + label. Comparison: previous revision as faint edges.
- Camera modes: perspective, top and front (orthographic). Fit-to-view, reset and focus-on-box requests.

### First use and guided demo (R10)

- `src/shared/tour.ts` is pure and unit-tested. `tourProgress()` derives the six steps from shared revision history
  plus two local flags (`fitChecked`, `exported`), so a teammate's commits advance everyone's tour.
  `collisionCandidate()` picks the part nearest a clearance volume that is separated on exactly one axis and returns the
  move that pushes it about 3 mm in. It only chooses the demo edit; Fit Lab still classifies the result with Forma.
- `src/client/components/DemoTour.tsx` renders the steps over the viewport. "Ask Siro" fills the prompt (the user still
  sends it); "Preview without AI" and "Propose cutout" call the operations endpoint, so each step still produces a
  normal private proposal that must be applied.
- `src/shared/example.ts` holds `EXAMPLES` (`usb-hub`, `shelf-bracket`, `dev-board`). The shelf bracket example is a
  120 × 150 × 18 mm shelf board (object) and a 6 × 79 × 6 mm "Screwdriver path" clearance volume at (0, −40.5, 40) with
  `requiredClearance: 1`; the wall is the plane y = 0. The fixture planner builds a wall plate, an arm and a rib for it
  (`shelf.test.ts`). `POST /api/rooms/:id/example` accepts an
  optional `example` id; a room still named after the default example is renamed to match.
- `aiMode()` in `SiroAssistant.tsx` maps `/api/health` to Live AI / Offline demo / AI off for the landing page and
  the chat header.
- `aiRateLimiter()` in `src/server/app.ts` is a fixed one-hour window keyed by `req.ip` (`TRUST_PROXY` makes that the
  visitor's address behind a TLS proxy). It is skipped for the fixture provider.
- Export buttons fetch the file first and show the server's error in the dialog if the export fails.

## Data Models

### Scene model (`src/shared/scene.ts`)

```ts
Scene = { version: 1, units: "mm", axes: "z-up", seq, parts: Part[], references: ReferenceVolume[] }
Part = { id, name, shape: Box | Cylinder | Sphere | Cone/Frustum | Pipe | Torus, position (centre), edges[], features[] }
EdgeTreatment = { selector: "vertical"|"top"|"bottom", style: "round"|"chamfer", size }
Feature = RectCut{ id, name, size, offset } | Hole{ id, name, radius, depth, axis, through, offset }
ReferenceVolume = { id, name, kind: "object"|"clearance", size, position, requiredClearance? }  // mm, 0–50, clearance only
```

- IDs are lower-case identifiers (`part_7`, `ref_2`, `feat_3`, or fixed IDs in the example). They never change.
  Forma names are `p_<id>` for parts and `r_<id>` for references; GLB nodes carry the same names so a picked mesh
  resolves to a part ID.
- Feature offsets are relative to the part centre so features move with their part. Operations take absolute
  coordinates and are converted on apply.

### Persistence

SQLite (`node:sqlite`, `src/server/db.ts`) holds three tables: `rooms`, `revisions` (immutable; UPDATE and DELETE
triggers abort) and `proposals`. Built files live under `data/files/<room>/<revision>/`.

## Correctness Properties

These properties are already enforced by the existing test suite. They are covered by example-based Vitest tests, not
property-based tests.

### Property 1: Commits require the current base

A commit succeeds only when its base revision equals the room's current revision; two concurrent edits on one base
yield exactly one revision and one `stale_base`. Enforced by `tests/unit/rooms.test.ts`.

**Validates: Requirements 4.3, 4.4**

### Property 2: Failures leave the room unchanged

A failed validation or Forma build never changes the current revision or its downloads. Enforced by
`tests/unit/rooms.test.ts`.

**Validates: Requirements 4.2**

### Property 3: Fit status classification

Fit status: Blocked iff the `intersect()` solid exceeds 0.05 mm on every axis; Touching iff min distance ≤ 0.05 mm
without such overlap; Too close iff the gap is above 0.05 mm but below the volume's required clearance by more than
0.001 mm; Clear otherwise; visibility never affects results. Enforced by `tests/unit/fit.test.ts` and
`tests/unit/clearance.test.ts`.

**Validates: Requirements 2.3, 5.1, 5.2, 5.3, 11.1, 11.2, 11.3**

### Property 4: Units and axes at the file boundary

GLB→scene conversion reproduces the known-size asymmetric fixture exactly; STL is 1:1 mm; 3MF declares millimetre.
Enforced by `tests/unit/geometry.test.ts`.

**Validates: Requirements 7.2, 8.1, 8.2**

### Property 5: AI output is validated before Forma

AI output reaches Forma only after zod + semantic validation; names are never interpolated into Forma-Pipe.
Enforced by `tests/unit/operations.test.ts` and `tests/unit/geometry.test.ts`.

**Validates: Requirements 3.2, 3.5**

## Error Handling

| Failure | Server | Client |
| --- | --- | --- |
| AI not configured | `ai_unavailable` 503 | Banner explains env var, keeps direct edits/export |
| Provider error/timeout | logged with request id; `ai_failed` 502 | "Try again or edit directly" |
| Invalid operations | `invalid_operation` 422 with op index | Shows failing operation, keeps model |
| Geometry failure | `geometry_failed` 422 with step label | Shows failing step, keeps last model |
| Stale base | `stale_base` 409 with newest revision | "Regenerate against newest" |
| Build timeout | `geometry_timeout` 422 | Same as geometry failure |
| Oversized request body | 413 | Error shown, nothing changes |
| Malformed proposal id on discard | 404 | Error shown, nothing changes |

## Testing Strategy

- `tests/unit/*.test.ts` (Vitest): scale/orientation fixture, compile + build, fit semantics (blocked, touching,
  cutout clear, visibility independence, required clearance and Too close in `clearance.test.ts`, the shelf bracket in
  `shelf.test.ts`, and the bug audit in `audit.test.ts` and `audit-fit.test.ts`), operations validation, room commit/stale/undo/persistence, AI fixture
  pipeline, export formats.
- `tests/e2e/*.spec.ts` (Playwright, installed Edge): two-browser demo flow, stale preview, keyboard, narrow width,
  downloads, the shelf bracket (`shelf.spec.ts`) and the bug audit (`audit.spec.ts`).
- `tests/live/ai-smoke.ts`: real provider request through the full pipeline; reported separately.
