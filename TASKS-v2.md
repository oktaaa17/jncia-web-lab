# Tasks (v2 Sprint Backlog): Official Juniper CLI Explorer Compatibility, Real-Case Simulation & Performance

> **Status:** COMPLETE (v2) — `V2-01`..`V2-20` Done & Verified
> **Source of truth:** [SPEC-v2.md](./SPEC-v2.md) · [PLAN-v2.md](./PLAN-v2.md)
> **Rule:** Every task touches `<= 5` files, is strictly dependency-ordered, and must pass its verification command + `npm run typecheck && npm run lint` before moving on.

---

## Sprint 1: Performance Foundation, Indexed Schema Trie & Enhanced ConfigTree Core

- [x] **V2-01** — Build indexed schema trie compiler and additive v2 domain types
  - **Depends on:** v1 baseline green
  - **Acceptance:** `schemaCompiler.ts` compiles declarative `CommandNode` trees into `Map`-indexed tries with pre-sorted keyword prefix arrays, `cardinality` (`single`/`multi`), `syntaxKind` (`container`/`named-block`/`leaf-statement`/`flag`), and `cliExplorerPath` metadata. `types.ts` adds optional backward-compatible fields (`ConfigNode.inactive`, `ConfigNode.protected`, `DeviceNode.files`, plus LACP/RSTP/LLDP/OSPF/BGP/VRF evaluation interfaces) preserving `schemaVersion: 1`. Benchmark proves `completeCommand` and `normalizeConfigPath` remain `< 0.5 ms` p95.
  - **Verify:** `npm test -- tests/unit/schemaCompiler.test.ts tests/unit/types.test.ts`
  - **Files:** `src/schema/commandTypes.ts`, `src/schema/schemaCompiler.ts`, `src/engine/types.ts`, `src/engine/topologyValidation.ts`, `tests/unit/schemaCompiler.test.ts`

- [x] **V2-02** — Split CLI engine into lazy `chunk-junos-cli`, lazy-init sessions, debounce candidate writes & remove O(N) `queue.shift()`
  - **Depends on:** V2-01
  - **Acceptance:** `vite.config.ts` splits `chunk-junos-cli`; `LabStore` instantiates `CLISession` lazily on first terminal open (with idle/hover preload via `cliLoader.ts`) and debounces non-commit candidate persistence by 250ms (flushing immediately on `commit` and page unload); `packetTracer.ts` uses head-index BFS queues. Production `vite build` confirms initial entry `index-*.js` is **`<= 48 kB` gzip** (down from `54.76 kB` gzip) and 100 consecutive candidate edits trigger `<= 1` storage write.
  - **Verify:** `npm run build && npm test -- tests/unit/store.test.ts tests/integration/scale.test.ts`
  - **Files:** `vite.config.ts`, `src/store/cliLoader.ts`, `src/store/labStore.ts`, `src/engine/packetTracer.ts`, `tests/unit/store.test.ts`

- [x] **V2-03** — Upgrade `configTree.ts` to schema-driven metadata + `inactive`/`protect`/`copy`/`insert`/`apply-groups` + XML/JSON formatters
  - **Depends on:** V2-01
  - **Acceptance:** `configTree.ts` derives single-value, leaf-statement, and named-block rules from compiled schema metadata (eliminating hardcoded drift); supports `deactivate`/`activate` (`inactive:` rendering + stripped effective config), `protect`/`unprotect` (mutation guard), `copy`, `insert before|after`, bracketed multi-value `[ v1 v2 ]` parsing, `groups` + `apply-groups` inheritance expansion (`WeakMap`-cached), and `formatXmlConfig` / `formatJsonConfig` / `formatInheritanceConfig`.
  - **Verify:** `npm test -- tests/unit/configTree.test.ts`
  - **Files:** `src/engine/configTree.ts`, `src/schema/schemaCompiler.ts`, `tests/unit/configTree.test.ts`

