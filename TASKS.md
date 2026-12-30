# Tasks: JNCIA Web Lab

> **Status:** COMPLETE (v1) — All `T01`–`T15` tasks implemented and verified in `D:\jncia-labs`
> **Source of truth:** [SPEC.md](./SPEC.md) · [PLAN.md](./PLAN.md)
> **Rule:** Each task touches <= 5 files and is ordered by dependency. Verify every task before moving on.

---

## Phase A: Scaffold & Core Contracts

- [x] **T01** — Scaffold Vite + React + TypeScript project with Vitest, ESLint, and Playwright configs
  - **Depends on:** None (first step after spec approval)
  - **Acceptance:** Project installs cleanly; `npm run dev`, `npm run build`, `npm run typecheck`, `npm run lint`, and `npm test` all exit `0` with one smoke test.
  - **Verify:** `npm run typecheck && npm run lint && npm run build && npm test`
  - **Files:** `package.json`, `vite.config.ts`, `tsconfig.json`, `eslint.config.js`, `src/main.tsx`

- [x] **T02** — Define core domain types and topology document schema
  - **Depends on:** T01
  - **Acceptance:** Strict TypeScript interfaces exist for `LabDocument` (`schemaVersion: 1`), `DeviceNode`, `LinkEdge`, `ConfigNode`, `DeviceConfigState`, `EvaluationResult`, `TraceStep`, `CommandNode`, and `LabPreset`, plus a lightweight `validateLabDocument()` helper with unit tests.
  - **Verify:** `npm test -- tests/unit/types.test.ts`
  - **Files:** `src/engine/types.ts`, `src/engine/topologyValidation.ts`, `tests/unit/types.test.ts`

*Checkpoint A: Build, typecheck, lint, and smoke tests green.*

---

## Phase B: Config Tree & Commit Lifecycle

- [x] **T03** — Implement immutable hierarchical config tree, serializers, and structural diff
  - **Depends on:** T02
  - **Acceptance:** Supports `set`, `delete`, `rename`, `annotate`, path lookup (`editPath`), curly-brace formatting (`show`), flat formatting (`show | display set`), and candidate-vs-active diff (`show | compare`) with `+`/`-` markers.
  - **Verify:** `npm test -- tests/unit/configTree.test.ts`
  - **Files:** `src/engine/configTree.ts`, `tests/unit/configTree.test.ts`

- [x] **T04** — Implement `CommitManager` with validation, rollback, rescue, and `commit confirmed`
  - **Depends on:** T03
  - **Acceptance:** Supports `commit`, `commit check`, `commit confirmed [minutes]` (using an injectable timer), `rollback 0..5`, `rescue` save/load/delete, `configure private`/`exclusive` session flags, and semantic validators (missing `root-authentication`, invalid IPv4/IPv6 CIDR, duplicate VLAN ID, unknown referenced filter/policy).
  - **Verify:** `npm test -- tests/unit/commitManager.test.ts`
  - **Files:** `src/engine/commitManager.ts`, `src/engine/configValidators.ts`, `tests/unit/commitManager.test.ts`

*Checkpoint B: Config tree and commit lifecycle verified with unit tests (target >= 90% coverage).*

---

## Phase C: Declarative Schema, CLI Session & Pipes *(parallelizable with Phase D)*

- [x] **T05** — Author declarative Junos command schema for `router`, `switch`, and `host`
  - **Depends on:** T02
  - **Acceptance:** Schema covers all v1 Junos operational/config commands listed in `SPEC.md` (`JN0-106` core scope) with role filters (`router` vs `switch`), Linux-style `host` commands (`ip addr`, `ip link`, `ip route`, `arp -n`, `ping`, `traceroute`, `hostname`), argument validators (CIDR, interface name, VLAN ID, preference), and short help descriptions.
  - **Verify:** `npm test -- tests/unit/junosSchema.test.ts`
  - **Files:** `src/schema/junosSchema.ts`, `src/schema/commandTypes.ts`, `tests/unit/junosSchema.test.ts`

