---
inclusion: always
---

# Chimera Studio rules

These rules are the contract for geometry, Fit Lab, export and multiplayer code. Changing a rule means changing the
tests in `tests/unit/` that enforce it (the `core-tests-on-rule-change` hook runs them).

## Preview versus commit

- A **proposal** is private to its author until applied. It stores `baseRevisionId`, validated `operations`, a short
  `summary`, the resulting `scene`, its Forma build result and its fit report.
- Nothing from the AI is committed without the user pressing Apply. Direct inspector edits commit immediately but go
  through the same `validate → applyOperations → build (Forma, strict) → fit` pipeline.
- A commit happens inside one synchronous SQLite transaction that re-reads the room's current revision. If it differs
  from `baseRevisionId`, the commit is rejected with HTTP 409 `stale_base` and the proposal is marked stale.
- A failed build or validation never changes the room's current revision or its files.
- Undo is a new revision (`kind: "undo"`) restoring the scene that preceded the last undoable change. Revisions are
  immutable; the database rejects UPDATE on `revisions`.

## Fit checking

- Every part is checked against every reference volume, whether or not the volume is visible in anyone's viewport.
- Tolerance `FIT_TOLERANCE_MM = 0.05`.
- Forma decides every pair: `clearance(part, ref)` gives the exact minimum distance (batched, cheap). Only pairs with
  `minDistance ≤ tolerance` run `intersect(part, ref)` on the built solids to get the shared solid. Bounding boxes
  are never used to classify a pair; a part whose envelope overlaps a volume but whose cutout leaves it empty is Clear.
- A clearance volume may carry `requiredClearance` (mm, 0 to `MAX_REQUIRED_CLEARANCE_MM` = 50, stored rounded to
  0.001). Absent or 0 means no requirement beyond "no overlap, no contact", so old rooms are unchanged. Object volumes
  cannot have one: an operation that sets one on an object volume is rejected, and switching a volume to kind
  `object` removes it.
- Blocked = intersection exists and its extent exceeds the tolerance on every axis. Touching = no such intersection
  and `minDistance ≤ tolerance`. Too close = no such intersection, `minDistance > tolerance` and
  `minDistance < requiredClearance − REQUIREMENT_EPSILON_MM` (0.001, which absorbs Forma's 4-decimal rounding).
  Clear = `minDistance > tolerance` and the requirement, if any, is met.
- Pair statuses rank clear < too_close < touching < blocked. Room status: Blocked if any pair is blocked; else Touching
  if any part touches a clearance volume; else Too close if any pair is too close; else Clear. Touching a reference
  object (e.g. resting on the hub's base plate contact face) is expected and does not raise room status.
- A pair is failing (`isFailing`) when it is blocked, too close, or touching a clearance volume.
- A proposed cutout (`cut_from_reference`) uses margin = `requiredClearance + REPAIR_MARGIN_MM` (0.5); the operation
  accepts a margin up to 60. It also works for a part that is within the margin of the volume without overlapping it.
- If `intersect()` fails for a reason other than an empty result, the bounding-box overlap is reported as Blocked with
  `overlap.approximate = true` and the UI says so. This is the only case where a bounding box feeds a status.

## Units and axes

- User input, stored scenes and Forma scripts use millimetres, Z-up, right-handed. `+X` right, `+Y` back, `+Z` up.
  Positions are part/volume centres.
- Forma scripts always start with `units("mm")`.
- The only conversion is at the GLB boundary: Forma GLB is Y-up metres `(x, z, -y)`. The viewport applies
  `scale 1000` and `rotation.x = +90°` (`GLB_TO_SCENE` in `src/shared/units.ts`).
- STL is millimetres by convention (no unit field). 3MF must declare `unit="millimeter"`. Exports contain parts only.

## Concurrent edits

- Every edit request carries `baseRevisionId`. The server is a single Node process; commits are serialized by the
  SQLite transaction, so two applies on the same base produce exactly one new revision and one 409.
- After a commit the server broadcasts `revision:new` to the room. Clients mark any local preview with an older base as
  stale and offer "Regenerate against newest".
- After reconnecting, a client refetches the room and blocks edits until it has the newest revision.

## AI boundary

- AI output is untrusted data validated by zod (`src/shared/operations.ts`) plus semantic checks (IDs exist, bounds,
  edge sizes, counts) before any Forma-Pipe is produced by `src/server/geometry/compile.ts`.
- Provider errors are logged on the server; clients get a code and a recovery action, never raw provider text.
