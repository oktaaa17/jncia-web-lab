# Spec, Plan & Tasks: PNETLab-Style Cabling, Quick Ping Verification & Canvas Performance

> **Status:** COMPLETE — All `C01`–`C06` tasks implemented and verified in `D:\jncia-labs`.
> **Parent Spec:** [SPEC.md](./SPEC.md)

## Resolved Decisions

1. **Scratch devices (`+ Router`, `+ Switch`) stay completely blank:** Manually added routers and switches require configuring `system root-authentication` before `commit` (authentic JNCIA-Junos muscle memory).
2. **Host PCs keep `eth0` only:** Preserves existing v1 model and `schemaVersion: 1` compatibility.
3. **Quick Ping bar + visual packet-hop highlight included:** Both CLI `ping` in `xterm.js` and a compact Quick Ping bar highlight traversed green/red hops directly on the canvas so learners can instantly diagnose PTP, static route, VLAN, and firewall issues.

## 1. Objective

Replace the clunky multi-step port wiring flow with a **PNETLab-style drag-to-connect cable workflow**, fix empty-canvas pan/dismissal and overlapping parallel cables, add visual hop-by-hop ping diagnostics on the canvas, and eliminate measured drag-persistence and initial bundle-size bottlenecks.

### Diagnosed Issues & Measured Performance Baseline

| Area | Baseline Measurement / Observed Defect | Target After Change |
| --- | --- | --- |
| **Cable workflow** | Requires toggling toolbar `Wire Ports` → 4 clicks across 2 popovers; zero rubber-band cable preview | Hover any device → drag cable handle to peer → 1-click/Enter in Source/Target port modal (pre-selects first free physical port) |
| **Canvas pan & dismiss** | `TopologyCanvas.tsx:151` bails out when clicking `.canvas-stage`, breaking background pan & popover close | Background drag pans smoothly; empty click dismisses selection/modals cleanly |
| **Parallel links** | 2+ links between the same pair overlap on identical straight lines and stacked labels | Quadratic Bezier curves with perpendicular spacing and distinct per-end port badges |
| **Drag persistence jank** | `store.moveNode()` runs `JSON.stringify` + synchronous `localStorage.setItem` on **every `pointermove`** (60–120x/sec) | Local RAF drag state in `TopologyCanvas`; **0 storage writes during drag**, **1 write on drop** |
| **Initial JS bundle** | `dist/assets/index-D5jtfhp1.js`: **702.53 kB** raw / **192.31 kB** gzipped (Vite `> 500 kB` warning; eager `@xterm/xterm`) | Lazy-load `XtermView` (`@xterm/xterm`); initial entry chunk **< 100 kB gzipped**, **zero `> 500 kB` warnings** |
| **50-node engine budget** | Init + commit benchmark: **42 ms** total (already well under `< 1000 ms` init / `< 50 ms` commit) | Maintain `< 1000 ms` init, `< 50 ms` commit, `< 20 ms` for 100 drag updates + drop |

## 2. Tech Stack & Commands

- **Stack:** React 19 + TypeScript 6 (`strict: true`, `noUncheckedIndexedAccess: true`) + Vite 8 + `@xterm/xterm` (lazy chunk) + Vitest + ESLint + Playwright (zero new npm dependencies).
- **Commands:**
  ```powershell
  npm run typecheck
  npm run lint
  npm test
  npm run test:coverage
  npm run build
  npm run test:e2e
  ```

## 3. Architecture & Implementation Plan (Phase 2)

```mermaid
flowchart LR
    C01["C01: linkGeometry.ts (Pure SVG Curves)"] --> C03["C03: PNETLab Drag-Connect + Modal + Smooth Drag"]
    C02["C02: Store Quick-Ping & Deferred Persist"] --> C03
    C02 --> C04["C04: QuickPingBar + Hop Highlight"]
    C03 --> C04
    C03 --> C05["C05: Lazy Split XtermView Chunk"]
    C04 --> C06["C06: Perf Guards + Playwright E2E"]
    C05 --> C06
```

### Key Architectural Decisions

1. **Pure geometry module (`src/engine/linkGeometry.ts`):** Computes straight/curved Bezier SVG `d` paths, per-end port badge coordinates (`labelA`, `labelB`), and midpoints for arbitrary parallel link counts (`1..N`) with zero DOM/React dependencies.
2. **PNETLab Cable Handle + Rubber-Band Overlay (`TopologyCanvas.tsx` + `ConnectLinkModal.tsx`):**
   - Each device card renders a dedicated **Cable** handle button (visible on hover/focus/selection, always visible when `Wire Ports` mode is active).
   - Dragging from a device's Cable handle tracks pointer coordinates in canvas space via `requestAnimationFrame` and draws a live dashed cyan rubber-band SVG line inside `TopologyCanvas` without re-rendering parent components.
   - Dropping onto another device opens `ConnectLinkModal` with Source (`Device A`) and Target (`Device B`) physical interface `<select>` dropdowns pre-selected to the first unused physical port on each side (already-used ports disabled with peer label). Pressing `Enter` or clicking **Connect** calls `store.addLink(...)`.
   - Clicking **Wire Ports** in the toolbar remains available as a click-only fallback (click Device A → click Device B → opens the exact same `ConnectLinkModal`!).
