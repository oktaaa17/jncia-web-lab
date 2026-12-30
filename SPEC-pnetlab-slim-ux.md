# Spec: Slim PNETLab UI/UX, Missing Junos CLI Idioms & Frontend Performance

> **Status:** COMPLETE — `S01`–`S05` implemented and verified across all 5 quality gates + live `1280×720` Chromium audit.
> **Parent Specs:** [SPEC.md](./SPEC.md) · [SPEC-pnetlab-cabling.md](./SPEC-pnetlab-cabling.md)

## Resolved Decisions

1. **Right Inspector starts collapsed by default** (toggled from Left Rail or node Inspect action) to maximize canvas width like PNETLab.
2. **Slim PNETLab iconic nodes** (~`104px` wide icon tile + compact hostname + IP/link dot).
3. **Floating Quick Ping pill** on the canvas toggled from Left Rail (0 permanent vertical space, `CLS = 0`).

## Task Breakdown (`S01`–`S05`)

- [x] **S01** — Add `normalizeConfigPath()` (dot-unit shorthand + unique keyword prefix resolution + typo rejection), `show system rollback <n> compare <m>`, uncommitted exit warning, and host `ifconfig`
- [x] **S02** — Build slim `48px` `LeftRail`, slim `36px` `TopBar`, floating `position: fixed` toasts (`CLS = 0`), and floating `QuickPingBar` pill
- [x] **S03** — Redesign `TopologyCanvas` with slim PNETLab iconic nodes, auto-refit when terminal opens, collapsible `NodeInspector` (closed by default), slimmer `LabPanel`/`TerminalDock`, and `React.memo` isolation
- [x] **S04** — Update unit & E2E tests verifying zero node clipping with terminal open, canvas area budget, and all new Junos CLI idioms; run all 5 quality gates
- [x] **S05** — Measure before/after UI geometry (`canvasAreaPct`), bundle sizes, and inspect final `1280×720` Chromium screenshot

## Assumptions

```text
ASSUMPTIONS I'M MAKING:
1. Keep zero new npm dependencies (pure React 19 + TypeScript 6 + custom CSS + SVG + lazy xterm.js) and preserve `schemaVersion: 1` compatibility.
2. Redesign the layout into a slim, canvas-first PNETLab-style workspace:
   - Slim `48px` left vertical icon rail (Add Router / Switch / Host, Wire Mode, Quick Ping toggle, Labs drawer toggle, Inspector toggle, Fit/Zoom, Import/Export/Reset) — matching PNETLab's iconic left sidebar.
   - Compact `36px` top status bar (brand, active lab title + live progress pill, quick console launcher) — zero bulky multi-group button rows.
   - Right Inspector & Left Labs Drawer are slim collapsible overlays/panels (Inspector closed by default until clicked or toggled) so the topology canvas claims >= 70% of the viewport (up from measured 22%!).
   - Floating `position: fixed` toast notifications so alerts NEVER push the layout down (CLS = 0).
3. Compact, iconic PNETLab-style device nodes on the canvas (clean icon + hostname + subtle IP/link pill, no bloated multi-row dashboard card chrome) while keeping all existing `data-testid` attributes and keyboard accessibility intact.
4. Fix real Junos CLI gaps discovered in our code audit:
   - Dot-unit shorthand (`set interfaces ge-0/0/0.0 family inet address ...`, `lo0.0`, `irb.10`).
   - Unique keyword prefix resolution & typo rejection on `set` / `delete` / `edit` (e.g., `set sys host R1` resolves cleanly to `system host-name R1`; unknown typo `set system hostnmae R1` returns a clear Junos syntax error instead of silently polluting candidate config).
   - Operational `show system rollback <n> compare <m>` (JN0-106 core command).
   - Uncommitted-changes warning when exiting shared configuration mode.
   - Host CLI `ifconfig` alias alongside `ip addr show`.
5. Keep all 4 existing Playwright E2E flows and all 78 unit/integration tests passing with zero regressions.
→ Correct any of these before I finalize the Plan & Tasks and start coding.
```

## 1. Objective & Audit Findings

### Measured UI & Performance Baseline (`1280×720` live Chromium audit)

