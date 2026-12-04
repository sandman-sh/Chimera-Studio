# Requirements Document

## Introduction

Chimera Studio is a shared browser workshop where people describe printable parts with AI prompts and exact
millimetre dimensions. Forma (`forma-3d@0.4.5`, pinned) is the only geometry engine.

## Glossary

- **Scene**: the saved, versioned source of truth (parts, reference volumes, units, axes). Rebuildable without AI.
- **Part**: a printable hard-surface solid (box, cylinder, sphere, cone/frustum, hollow pipe, or torus, plus supported edge treatments and cut features) with a stable ID.
- **Reference volume**: a non-printable volume with a stable ID. Kind `object` (e.g. the USB hub) or kind
  `clearance` (e.g. Cable space).
- **Proposal (preview)**: base revision ID + validated operations + summary + the resulting scene, geometry and fit
  report. Not shared state until applied.
- **Revision**: an immutable committed scene with author, parent, operations, geometry stats and fit report.
- **Fit Lab**: the geometric check of every part against every reference volume.

## Requirements

### Requirement 1: Rooms and scenes (R1)

**User Story:** As a maker, I want to create a room with a versioned scene in millimetres and stable IDs, so that I can start from an example or from scratch and rebuild any revision without AI.

#### Acceptance Criteria

1. WHEN a user creates a room THEN the system SHALL create a room with an unguessable ID, an editable name and an
   initial empty revision r1.
2. WHEN a room has no parts or references THEN the UI SHALL offer "Open USB hub example" and "Start from scratch".
3. The scene SHALL declare `units: "mm"` and `axes: "z-up"`, and every part, reference, edge treatment and feature
   SHALL carry a stable ID that never changes across revisions.
4. The system SHALL rebuild any revision's geometry from its saved scene alone, without calling the AI.

### Requirement 2: Reference volumes (R2)

**User Story:** As a maker, I want to add reference objects and clearance volumes with exact dimensions and hide them locally, so that I can model the real object my part must fit without affecting Fit Lab results.

#### Acceptance Criteria

1. WHEN a user enters a name, kind, width, depth and height in mm (and optionally a position or "place beside") THEN
   the system SHALL add a reference volume with those exact dimensions as a new revision.
2. Reference objects SHALL render as translucent violet ghosts labelled "Reference"; clearance volumes SHALL render as
   tinted transparent boxes with dashed edges and their name (e.g. "Cable space").
3. Each reference volume SHALL be hideable independently. Visibility SHALL be local to the viewer and SHALL NOT affect
   Fit Lab results.

### Requirement 3: AI-proposed edits (R3)

**User Story:** As a maker, I want to ask Siro for edits that are validated and limited to a supported set of operations, so that AI output can never reach Forma unchecked and the app stays usable when the provider is unavailable.

#### Acceptance Criteria

1. WHEN a user submits a message to Siro THEN the server SHALL send the message, up to ten recent user/Siro turns,
   a scene summary, the selected part ID (if any), the latest fit report and the list of supported actions to the configured AI provider and request
   schema-constrained output.
2. The server SHALL validate the returned types, IDs, dimensions, operation count and bounds before compiling
   anything to Forma-Pipe. Invalid output SHALL never reach Forma.
3. IF an exact value or target needed for the edit is missing THEN the AI SHALL return a short clarifying question,
   and the UI SHALL show it without creating a proposal.
4. The AI SHALL only produce operations from the supported set: add box, cylinder, sphere, cone/frustum, hollow pipe
   or torus; move along an axis; set a position; change a supported dimension; round/chamfer supported edges; cut a
   rectangular opening or cylindrical hole; remove part/feature; and add/edit/remove reference volumes. One proposal
   SHALL contain at most 24 operations.
5. Forma-Pipe SHALL be generated only from app-owned templates; model output is data. The prompt path SHALL have no
   shell access, arbitrary code, raw file access or arbitrary Forma programs.
6. WHILE the AI or geometry is working THEN the UI SHALL keep orbit and selection usable and show the stage
   (Planning edit, Building geometry, Checking fit).
7. IF the provider is not configured or fails THEN the UI SHALL explain what is missing or unavailable and keep the
   example room, direct dimension edits and export usable. Provider details SHALL stay in server logs.

### Requirement 4: Preview and commit (R4)

**User Story:** As a maker, I want every edit previewed, built and fit-checked before I apply it, and commits checked against the current revision, so that invalid or stale edits never change the shared room.

#### Acceptance Criteria

1. A proposal SHALL be built by Forma in strict mode and fit-checked before it is shown. The UI SHALL show it as a
   violet wireframe/translucent overlay with a "Preview" label, a plain-language summary, Apply and Discard.