3. **Zero-Jank Node Dragging:**
   - During a node drag, `TopologyCanvas` stores `{ nodeId, x, y }` in local component state (`dragOverride`) so links and the dragged node move at 60 FPS inside `TopologyCanvas` only, with **zero `store.moveNode()` or `localStorage.setItem()` calls until `pointerup`**.
4. **Quick Ping Bar & Visual Hop Highlight (`QuickPingBar.tsx` + `TopologyCanvas.tsx`):**
   - Compact bar lets the user select a Source device and pick/type any Destination IP (auto-populated with configured IPs across the topology) and click **Ping**.
   - Both Quick Ping AND `xterm.js` CLI `ping` update `store.lastTrace`; `TopologyCanvas` highlights traversed nodes and links (green for forwarded/delivered hops, red badge + failure reason tooltip where dropped), with a one-click **Clear** button.
5. **Lazy Code-Splitting (`TerminalDock.tsx` + `vite.config.ts`):**
   - `XtermView` (which imports `@xterm/xterm` and `@xterm/addon-fit`) is loaded via `React.lazy(() => import('./XtermView.tsx'))` inside `<Suspense>`, pulling `@xterm/xterm` completely out of the initial entry chunk.

### Code Style Pattern

```ts
export interface CurvedLinkGeometry {
  readonly pathD: string;
  readonly labelA: { readonly x: number; readonly y: number };
  readonly labelB: { readonly x: number; readonly y: number };
  readonly mid: { readonly x: number; readonly y: number };
}

export function computeLinkGeometry(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  parallelIndex: number,
  parallelCount: number,
): CurvedLinkGeometry {
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy) || 1;
  const offset = (parallelIndex - (parallelCount - 1) / 2) * 34;
  const cx = (ax + bx) / 2 - (dy / len) * offset;
  const cy = (ay + by) / 2 + (dx / len) * offset;
  return {
    pathD: `M ${ax} ${ay} Q ${cx} ${cy} ${bx} ${by}`,
    labelA: { x: 0.72 * ax + 0.28 * cx, y: 0.72 * ay + 0.28 * cy },
    labelB: { x: 0.72 * bx + 0.28 * cx, y: 0.72 * by + 0.28 * cy },
    mid: { x: 0.25 * ax + 0.5 * cx + 0.25 * bx, y: 0.25 * ay + 0.5 * cy + 0.25 * by },
  };
}
```

### Risks & Mitigations

| Risk | Mitigation |
| --- | --- |
| Dragging cable handle accidentally starts node drag or opens terminal | `e.stopPropagation()` on cable handle `onPointerDown` and dedicated `drag.type = 'cable'` branch |
| `React.lazy` in `TerminalDock` breaks Node SSR test (`uiRender.test.ts`) | Wrap `XtermView` in `<Suspense fallback={...}>` and test both static render and browser E2E mount |
| Multiple parallel links between `A ↔ B` with reversed `a`/`b` ordering curve identically | Normalize canonical pair key `[minId, maxId]` and compute perpendicular vector consistently from `minId -> maxId` |

## 4. Testing Strategy & Boundaries

- **Testing:** Unit tests for `linkGeometry.ts` and `labStore.ts`, SSR render tests in `uiRender.test.ts`, 50-node drag & commit benchmark in `scale.test.ts`, before/after `vite build` bundle measurement, and Playwright E2E verifying drag-connect modal → blank-router PTP setup (`root-authentication` + IPs + `commit`) → Quick Ping + CLI `ping` + green hop highlight.
- **Always:** Keep `src/engine/` pure; preserve `schemaVersion: 1`; report real measured before/after metrics; run all 5 quality gates (`typecheck`, `lint`, `test:coverage`, `build`, `test:e2e`).
- **Ask first:** Adding any npm dependency or altering `schemaVersion: 1`.
- **Never:** Write to `localStorage` inside `pointermove`; delete or weaken existing tests.

## 5. Task Breakdown (Phase 3)

- [x] **C01** — Implement pure SVG link curve & parallel port-badge geometry (`linkGeometry.ts`)
  - **Depends on:** None
  - **Acceptance:** Computes single & N-parallel curved SVG paths, canonical pair ordering (consistent even when link endpoints are reversed), per-end port badge positions, and midpoint coordinates.
  - **Verify:** `npm test -- tests/unit/linkGeometry.test.ts`
  - **Files:** `src/engine/linkGeometry.ts`, `tests/unit/linkGeometry.test.ts`