| Dimension | Current Measured Baseline | Target After Redesign |
| --- | --- | --- |
| **Canvas usable area (with terminal open)** | **22%** (`660 × 304 px`) — nodes sliced in half by terminal dock | **>= 65%** with terminal open, **>= 85%** with terminal closed; auto-fit keeps nodes clear of dock |
| **Top chrome height** | `48px` toolbar + `39px` banner + `39px` Quick Ping bar = **`126px`** stacked | **`36px`** single slim top bar; floating Quick Ping pill & floating toasts (**`0px`** vertical shift) |
| **Sidebars eating canvas width** | `340px` Labs + `280px` Inspector = **`620px`** permanently consumed (48% of width!) | **`48px`** slim PNETLab left rail; Labs (`300px`) & Inspector (`256px`) toggleable on demand (Inspector collapsed by default) |
| **Layout Shift (CLS)** | Full-width `.banner-bar` shifts entire app by `39px` on appear/auto-dismiss | **`0.00` CLS** via `position: fixed` floating toast |
| **Render isolation** | `Toolbar`, `TopologyCanvas`, `NodeInspector`, `LabPanel`, `TerminalDock` all re-render on every `App` notice/zoom/wire state change | `React.memo` on heavy panels + stable callbacks; zero unrelated panel re-renders |
| **Bundle sizes** | Entry `46.61 kB` gzip (`168.87 kB` raw), `vendor-react` `67.88 kB` gzip, lazy `XtermView` `85.04 kB` gzip | Maintain entry **< 55 kB gzip**, zero Vite `> 500 kB` warnings |

### Missed Junos CLI & Lab Usability Gaps Audited

1. **Dot-unit interface shorthand (`ge-0/0/0.0`, `lo0.0`, `irb.10`):** Real Junos allows `set interfaces ge-0/0/0.0 family inet address 10.0.0.1/30` as shorthand for `ge-0/0/0 unit 0`. Currently this creates a broken `ge-0/0/0.0` node ignored by `evaluator.ts` and `grader.ts`.
2. **Abbreviated keywords & silent typo pollution in `set`/`edit`/`delete`:** Currently `set sys host R1` or a typo `set system hostnmae R1` writes raw invalid keys straight into `configTree` with zero error, silently failing labs. Resolving unique prefixes against `CONFIG_HIERARCHY_SCHEMA` (and warning/rejecting unrecognized keywords at known hierarchy levels) makes CLI behavior authentic and catches typos instantly.
3. **`show system rollback <n> compare <m>`:** Standard JN0-106 operational command for inspecting historical diffs (essential for Lab 2!) — currently missing.
4. **Silent exit with uncommitted candidate changes:** Running `exit` from `#` in shared config mode gives no reminder that uncommitted edits remain inactive until `commit`.
5. **Host CLI `ifconfig` muscle-memory alias:** Many learners type `ifconfig` on Linux PCs alongside `ip addr show`.

## 2. Tech Stack & Commands

- Same approved stack: React 19, TypeScript 6 (`strict: true`, `noUncheckedIndexedAccess: true`), Vite 8, `@xterm/xterm` (lazy chunk), Vitest, ESLint, Playwright.
- Verification commands:
  ```powershell
  npm run typecheck
  npm run lint
  npm run test:coverage
  npm run build
  npm run test:e2e
  ```

## 3. Project Structure (Affected Files)