2. IF a proposal's geometry is invalid THEN the system SHALL keep the last committed model visible and downloadable,
   name the failing operation and let the user revise the prompt.
3. WHEN a user applies a proposal THEN the server SHALL commit it only if its base revision equals the room's current
   revision; otherwise it SHALL reject it as stale (HTTP 409) and offer "Regenerate against newest".
4. Direct inspector edits SHALL go through the same validate → build → fit pipeline and the same base-revision check,
   and commit immediately as a revision.
5. Undo SHALL create a new shared revision that restores the scene before the last change.

### Requirement 5: Fit Lab (R5)

**User Story:** As a maker, I want every part checked against every reference volume as Clear, Too close, Touching or Blocked using the real solids, so that I know whether my part fits before I print it.

#### Acceptance Criteria

1. For every part × reference volume pair the system SHALL compute Clear, Too close, Touching or Blocked using Forma geometry
   (`clearance()` and `intersect()` on the real solids). Bounding boxes SHALL NOT decide a status.
2. Blocked SHALL mean the solids share volume thicker than the tolerance (0.05 mm) in every axis. Touching SHALL mean
   the minimum distance is ≤ 0.05 mm without such overlap. Clear SHALL mean the minimum distance is > 0.05 mm and any
   required clearance (R11) is met.
3. A part whose bounding box overlaps a volume but whose cutout leaves the volume empty SHALL be Clear.
4. Each result SHALL show the part, the reference volume, the status (text + icon + colour), the overlap extents in mm
   when blocked, a "Focus" action, and actions to propose a cutout or ask AI for a correction.
5. The demo fixture SHALL include a known blocked revision (Right wall moved 4 mm inward into Cable space) and a
   clear revision (cable opening cut), both computed by the same fit code as live edits.

### Requirement 6: Multiplayer (R6)

**User Story:** As a teammate, I want to join a room by link, see each committed revision and who made it, and keep my own camera, so that we can edit the same scene together safely.

#### Acceptance Criteria

1. WHEN a second browser opens the room link and chooses a display name THEN it SHALL see the current scene,
   history and connected teammates.
2. WHEN any revision is committed THEN the server SHALL broadcast its ID, number, author, summary, fit status and GLB
   location to the room; clients SHALL load it, label who made it, and keep selection when the part still exists.
3. Each client SHALL keep its own camera. Presence SHALL show who is connected, their selected part and their latest
   committed action.
4. WHEN the connection drops THEN the UI SHALL show it; WHEN it reconnects THEN the client SHALL fetch the newest
   committed revision before allowing another edit.
5. Rooms and revisions SHALL survive a server restart (SQLite). One backend instance is the supported deployment.

### Requirement 7: Export (R7)

**User Story:** As a maker, I want to export the parts of a committed revision as STL, 3MF or GLB with clear units and fit warnings, so that I can send the right geometry to my slicer.

#### Acceptance Criteria

1. The export dialog SHALL show the selected revision, included parts, units, and fit result, and SHALL warn plainly
   when the fit is failing (Blocked, Too close, or Touching a clearance volume).
2. The system SHALL generate STL (millimetres by convention), 3MF (explicit millimetre unit) and GLB (preview) with
   Forma from the selected committed revision, excluding reference volumes, previews, comparison geometry and
   helpers. Files SHALL be named `<room>-r<number>.<ext>`.
3. Wording SHALL make clear that Fit Lab checks modelled clearances while the slicer handles material, supports,
   orientation and printer settings.

### Requirement 8: Scale, axes and safety bounds (R8)

**User Story:** As a maker, I want millimetre, Z-up geometry converted only at the GLB boundary and builds run within limits, so that sizes and orientation are correct and builds stay bounded.

#### Acceptance Criteria

1. Users enter, the scene stores and Forma models in millimetres; conversion to Three.js happens only at the GLB
   boundary (GLB is Y-up metres; the viewport is Z-up millimetres).
2. An automated check SHALL build a known-size asymmetric part and verify GLB orientation/scale, STL size and 3MF
   unit.
3. Geometry builds SHALL run in a worker with a time limit and size limits (operations, parts, features, script and
   output size).

### Requirement 9: Usability (R9)

**User Story:** As a user on keyboard, touch or desktop, I want accessible controls, narrow-screen drawers and a movable Siro chat, so that I can use the studio on any device.

#### Acceptance Criteria

1. Prompt, inspector, sharing and export SHALL be operable by keyboard with visible focus states; status colours
   SHALL be paired with text and icons; reduced motion SHALL be respected.