*Checkpoint 1 (Gate 1): Entry JS `<= 48 kB` gzip; all 83 v1 tests + new Sprint 1 tests green.*

---

## Sprint 2: Official Junos CLI Mechanics, `load` Modes, Virtual FS & System/Chassis Ops *(parallelizable with Sprint 3)*

- [x] **V2-04** — Implement full Junos config commands, caret syntax errors & readline shortcuts
  - **Depends on:** V2-03
  - **Acceptance:** `cliSession.ts` executes `deactivate`, `activate`, `protect`, `unprotect`, `copy <src> to <dst>`, `insert <node> before|after <target>`, `wildcard range set|delete`, `commit synchronize`, `load factory-default`, and `commit check` confirming pending `commit confirmed` (authentic Junos behavior). Syntax errors render `^` caret pointer beneath the invalid token. `lineEditor.ts` supports Spacebar keyword completion plus `Ctrl+A/E/W/U/K/R/D`.
  - **Verify:** `npm test -- tests/unit/cliSession.test.ts tests/unit/lineEditor.test.ts`
  - **Files:** `src/engine/cliSession.ts`, `src/engine/lineEditor.ts`, `src/engine/commitManager.ts`, `tests/unit/cliSession.test.ts`, `tests/unit/lineEditor.test.ts`

- [x] **V2-05** — Implement multi-line `load` modes (`set`/`merge`/`override`/`replace`/`patch`) & per-device virtual filesystem
  - **Depends on:** V2-04
  - **Acceptance:** `configLoaders.ts` parses curly-brace (`merge`/`override`/`replace`), `set`-line (`load set`), and unified diff (`load patch`) inputs plus `wildcard range` expansion. `CLISession` enters multi-line terminal paste mode (`[Type ^D at a new line to end input]`) for `load <mode> terminal` and persists/reads files via `| save <file>`, `file list`, `file show <file>`, `file delete <file>`, `file compare`, and `load <mode> <file>`.
  - **Verify:** `npm test -- tests/unit/configLoaders.test.ts tests/unit/cliSession.test.ts`
  - **Files:** `src/engine/configLoaders.ts`, `src/engine/cliSession.ts`, `src/components/XtermView.tsx`, `tests/unit/configLoaders.test.ts`

- [x] **V2-06** — Add extended Junos pipes (`xml`/`json`/`inheritance`/`find`/`trim`/`refresh`/`save`), `help apropos` & system/chassis ops
  - **Depends on:** V2-04
  - **Acceptance:** `pipes.ts` supports `| display xml|json|inheritance|omit`, `| find <pattern>`, `| trim <cols>`, `| refresh [sec]`, `| save <file>`. Operational mode supports `help apropos <kw>`, `show chassis hardware|fpc|routing-engine`, `show system storage|processes|connections|alarms`, `request system reboot` (resets uptime/ARP/dynamic states while keeping active config), `request system zeroize`, `clear arp`, `clear interfaces statistics`, and `clear ethernet-switching table`.
  - **Verify:** `npm test -- tests/unit/pipes.test.ts tests/unit/renderers.test.ts tests/unit/cliSession.test.ts`
  - **Files:** `src/engine/pipes.ts`, `src/engine/renderers.ts`, `src/engine/cliSession.ts`, `tests/unit/pipes.test.ts`, `tests/unit/renderers.test.ts`

*Checkpoint 2 (Gate 2): Full official Junos config/op mechanics, multi-line paste `load`, pipes, and virtual FS verified headlessly.*

---

## Sprint 3: Full Official CLI Explorer Schemas & EX/QFX ELS L2 Engine *(parallelizable with Sprint 2)*