```text
src/
├── schema/junosSchema.ts        # Add resolveConfigPathTokens() for dot-unit + unique prefix resolution & typo validation
├── engine/cliSession.ts         # Wire path normalization, show system rollback N compare M, exit uncommitted warning, host ifconfig
├── components/
│   ├── LeftRail.tsx             # NEW: Slim 48px PNETLab-style vertical icon sidebar
│   ├── TopBar.tsx               # Slim 36px header (replaces bulky Toolbar.tsx chrome)
│   ├── TopologyCanvas.tsx       # Compact PNETLab iconic nodes, auto-refit on terminal dock height change, React.memo
│   ├── QuickPingBar.tsx         # Floating compact pill toggled from LeftRail (no layout shift)
│   ├── LabPanel.tsx             # Slimmer 300px collapsible panel, crisp density, React.memo
│   ├── NodeInspector.tsx        # Slim 256px collapsible drawer (closed by default, opens on toggle/Inspect), React.memo
│   └── TerminalDock.tsx         # Compact 220px default height, crisp tab bar, React.memo
├── styles/app.css               # Slim PNETLab dark-neutral aesthetic, floating toasts (CLS = 0), tight 4px spacing scale
└── App.tsx                      # Slim workspace shell + floating toast + memoized handlers
tests/
├── unit/cliSession.test.ts      # Tests for dot-unit, unique prefix resolution, typo rejection, rollback compare, ifconfig
├── unit/uiRender.test.ts        # Updated render tests for LeftRail, TopBar, compact panels
e2e/
└── jncia-lab.spec.ts            # Verify slim layout (canvas >= 65% area, zero clipping with terminal open) + CLI fixes
```

## 4. Code Style

Pure schema-driven config token normalization lives inside `src/schema/junosSchema.ts` (zero DOM/React coupling):

```ts
export interface NormalizedConfigPath {
  readonly ok: true;
  readonly tokens: readonly string[];
} | {
  readonly ok: false;
  readonly error: string;
}

// Expands "interfaces ge-0/0/0.0 fam inet addr 10.0.0.1/30"
// -> ["interfaces", "ge-0/0/0", "unit", "0", "family", "inet", "address", "10.0.0.1/30"]
```

## 5. Testing Strategy & Boundaries

- **Unit (Vitest):** TDD tests for `normalizeConfigPath` (dot-unit shorthand, unique prefix expansion, unknown keyword rejection, quoted values preserved), `show system rollback <n> compare <m>`, uncommitted exit warning, `ifconfig`, and UI render checks.
- **E2E & Visual Audit (Playwright):** Verify all 4 existing E2E suites + new assertion checking that on `1280×720` with Lab 3 loaded and R1 terminal open, all 4 canvas nodes remain completely visible above the terminal dock (`node.bottom <= canvas.bottom`) and canvas area meets our slim budget.
- **Always:** Preserve `schemaVersion: 1`, keep `src/engine/` pure, verify real before/after UI geometry & bundle numbers, keep all 5 quality gates green.
- **Ask first:** Adding any npm dependency or altering `LabDocument` save format.
- **Never:** Break existing `data-testid` hooks or weaken tests.

## 6. Success Criteria (Testable)

1. **Slim PNETLab UI:** At `1280×720`, canvas occupies **>= 75%** of the viewport on workspace load (and **>= 60%** even with a terminal open), with zero nodes sliced/clipped by the terminal dock or sidebars, and **0 px** layout shift (`CLS = 0`) when notices appear/dismiss.
2. **Real Junos CLI completeness:**
   - `set interfaces ge-0/0/0.0 family inet address 10.0.0.1/30` and `set interfaces lo0.0 family inet address 1.1.1.1/32` work identically to `unit 0`.
   - Abbreviated config keywords (`set sys host R1`) resolve cleanly; typos (`set system hostnmae R1`) report a clear syntax error instead of silently polluting candidate config.
   - `show system rollback 1 compare 0` prints the Junos diff between rollback 1 and active config.
   - `exit` from `#` warns when uncommitted edits exist; `ifconfig` works on Linux hosts.
3. **Performance:** Memoized panels eliminate unnecessary sibling re-renders; entry JS stays **< 55 kB gzipped**; 50-node benchmark and all 78+ unit tests + Playwright E2E pass with exit code `0`.

## 7. Open Questions

1. **Right Inspector default behavior:** Keep the right Inspector panel **closed by default** (open on clicking the Inspector icon in the left rail or a small "Inspect" button on a device) so the canvas stays wide like PNETLab?
2. **Device node visual style on canvas:** Switch from boxy multi-row cards to **slim PNETLab-style iconic nodes** (clean bordered icon tile + compact hostname label below + subtle IP/status dot, ~`88px` compact footprint)?
3. **Quick Ping placement:** Turn the full-width Quick Ping strip into a **compact floating pill on the canvas** toggled from the left rail (so it takes 0 permanent vertical height when not testing)?