- [x] **T06** — Build `LineEditor`, pipe parser, and headless `CLISession`
  - **Depends on:** T04, T05
  - **Acceptance:** Handles operational (`>`) vs config (`#`) prompts, `edit`/`up`/`top`/`exit`/`quit`, history navigation, `?` context help, `Tab` completion (including unique-prefix completion and ambiguity listing), pipe filters (`| match`, `| except`, `| count`, `| last`, `| display set`, `| no-more`), simulated `system` commands (user/class/syslog), and Linux-style `host` CLI (`ip addr add/del/show`, `ip link set <if> up/down`, `ip route add/del/show`, `arp -n`, `ping`, `traceroute`, `hostname`).
  - **Verify:** `npm test -- tests/unit/cliSession.test.ts`
  - **Files:** `src/engine/lineEditor.ts`, `src/engine/pipes.ts`, `src/engine/cliSession.ts`, `tests/unit/cliSession.test.ts`

*Checkpoint C: Full multi-command CLI session runs headlessly in Vitest with `?`, `Tab`, pipes, and commits.*

---

## Phase D: L2/L3 Evaluator, Policy Engine & Packet Tracer *(parallelizable with Phase C)*

- [x] **T07** — Implement L2 switching (`vlan`, access/trunk, `irb`) and L3 routing (`inet.0`/`inet6.0`) evaluator
  - **Depends on:** T03
  - **Acceptance:** Computes operational link up/down matching (both ends enabled & linked), VLAN membership and trunk tagging, MAC/ARP tables, direct/local/static/default routes for IPv4 & IPv6, route preference selection, and longest-prefix match lookup.
  - **Verify:** `npm test -- tests/unit/evaluator.test.ts`
  - **Files:** `src/engine/evaluator.ts`, `src/engine/ipMath.ts`, `tests/unit/evaluator.test.ts`

- [x] **T08** — Implement term-based routing policy and stateless firewall filter evaluator
  - **Depends on:** T07
  - **Acceptance:** Evaluates policy-options terms (`from` prefix/protocol, `then accept`/`reject`, default action) on routes and firewall family `inet`/`inet6` filter terms (`from` src/dst/protocol/port, `then accept`/`discard`/`reject`/`log`/`count`) applied to interface `input`/`output`, tracking hit counters.
  - **Verify:** `npm test -- tests/unit/policyEngine.test.ts`
  - **Files:** `src/engine/policyEngine.ts`, `tests/unit/policyEngine.test.ts`

- [x] **T09** — Build hop-by-hop `PacketTracer` powering `ping` and `traceroute`
  - **Depends on:** T07, T08
  - **Acceptance:** Walks `host` → `switch` → `router` → `host` enforcing link state, VLAN/trunk matching, ARP, L3 longest-prefix match, TTL decrement, and firewall filters at each hop; returns structured `TraceStep[]` plus formatted `ping` and `traceroute` CLI outputs. Includes integration test covering working path + broken VLAN + missing route + `discard` filter.
  - **Verify:** `npm test -- tests/unit/packetTracer.test.ts tests/integration/networkFlow.test.ts`
  - **Files:** `src/engine/packetTracer.ts`, `tests/unit/packetTracer.test.ts`, `tests/integration/networkFlow.test.ts`

*Checkpoint D: End-to-end headless topology tests verify switching, routing, policies, firewall filters, `ping`, and `traceroute`.*

---

## Phase E: Renderers, Store & Browser UI

- [x] **T10** — Implement Junos operational `show` output renderers and connect `CLISession` to `EvaluationResult`
  - **Depends on:** T06, T09
  - **Acceptance:** Renders realistic outputs for `show interfaces terse`, `show interfaces`, `show route [prefix]`, `show vlans`, `show ethernet-switching table`, `show arp`, `show firewall`, `show log messages`, `show system uptime`, `show system users`, `ping`, `traceroute`, and a deterministic tick-based `monitor interface traffic`.
  - **Verify:** `npm test -- tests/unit/renderers.test.ts`
  - **Files:** `src/engine/renderers.ts`, `src/engine/cliSession.ts`, `tests/unit/renderers.test.ts`