- [x] **V2-07** — Author modular official Juniper CLI Explorer schema trees (`router` MX + `switch` EX ELS)
  - **Depends on:** V2-01
  - **Acceptance:** `src/schema/trees/` defines complete, role-scoped official CLI Explorer hierarchies (`systemChassis.ts`, `interfaces.ts`, `switching.ts`, `routingProtocols.ts`, `policyFirewall.ts`, `operational.ts`) with exact Juniper paths, help descriptions, and dynamic context completions (existing VLANs, filters, policies, routing-instances, OSPF areas, BGP groups, `aeX` bundles, sub-interfaces). `junosSchema.ts` compiles them lazily via `schemaCompiler.ts`.
  - **Verify:** `npm test -- tests/unit/junosSchema.test.ts`
  - **Files:** `src/schema/trees/systemChassis.ts`, `src/schema/trees/interfaces.ts`, `src/schema/trees/switching.ts`, `src/schema/trees/routingProtocols.ts`, `src/schema/trees/policyFirewall.ts` *(+ follow-up wiring in `operational.ts` & `junosSchema.ts` — split cleanly into V2-07a/b if needed during execution to stay <= 5 files)*

- [x] **V2-08** — Implement LACP Aggregated Ethernet (`ae0..ae7`), `interface-range` & LACP renderer
  - **Depends on:** V2-07, V2-03
  - **Acceptance:** `l2Solver.ts` evaluates `chassis aggregated-devices ethernet device-count`, expands `interface-range` templates, resolves `802.3ad aeX` member bindings, negotiates LACP (`active+active` / `active+passive` = Collecting/Distributing; `passive+passive` = Down), enforces `minimum-links` failover, and validates LACP config in `configValidators.ts`. `renderers.ts` renders authentic `show lacp interfaces` and `aeX` entries in `show interfaces terse`.
  - **Verify:** `npm test -- tests/unit/l2Solver.test.ts tests/unit/commitManager.test.ts`
  - **Files:** `src/engine/l2Solver.ts`, `src/engine/configValidators.ts`, `src/engine/evaluator.ts`, `src/engine/renderers.ts`, `tests/unit/l2Solver.test.ts`

- [x] **V2-09** — Implement deterministic RSTP election/blocking & single-pass L2 broadcast-domain cache
  - **Depends on:** V2-08
  - **Acceptance:** `l2Solver.ts` runs deterministic RSTP Root Bridge & port-role (`ROOT`/`DESG`/`ALT-BLK`) election across physical & `aeX` links, respects `bridge-priority`, per-interface `cost`/`priority`/`edge`, blocks `ALT-BLK` ports in forwarding, and replaces v1's repeated per-interface BFS with a single-pass L2 broadcast-domain index consumed by MAC learning, ARP, and `PacketTracer`. Renders `show spanning-tree bridge|interface` and `show ethernet-switching interface`.
  - **Verify:** `npm test -- tests/unit/l2Solver.test.ts tests/unit/evaluator.test.ts tests/integration/scale.test.ts`
  - **Files:** `src/engine/l2Solver.ts`, `src/engine/evaluator.ts`, `src/engine/packetTracer.ts`, `src/engine/renderers.ts`, `tests/unit/l2Solver.test.ts`

- [x] **V2-10** — Implement Router-on-a-Stick (`vlan-tagging` multi-unit sub-interfaces), LLDP & `switch-options` MAC limiting
  - **Depends on:** V2-09
  - **Acceptance:** Routers with `vlan-tagging` + `unit <N> vlan-id <V>` participate in exact 802.1Q tagged VLAN domains across switch trunks (verified end-to-end by inter-VLAN `ping`/`traceroute`). `[edit protocols lldp]` populates real adjacent device hostname/port/chassis MAC (`show lldp neighbors`, `show lldp local-information`). `[edit switch-options interface <if> interface-mac-limit <n>]` enforces MAC limit actions (`drop`/`drop-and-log`/`shutdown`).
  - **Verify:** `npm test -- tests/unit/l2Solver.test.ts tests/unit/packetTracer.test.ts tests/unit/evaluator.test.ts`
  - **Files:** `src/engine/l2Solver.ts`, `src/engine/evaluator.ts`, `src/engine/packetTracer.ts`, `src/engine/renderers.ts`, `tests/unit/evaluator.test.ts`