2. At narrow widths the scene tree and inspector SHALL collapse into drawers while the viewport, floating Siro launcher,
   prompt and view switcher stay reachable by touch. The Siro chat SHALL fill the safe viewport on narrow screens.
3. On desktop the Siro chat SHALL be movable by its header, clamped inside the viewport, and support maximize/restore
   without changing the room camera or geometry.

### Requirement 10: First use, guided demo and judge access (R10)

**User Story:** As a first-time user or judge, I want a landing page that explains the product and AI mode, examples, and a guided demo, so that I can understand and try the full workflow, with or without AI.

#### Acceptance Criteria

1. The landing page SHALL state who the product is for (makers designing a printed part that fits a real object) and
   the four-step workflow before the user creates a room, and SHALL show whether this server uses live AI, the offline
   demo planner, or no AI.
2. The Siro chat header SHALL show the same AI mode at all times. The offline planner SHALL never be labelled as an AI
   model.
3. An empty room SHALL offer the USB hub example (recommended), the shelf bracket example (R11) and a third, different
   example (dev board cradle with a −Y cable side and two clearance volumes).
4. A guided demo SHALL track six steps from shared history and local actions: load example, build a part, read Fit Lab,
   introduce a collision, repair with a cutout, export. The collision and repair steps SHALL offer a path that does not
   call the AI, and every step SHALL go through the normal preview → Apply pipeline.
5. Fit Lab SHALL state what it does not check (material, strength, print tolerance, supports, slicer settings).
6. IF an export request fails THEN the UI SHALL show the server's message and keep the dialog usable instead of saving
   an error body as a model file.
7. WHERE the AI provider is not the offline planner, the server SHALL limit AI requests per client IP and globally per
   hour (`AI_RATE_LIMIT_PER_IP`, `AI_RATE_LIMIT_GLOBAL`) and return a recovery action when the limit is reached.
### Requirement 11: Fit requirements and second example (R11)

**User Story:** As a maker, I want to state how much space a clearance volume must keep free and see the measured gap against it, so that a part that clears by a hair is flagged before I print it, and I want an example where the keep-out is a tool path rather than a cable.

#### Acceptance Criteria

1. A clearance volume SHALL accept an optional `requiredClearance` from 0 to 50 mm, stored rounded to 0.001 mm. Absent
   or 0 SHALL keep the earlier rule (no overlap, no contact). A requirement on an object volume SHALL be rejected, and
   changing a volume's kind to object SHALL remove it.
2. WHEN a pair has no blocking intersection, a minimum distance above 0.05 mm, and a distance below the requirement by
   more than 0.001 mm THEN the system SHALL classify it as Too close. Rooms and revisions saved without the field SHALL
   classify exactly as before.
3. Pair statuses SHALL rank Clear < Too close < Touching < Blocked. Room status SHALL be Blocked if any pair is blocked,
   else Touching if a part touches a clearance volume, else Too close if any pair is too close, else Clear. Blocked, Too
   close, and Touching a clearance volume SHALL all count as failing.
4. WHEN a user proposes a cutout for a failing pair THEN the margin SHALL be the volume's required clearance plus 0.5 mm
   (the operation accepts a margin up to 60 mm), and the cutout SHALL also work for a part that is within the margin
   without overlapping the volume.
5. IF Forma `intersect()` fails for a reason other than an empty result THEN the overlap SHALL be marked
   `approximate` (bounding-box based) and the UI SHALL say so.
6. Fit Lab SHALL show "Measured X mm" and "Required ≥ Y mm" with a text and icon verdict. The inspector and the add
   reference form SHALL offer a Required clearance field validated against the server range. The preview card SHALL
   summarise requirements before Apply, ghost labels SHALL show `≥ N mm`, and the export dialog SHALL warn on any
   failing status.
7. The Fit Lab limits note SHALL say that the measurement is of faceted solids (a nominal 6 mm radius hole measures
   1.7489 mm to the polygon), that values are rounded to 0.0001 mm, and that it does not guarantee printer accuracy or
   part strength.
8. An example named "Shelf bracket" SHALL provide a 120 × 150 × 18 mm shelf board (object) and a 6 × 79 × 6 mm
   "Screwdriver path" clearance volume requiring 1 mm, for someone printing a shelf bracket who must keep a straight
   screwdriver path to the wall screw. The offline planner SHALL build a wall plate, an arm and a rib for it. Extending
   the rib down by 15 mm SHALL be Blocked and the proposed cutout SHALL repair it to a 1.5 mm gap (Clear); extending by
   11.5 mm SHALL be Too close at 0.5 mm. An empty room SHALL offer three example cards.