- [x] **C02** — Add store `runQuickPing` / `clearLastTrace` and deferred drag persistence support (`labStore.ts`)
  - **Depends on:** None
  - **Acceptance:** `runQuickPing(fromNodeId, destinationIp)` runs `tracePacket` with firewall counter/syslog updates and sets `lastTrace`; `clearLastTrace()` clears canvas highlights; `moveNode` persists cleanly once on drop; scratch routers/switches remain blank and hosts stay `eth0`-only.
  - **Verify:** `npm test -- tests/unit/store.test.ts`
  - **Files:** `src/store/labStore.ts`, `tests/unit/store.test.ts`

- [x] **C03** — Build PNETLab drag-to-connect cable handle, rubber-band preview, `ConnectLinkModal`, curved parallel links, and zero-jank local drag
  - **Depends on:** `C01`, `C02`
  - **Acceptance:** Fixes empty-canvas background pan/click; hover/focus cable handle drags live RAF rubber-band cable to target device and opens `ConnectLinkModal` with first free ports pre-selected; toolbar `Wire Ports` also routes to `ConnectLinkModal`; `NodeInspector` adds quick Connect action; parallel links render curved with per-end port badges; dragging a node causes 0 storage writes until drop.
  - **Verify:** `npm run typecheck && npm run lint && npm test -- tests/unit/uiRender.test.ts`
  - **Files:** `src/components/ConnectLinkModal.tsx`, `src/components/TopologyCanvas.tsx`, `src/components/NodeInspector.tsx`, `src/App.tsx`, `src/styles/app.css`

- [x] **C04** — Build `QuickPingBar` and green/red packet-hop highlight overlay on `TopologyCanvas`
  - **Depends on:** `C02`, `C03`
  - **Acceptance:** Compact Quick Ping bar lets learner pick source device + destination IP (with auto-suggestions from configured topology IPs), run ping, see pass/fail summary + failure reason, and visually highlights traversed nodes/links in green (delivered) or red (dropped hop) on the canvas for both Quick Ping and CLI `ping`.
  - **Verify:** `npm run typecheck && npm run lint && npm test -- tests/unit/uiRender.test.ts`
  - **Files:** `src/components/QuickPingBar.tsx`, `src/components/TopologyCanvas.tsx`, `src/App.tsx`, `src/styles/app.css`

- [x] **C05** — Code-split `@xterm/xterm` via lazy `XtermView` and verify bundle reduction
  - **Depends on:** `C03`
  - **Acceptance:** `TerminalDock` lazily imports `XtermView` behind `<Suspense>`; production `npm run build` outputs initial entry JS chunk `< 100 kB` gzipped with zero `> 500 kB` chunk warnings.
  - **Verify:** `npm run build && npm test -- tests/unit/uiRender.test.ts`
  - **Files:** `src/components/TerminalDock.tsx`, `src/components/XtermView.tsx`, `vite.config.ts`

- [x] **C06** — Add drag-persistence benchmark guard and Playwright E2E test for PNETLab cabling + PTP ping
  - **Depends on:** `C04`, `C05`
  - **Acceptance:** `scale.test.ts` verifies 50-node drag/drop persistence budget; Playwright E2E adds R1 + R2 from blank canvas → drags cable handle R1 → R2 → connects `ge-0/0/0 ↔ ge-0/0/0` in modal → configures `root-authentication` + PTP IPs + `commit` → verifies Quick Ping & CLI `ping` + green hop highlight; all quality gates exit `0`.
  - **Verify:** `npm run typecheck && npm run lint && npm run test:coverage && npm run build && npm run test:e2e`
  - **Files:** `tests/integration/scale.test.ts`, `e2e/jncia-lab.spec.ts`

## 6. Success Criteria

1. Dragging any device's PNETLab cable handle to another device renders a live rubber-band line and opens `ConnectLinkModal` pre-selecting the first free physical interfaces (`ge-0/0/0`, `eth0`, etc.) so connecting takes 1 drag + 1 click/Enter.
2. Parallel links between the same pair render with non-overlapping curves and per-end port labels; empty-canvas panning works reliably.
3. Both Quick Ping bar and CLI `ping` highlight green/red packet hops on the canvas so PTP/static-route/VLAN/firewall configs can be verified in seconds.
4. Initial JS entry chunk drops from **192.31 kB gzipped** (`702.53 kB` raw) to **< 100 kB gzipped** with zero Vite `> 500 kB` warnings, and node dragging triggers **0 `localStorage.setItem` calls mid-drag** (1 write on drop).
5. All gates pass: `typecheck`, `lint`, `test:coverage` (`src/engine/` >= 90%, overall >= 80%), `build`, and `test:e2e`.