*Checkpoint 3 (Gate 3): Complete EX/QFX ELS switching + ROAS + LACP + RSTP loop-prevention + LLDP verified with faster L2 domain cache.*

---

## Sprint 4: Enhanced Policy Engine, OSPFv2, eBGP/iBGP & Routing-Instances (VRF)

- [x] **V2-11** — Upgrade `policyEngine.ts` with `prefix-list`, `as-path`, `community`, attribute mutations & `test policy`
  - **Depends on:** V2-07, V2-03
  - **Acceptance:** Supports `prefix-list`, `prefix-list-filter`, `route-filter ... exact|orlonger|longer|upto`, `as-path` regex, `community`, `next term`, `next policy`, and route `then` mutations (`local-preference`, `metric`, `preference`, `as-path-prepend`, `next-hop self`, `community add|set|delete`). Operational `test policy <policy-name> <prefix>` returns authentic Junos match/accept/reject output.
  - **Verify:** `npm test -- tests/unit/policyEngine.test.ts`
  - **Files:** `src/engine/policyEngine.ts`, `src/engine/configValidators.ts`, `src/engine/cliSession.ts`, `tests/unit/policyEngine.test.ts`

- [x] **V2-12** — Implement deterministic OSPFv2 control plane & Dijkstra SPF solver (`ospfSolver.ts`)
  - **Depends on:** V2-09, V2-11
  - **Acceptance:** `ospfSolver.ts` discovers OSPF peers over L2 domains, validates real adjacency criteria (subnet, `area-id`, `hello`/`dead` timers, authentication, `passive`, `stub` flag), records mismatch states for diagnostics, elects DR/BDR on broadcast links, runs min-heap Dijkstra SPF per area + ABR Type-3 summaries + `export` policy Type-5 externals, installs `OSPF` routes (pref `10`/`150`), and renders `show ospf neighbor|interface|database|route|overview` + `clear ospf neighbor`.
  - **Verify:** `npm test -- tests/unit/ospfSolver.test.ts tests/unit/renderers.test.ts`
  - **Files:** `src/engine/ospfSolver.ts`, `src/engine/evaluator.ts`, `src/engine/renderers.ts`, `src/engine/cliSession.ts`, `tests/unit/ospfSolver.test.ts`

- [x] **V2-13** — Implement deterministic eBGP/iBGP control plane & Juniper best-path solver (`bgpSolver.ts`)
  - **Depends on:** V2-12
  - **Acceptance:** `bgpSolver.ts` validates eBGP/iBGP sessions (reachability, `multihop`, `autonomous-system`/`local-as`/`peer-as`, `local-address`, `shutdown`), reports real FSM states (`Idle`/`Connect`/`Active`/`Established`), runs bounded fixed-point convergence with `AS-path` loop prevention & iBGP split-horizon, applies `import`/`export` policies, executes official Juniper BGP best-path selection, installs `BGP` routes (pref `170`), and renders `show bgp summary|neighbor` + `show route advertising-protocol|receive-protocol bgp` + `clear bgp neighbor`.
  - **Verify:** `npm test -- tests/unit/bgpSolver.test.ts tests/unit/renderers.test.ts`
  - **Files:** `src/engine/bgpSolver.ts`, `src/engine/evaluator.ts`, `src/engine/renderers.ts`, `src/engine/cliSession.ts`, `tests/unit/bgpSolver.test.ts`

