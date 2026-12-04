# Chimera Studio

![Chimera Studio banner](docs/assets/chimera-banner.png)

**Design a part around the object it needs to fit.**

Chimera Studio is an open-source, collaborative browser workshop for dimensioned 3D-printable parts. Describe an edit to Siro, inspect the proposed solid and its measured fit, then apply it to a shared revision. Export the result as STL or 3MF.

[![License: GPL-3.0-or-later](https://img.shields.io/badge/license-GPL--3.0--or--later-B59AF5.svg)](LICENSE) [![Node.js 24+](https://img.shields.io/badge/node-24%2B-82C9A0.svg)](.nvmrc) [![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6.svg)](tsconfig.json)

![Fit Lab showing a collision between a part and a clearance volume](docs/screenshots/03-collision.png)

## What it does

- **Model with real dimensions.** Compose boxes, cylinders, spheres, cones, pipes and rings; resize, move, round edges and cut openings. Scenes use millimetres and a Z-up coordinate system.
- **Design around references.** Add an object to fit and volumes that must remain clear. Set a required gap for a clearance volume when contact is not enough.
- **Measure fit on built solids.** Fit Lab reports contact, insufficient clearance and solid intersections. A cutout proposal can repair a blocked or too-close region, and its result is checked before you apply it.
- **Review every AI edit.** Siro produces validated modeling operations, not executable geometry code. Its wireframe proposal is private until you choose **Apply**.
- **Work together.** Share a room link, see teammates and revisions, compare an earlier result, and undo. Stale proposals cannot overwrite a newer revision.
- **Export for printing.** Download a committed revision as STL or 3MF. The export dialog warns when that revision has a fit issue.

Chimera Studio focuses on hard-surface parts such as mounts, brackets, cradles and simple enclosures. It does not import arbitrary meshes or sculpt organic shapes. Fit Lab checks modeled geometry; it cannot certify strength, printer tolerance, material behavior or slicer settings.

## Try it locally

Requires Node.js **24 or newer** and npm.

```bash
git clone https://github.com/sandman-sh/Chimera-Studio.git
cd Chimera-Studio
npm ci
cp .env.example .env            # PowerShell: Copy-Item .env.example .env
npm run build
npm start
```

Open **http://127.0.0.1:3000**. For development with hot reload, use `npm run dev`.

Set `AI_PROVIDER=fixture` in `.env` to explore the guided examples without a key. This mode uses a deterministic planner for supported demo prompts; geometry, fit checks, collaboration and exports still run normally. For live Siro prompts, set `AI_PROVIDER=openrouter` and add `OPENROUTER_API_KEY` to `.env`. The default `openrouter/free` router selects an available free model that supports structured output; set `OPENROUTER_MODEL` to a specific model ID if you prefer one. The key is read by the server and is never required in frontend code. The interface identifies which mode is active. If startup fails, confirm Node 24 or newer, run `npm ci` and `npm run build`, then inspect the server log. If live prompts are unavailable, check `/api/health` and the server-side AI configuration.

### Guided examples

Create a room and open one of the included examples:

| Example | Fit problem to explore |
| --- | --- |
| USB hub desk mount | Keep the cable end clear; move the right wall into its cable space, then propose a cutout. |
| Shelf bracket | Preserve the required screwdriver path to a wall screw while changing the rib. |
| Development board cradle | Fit a second device with a different reference and clearance arrangement. |

The USB hub example includes a guided tour. Invite a teammate with **Share room** to see revision updates in two browser windows. The inspector and Fit Lab cutout flow also work when live AI is unavailable.

## Architecture

```text
React + React Three Fiber ─── HTTP ─── Express ─── Forma worker (WASM)
            │                             │                 │
            └──── Socket.IO ──────────────┤                 └── GLB / STL / 3MF
                                          └── SQLite + generated-file cache
```

The saved scene is the source of truth. A revision can be rebuilt without AI. Validated operations pass through the same apply, build and fit pipeline whether they come from Siro, the inspector, an example or a repair action. Forma code is generated from application templates; AI output is treated as untrusted data. Commits recheck the base revision inside a SQLite transaction and reject stale edits.

Fit Lab uses Forma's clearance and intersection operations on the built solids. Its statuses are **Clear**, **Too close**, **Touching** and **Blocked**. The geometric contact tolerance is 0.05 mm; a user-specified required clearance is a separate design requirement. The [technical rules](.kiro/steering/chimera-rules.md) describe the precise classification and unit conventions.

The app intentionally runs as **one Node process**. SQLite, generated files and Socket.IO room state assume that topology. A move to a stateless platform requires changes to persistence, file storage and realtime coordination together.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `AI_PROVIDER` | `openrouter` | Live OpenRouter planner, `meta` for the legacy Meta provider, or `fixture` for offline examples. |
| `OPENROUTER_API_KEY` | unset | Server-side key for live AI requests. |
| `OPENROUTER_MODEL` | `openrouter/free` | Router for available free models, or a specific OpenRouter model ID. |
| `OPENROUTER_BASE_URL` | `https://openrouter.ai/api/v1` | Provider endpoint. |
| `AI_TIMEOUT_MS` | `60000` | AI request timeout in milliseconds. |
| `AI_RATE_LIMIT_PER_IP`, `AI_RATE_LIMIT_GLOBAL` | `30`, `300` | Hourly live AI request limits. |
| `HOST`, `PORT` | `127.0.0.1`, `3000` | Server listen address and port. |
| `DATA_DIR` | `./data` | SQLite database and generated files; use a persistent volume in production. |
| `TRUST_PROXY` | unset | Set to `1` behind a trusted reverse proxy for visitor IP rate limits. |
| `GEOMETRY_TIMEOUT_MS` | `15000` | Time limit for a geometry build. |

Shell environment variables override `.env`. Local `.env` and `data/` are ignored by Git. Do not use a public frontend variable for `OPENROUTER_API_KEY`.

## Testing

```bash
npm run typecheck
npm test
npm run test:e2e
npm run smoke:ai  # optional; requires a live OPENROUTER_API_KEY and consumes free-tier quota
```

Browser tests cover the guided examples, two-person editing, stale proposal recovery, exports, keyboard use and narrow layouts. By default they use installed Microsoft Edge. To use bundled Chromium, install it with `npx playwright install chromium` and set `PW_CHANNEL=chromium`. Tests write screenshots to `test-results/`; set `UPDATE_SCREENSHOTS=1` only when intentionally refreshing the tracked documentation images.

## Deployment

Deploy the included [Dockerfile](Dockerfile) to a service that supports one persistent Node instance, a mounted volume, HTTPS and WebSockets. Set `AI_PROVIDER=openrouter` and keep `OPENROUTER_API_KEY` in the host's secret settings. Set `HOST=0.0.0.0`, put `DATA_DIR` on the volume, and keep the instance count at one. Set `TRUST_PROXY=1` behind a trusted TLS proxy so rate limits use visitor IPs. After deployment, open `/api/health`, complete an example in two browser windows, download a 3MF, then restart the service and confirm the room still exists.

The Vite frontend can be served by a static host, but this repository's backend cannot be deployed unchanged as stateless functions. Replacing SQLite with a hosted database alone does not address generated files and realtime room coordination.

## Development

Contributions are welcome. Run the checks above before proposing a change. Keep geometry operations validated, preserve the preview-before-apply flow, and add focused tests for changes to fit or revision behavior. The tracked `.kiro/` directory contains the project's specs, steering rules and test hook. Report security issues privately to the repository owner rather than opening a public issue.

## License

Chimera Studio is available under the [GNU General Public License v3.0 or later](LICENSE). The Forma geometry engine is also GPL licensed. Review the license terms before redistributing modified versions.

Forma, React, three.js, React Three Fiber, Express, Socket.IO, Vite and the bundled fonts remain the work of their respective authors and are used under their own licenses.