- [x] **T11** — Create app store and versioned `localStorage` + JSON import/export persistence
  - **Depends on:** T10
  - **Acceptance:** Holds `LabDocument`, live `EvaluationResult`, open terminal tabs, and per-node `CLISession` instances; autosaves to `localStorage` on changes; validates imported JSON and handles corrupt storage safely without crashing.
  - **Verify:** `npm test -- tests/unit/store.test.ts`
  - **Files:** `src/store/labStore.ts`, `src/store/persistence.ts`, `tests/unit/store.test.ts`

- [x] **T12** — Build PNETLab-style topology canvas UI and toolbar
  - **Depends on:** T11
  - **Acceptance:** Users can add `router`, `switch`, and `host` nodes, drag to position, click two ports to create/delete links, inspect interface up/down color state, rename/delete nodes, pan/zoom, save/reset, and import/export JSON. Clean dark technical UI with clear active/selected affordances.
  - **Verify:** `npm run typecheck && npm run build` + manual browser check (add 3 nodes, wire, refresh persists)
  - **Files:** `src/components/TopologyCanvas.tsx`, `src/components/Toolbar.tsx`, `src/components/NodeInspector.tsx`, `src/styles/app.css`, `src/App.tsx`

- [x] **T13** — Integrate `xterm.js` multi-tab terminal dock with resizable panel
  - **Depends on:** T12
  - **Acceptance:** Clicking any node on the canvas opens/focuses its dedicated terminal tab; `xterm.js` uses `FitAddon` on resize, streams prompts/output smoothly, supports `Tab`, `?`, arrows, Ctrl+C (cancels `monitor interface traffic` / `ping`), and paste cleanly.
  - **Verify:** `npm run typecheck && npm run build` + manual check opening 2 devices concurrently and committing on both
  - **Files:** `src/components/TerminalDock.tsx`, `src/components/XtermView.tsx`, `src/App.tsx`, `src/styles/app.css`

*Checkpoint E: Full interactive browser workflow works end-to-end with zero backend and survives page reload.*

---

## Phase F: JNCIA Lab Presets, Grader & Final Verification

- [x] **T14** — Author 5 JNCIA lab presets, deterministic grader engine, and Lab Drawer UI
  - **Depends on:** T13
  - **Acceptance:** Includes 5 presets (1. Initial setup & login users, 2. `compare`/`rollback`/`rescue`, 3. Interfaces & static/default routing, 4. Switch VLANs/trunks + `irb`, 5. Stateless firewall filter & routing policy). "Check Lab" runs assertions against active config/tables/reachability probes and renders pass/fail + hints.
  - **Verify:** `npm test -- tests/unit/labGrader.test.ts`
  - **Files:** `src/labs/presets.ts`, `src/labs/grader.ts`, `src/components/LabPanel.tsx`, `src/App.tsx`, `tests/unit/labGrader.test.ts`

- [x] **T15** — Add Playwright E2E tests and 50-node performance benchmark test
  - **Depends on:** T14
  - **Acceptance:** E2E covers loading a preset, clicking a node, typing Junos commands in `xterm.js`, committing, verifying `ping` succeeds, passing "Check Lab", and reloading to confirm persistence. Performance unit test confirms a generated 50-node lab initializes in < 1s and recomputes `commit` in < 50ms.
  - **Verify:** `npm run typecheck && npm run lint && npm run test:coverage && npm run test:e2e && npm run build`
  - **Files:** `e2e/jncia-lab.spec.ts`, `tests/integration/scale.test.ts`, `playwright.config.ts`

*Checkpoint F (v1 Done): All gates pass and `SPEC.md` success criteria are met.*

---

## Backlog: v1.5 (Do NOT Start During v1)

- [ ] **B01** — Simplified OSPF Hello, neighbor state machine, area & SPF route solver (matches `JN0-106` Section 6)
- [ ] **B02** — Simplified uRPF (`rpf-check`) basics inside `PacketTracer` (matches `JN0-106` Section 7)
- [ ] **B03** — Simplified eBGP/iBGP session state machine, `AS-path`, `local-preference`, and policy export/import
- [ ] **B04** — Additional `JN0-106` OSPF/uRPF & JNCIS crossover lab presets using B01–B03