- [x] **V2-14** — Implement floating/recursive static routes, aggregate routes & `routing-instances` (VRF / `virtual-router`)
  - **Depends on:** V2-13
  - **Acceptance:** Supports `qualified-next-hop <ip> preference <n>`, recursive `resolve` next-hops, `aggregate`/`generate` routes, and `[edit routing-instances <name>]` (`instance-type virtual-router|vrf`) with isolated `<instance>.inet.0`/`inet6.0` tables, per-instance OSPF/BGP/static evaluation, `show route forwarding-table`, `show route instance`, and `ping`/`traceroute ... routing-instance <name>`.
  - **Verify:** `npm test -- tests/unit/evaluator.test.ts tests/unit/packetTracer.test.ts`
  - **Files:** `src/engine/evaluator.ts`, `src/engine/ospfSolver.ts`, `src/engine/bgpSolver.ts`, `src/engine/packetTracer.ts`, `src/engine/renderers.ts`

*Checkpoint 4 (Gate 4): Multi-area OSPF, eBGP/iBGP policy convergence, floating/recursive statics, and VRF isolation verified.*

---

## Sprint 5: Data-Plane Security, uRPF, Protect-RE & Forwarding Realism

- [x] **V2-15** — Implement strict/loose uRPF (`rpf-check`), `lo0` Protect-RE filter & interface MTU/DF enforcement
  - **Depends on:** V2-14
  - **Acceptance:** `packetTracer.ts` enforces ingress `rpf-check` (strict checks source reverse-route egress == ingress interface; `mode loose` checks any active route to source), evaluates `lo0.0` input firewall filter on all control-plane/self-destined packets (Protect-RE), and enforces transit interface `mtu` limits when `ping ... size <bytes> do-not-fragment` is executed. Emits clear `TraceStep` details & Junos CLI output (`Message too long`, `uRPF drop`, `Protect-RE filter discard`).
  - **Verify:** `npm test -- tests/unit/packetTracer.test.ts tests/integration/networkFlow.test.ts`
  - **Files:** `src/engine/packetTracer.ts`, `src/engine/evaluator.ts`, `src/engine/cliSession.ts`, `tests/unit/packetTracer.test.ts`, `tests/integration/networkFlow.test.ts`

- [x] **V2-16** — Expand stateless firewall filters (`prefix-list`, `port`, `icmp-type`, `tcp-established`, `ethernet-switching`) & `show ipv6 neighbors`
  - **Depends on:** V2-15
  - **Acceptance:** `policyEngine.ts` evaluates `source-prefix-list`, `destination-prefix-list`, bidirectional `port`, `icmp-type`, `tcp-established`, `next term`, and L2 `family ethernet-switching` filters on switch ports. `renderers.ts` adds `show ipv6 neighbors`, `show route summary|extensive|hidden`, and `show interfaces brief|descriptions|extensive`.
  - **Verify:** `npm test -- tests/unit/policyEngine.test.ts tests/unit/renderers.test.ts`
  - **Files:** `src/engine/policyEngine.ts`, `src/engine/packetTracer.ts`, `src/engine/renderers.ts`, `tests/unit/policyEngine.test.ts`, `tests/unit/renderers.test.ts`

*Checkpoint 5 (Gate 5): Real-case data-plane security (uRPF, Protect-RE, MTU/DF, full firewall terms) verified end-to-end.*

---

## Sprint 6: Real-Case Labs 6–11, Subtle UI Protocol Badges, Performance Guards & E2E Audit

- [x] **V2-17** — Add 6 real-case enterprise/ISP lab presets (Labs 6–11) & protocol grader assertions
  - **Depends on:** V2-16
  - **Acceptance:** `grader.ts` supports `ospf-neighbor`, `bgp-peer`, `stp-role`, `lacp-up`, `lldp-neighbor`, and `vrf-route-exists` assertions. `presets.ts` adds Labs 6–11: (6) ROAS + LACP + LLDP, (7) 3-Switch RSTP Root & Failover, (8) Multi-Area OSPFv2 Troubleshooting, (9) eBGP/iBGP Peering & Policy, (10) uRPF + Protect-RE `lo0` + `deactivate`/`insert`, (11) Multi-Tenant VRF + `load set` / `apply-groups`. Every lab is verified solvable end-to-end in Vitest.
  - **Verify:** `npm test -- tests/unit/labGrader.test.ts tests/integration/realCaseScenarios.test.ts`
  - **Files:** `src/engine/types.ts`, `src/labs/grader.ts`, `src/labs/presets.ts`, `tests/unit/labGrader.test.ts`, `tests/integration/realCaseScenarios.test.ts`

- [x] **V2-18** — Add zero-CLS canvas protocol badges (RSTP `BLK`, LAG `aeX`), Inspector protocol views & lazy CLI Explorer Reference modal
  - **Depends on:** V2-17, V2-02
  - **Acceptance:** `TopologyCanvas.tsx` shows compact amber `BLK` badges on RSTP-blocked switch ports and `aeX` badges on LACP links; `NodeInspector.tsx` displays live OSPF/BGP/RSTP/LACP/VRF summaries when expanded; `CliReferenceModal.tsx` (lazy-loaded inside `chunk-junos-cli`) provides searchable official Juniper CLI Explorer syntax lookup by router/switch role without reducing canvas space (`CLS = 0`).
  - **Verify:** `npm run typecheck && npm run lint && npm test -- tests/unit/uiRender.test.ts`
  - **Files:** `src/components/TopologyCanvas.tsx`, `src/components/NodeInspector.tsx`, `src/components/CliReferenceModal.tsx`, `src/components/LeftRail.tsx`, `src/App.tsx`

- [x] **V2-19** — Implement 50-node full-protocol scale benchmark, completion benchmark & automated bundle budget check
  - **Depends on:** V2-18
  - **Acceptance:** `tests/integration/scale.test.ts` verifies: 50-node topology with active OSPF + BGP + RSTP + LACP + VLANs + VRFs initializes `< 500 ms` and commits `< 50 ms`; 1,000 `Tab`/`?` completions average `< 0.5 ms`; 100-line `load set` executes `< 30 ms` with `<= 1` storage write; built `dist/assets/` chunks pass hard gzip budgets (`index-*.js <= 48 kB`, `chunk-junos-cli <= 50 kB`, total initial JS `< 125 kB`, zero Vite `> 500 kB` warnings). Fix any measured hotspot found during profiling.
  - **Verify:** `npm run build && npm test -- tests/integration/scale.test.ts`
  - **Files:** `tests/integration/scale.test.ts`, `src/engine/evaluator.ts`, `src/engine/l2Solver.ts`, `src/engine/ospfSolver.ts`, `src/engine/bgpSolver.ts`

- [x] **V2-20** — Add v2 Playwright E2E scenarios, live `1280×720` CWV/CLS audit & mark v2 specs complete
  - **Depends on:** V2-19
  - **Acceptance:** `e2e/jncia-lab.spec.ts` passes all existing v1 suites plus new v2 browser flows (loading Lab 8 OSPF / Lab 7 RSTP / Lab 6 ROAS+LACP, multi-line `load set terminal`, `deactivate`/`commit`, CLI Explorer Reference modal, `CLS = 0.00`, `INP <= 50 ms`). All 5 quality gates (`typecheck`, `lint`, `test:coverage`, `build`, `test:e2e`) pass with exit code `0`, and `SPEC-v2.md` / `PLAN-v2.md` / `TASKS-v2.md` are updated with final measured before/after metrics.
  - **Verify:** `npm run typecheck && npm run lint && npm run test:coverage && npm run build && npm run test:e2e`
  - **Files:** `e2e/jncia-lab.spec.ts`, `SPEC-v2.md`, `PLAN-v2.md`, `TASKS-v2.md`

*Checkpoint 6 (Gate 6 — v2 Release Ready): Official Juniper CLI Explorer compatibility, real-case simulation, and lightweight browser performance budgets all verified.*
