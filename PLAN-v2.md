# Implementation Plan (v2): Official Juniper CLI Explorer Compatibility & Performance Architecture

> **Status:** COMPLETE (v2) — All 6 Checkpoints Verified
> **Source of truth:** [SPEC-v2.md](./SPEC-v2.md)
> **Task breakdown:** [TASKS-v2.md](./TASKS-v2.md)

---

## 1. Architecture Overview

v2 upgrades **JNCIA Web Lab** along two tightly coupled axes:
1. **Performance-First Modularity:** Keep initial browser load lighter than v1 (`<= 48 kB` gzip entry) by lazy-loading the expanded official Juniper CLI Explorer schema, interactive CLI session engine, and searchable CLI Reference modal — while restructuring the simulation engine into a **cached, deterministic, single-pass pipeline** that handles 50 nodes with active L2/L3 dynamic protocols in `< 25 ms` per commit.
2. **Real-Case Device Simulation:** Replace ad-hoc static-only logic with deterministic pure-TypeScript protocol solvers (**LACP**, **RSTP**, **LLDP**, **OSPFv2**, **eBGP/iBGP**, **VRF/Routing-Instances**, **uRPF**, **Protect-RE**, **MTU/DF**) driven strictly by the exact official [Juniper CLI Explorer](https://apps.juniper.net/cli-explorer/reference) configuration tree (including `inactive:`, `protect:`, `apply-groups`, and `interface-range`).

```mermaid
flowchart TD
    subgraph EntryChunk["Initial Entry Chunk (<= 48 kB gzip)"]
        App["App Shell + LeftRail + TopBar"]
        Canvas["TopologyCanvas (SVG + RSTP/LAG badges)"]
        Store["LabStore (Debounced Persist + Lazy Session Registry)"]
        CoreEval["Deterministic Evaluation Pipeline (L2 + OSPF + BGP + VRF)"]
    end

    subgraph LazyCLI["Lazy Chunk: chunk-junos-cli (<= 50 kB gzip)"]
        Compiler["Indexed Schema Trie Compiler"]
        Trees["Official CLI Explorer Trees (MX Router + EX ELS Switch)"]
        CLI["CLISession + LineEditor + Caret Errors + Virtual FS"]
        Loaders["load set/merge/override/replace/patch + wildcard"]
        Renderers["Official Junos Operational Renderers + XML/JSON"]
        RefModal["CLI Explorer Quick Reference Modal"]
    end

    subgraph LazyTerm["Lazy Chunk: XtermView (<= 90 kB gzip)"]
        Xterm["xterm.js + FitAddon"]
    end

    App --> Canvas
    App --> Store
    Store --> CoreEval
    Canvas -->|"Click Device (First Terminal Open)"| LazyCLI
    Canvas -->|"Click Device"| LazyTerm
    Xterm --> CLI
    CLI --> Compiler
    Compiler --> Trees
    CLI --> Loaders
    CLI --> Renderers
    CLI -->|"commit / rollback / reboot"| Store
    RefModal --> Compiler
```

---

## 2. Deterministic Simulation Pipeline (`evaluateTopology` v2)

To guarantee both **real-case accuracy** and **`< 25 ms` convergence on 50-node topologies**, `evaluateTopology()` executes an explicit 8-stage deterministic DAG with zero hidden global state and zero redundant BFS passes:

```mermaid
flowchart LR
    S1["1. Effective Config\n(apply-groups, inactive:,\ninterface-range)"] --> S2["2. Physical Links\n& LACP (aeX)\nBundling"]
    S2 --> S3["3. RSTP Election\n(Root, ROOT/DESG/\nALT-BLK)"]
    S3 --> S4["4. Cached L2\nBroadcast Domains\n(VLAN + 802.1Q ROAS)"]
    S4 --> S5["5. LLDP, MAC,\nARP & Direct/Local/\nStatic Routes"]
    S5 --> S6["6. OSPFv2\nAdjacency FSM +\nDijkstra SPF"]
    S6 --> S7["7. eBGP/iBGP\nFSM + Policy +\nBest-Path"]
    S7 --> S8["8. VRF/Default RIB\nMerge + Indexed\nLPM Prefix Table"]
```

### Why Each Stage Solves Both Realism & Performance

1. **Stage 1 — Effective Config Materialization (`configTree.ts`):**
   - Strips `inactive: true` subtrees so `deactivate` immediately disables any interface, route, OSPF neighbor, BGP peer, VLAN, or firewall term without deleting it.
   - Expands `apply-groups` (excluding `apply-groups-except`) and `interfaces interface-range` into a lightweight derived view cached per node config reference (`WeakMap<ConfigNode, EffectiveConfig>` — **0 ms** on unchanged nodes!).
2. **Stage 2 — Physical Links & LACP Bundling (`l2Solver.ts`):**
   - Evaluates physical link admin/oper state, resolves `ether-options`/`gigether-options 802.3ad aeX`, verifies matching `aeX` peer bundles, checks LACP mode compatibility (`active+active` or `active+passive` = Collecting/Distributing; `passive+passive` = Down), and enforces `minimum-links`.
3. **Stage 3 — Deterministic RSTP Election (`l2Solver.ts`):**
   - Builds the active switch-to-switch L2 graph (over physical ports & up `aeX` bundles), elects the global Root Bridge (lowest `bridge-priority`, tie-break deterministic switch MAC), runs shortest-path cost calculation to root, assigns `ROOT`, `DESG`, and `ALT` (`BLK`) port roles, and flags `ALT-BLK` ports so subsequent L2 forwarding never loops!
4. **Stage 4 — Shared L2 Broadcast-Domain Cache (`l2Solver.ts`):**
   - **Key v2 Performance Fix:** Replaces v1's O(N·E·V) per-interface BFS (`buildSwitchMacTable` + `buildArpTable`) with a **single-pass domain decomposition** per `(connected-component, vlanId)` respecting RSTP blocking ports, access/trunk/native VLANs, switch `irb.X`, AND router `vlan-tagging` `unit N vlan-id V` sub-interfaces!
   - Both MAC learning, ARP resolution, OSPF broadcast segment discovery, and `PacketTracer` L2 path lookup read from this precomputed domain index in **O(1) / O(domain-size)**.
5. **Stage 5 — LLDP, MAC, ARP & Base RIBs (`evaluator.ts`):**
   - Populates LLDP neighbors across directly linked `protocols lldp` interfaces.
   - Builds `Direct` (pref 0), `Local` (pref 0), `Static` (pref 5, including `qualified-next-hop` floating backups and iterative `resolve` next-hop resolution), and `Aggregate`/`Generate` routes per routing table (`inet.0`, `inet6.0`, `<instance>.inet.0`, `<instance>.inet6.0`).
6. **Stage 6 — OSPFv2 Control Plane (`ospfSolver.ts`):**
   - Discovers adjacent OSPF routers on shared L2 segments per `routing-instance` (default + VRFs).
   - Verifies real OSPF adjacency requirements: matching subnet, matching `area-id`, matching `hello-interval`/`dead-interval`, matching authentication (`simple-password`/`md5`), matching `stub` flag, non-`passive` on both sides. Records non-adjacent failure states (`Init` / `Down` + diagnostic reason) for `show ospf neighbor`!
   - Elects DR/BDR on broadcast segments (highest priority, tie-break highest Router-ID) unless `interface-type p2p`.
   - Runs a binary-heap Dijkstra SPF per area (cost = `max(1, floor(refBw / linkSpeed))` or explicit `metric`), synthesizes Type-3 ABR summaries across areas, applies `protocols ospf export` policies for Type-5 external routes (pref `150`), and installs intra/inter-area routes (pref `10`).
7. **Stage 7 — eBGP / iBGP Control Plane (`bgpSolver.ts`):**
   - Evaluates configured neighbors per `routing-instance`. Verifies reachability via active RIB (connected subnet for eBGP unless `multihop`, L3 route for iBGP/multihop), matching `peer-as` ↔ peer's `autonomous-system`/`local-as`, matching `local-address`, and not `shutdown`. Reports real FSM states (`Idle`, `Connect`, `Active`, `Established`).
   - Runs bounded fixed-point route exchange (capped at `max(8, N)` rounds, breaking immediately once converged — typically 2–3 rounds!):
     - Enforces `AS-path` loop prevention (drops inbound routes containing local ASN).
     - Enforces iBGP split-horizon (does not re-advertise iBGP-learned routes to other iBGP peers unless route-reflector).
     - Applies `export` and `import` policies (`local-preference`, `metric`, `as-path-prepend`, `next-hop self`, `community`, `accept`/`reject`).
     - Selects best path per prefix using official Juniper BGP tie-breakers (Highest Local-Pref → Shortest AS-Path → Origin → Lowest MED → eBGP over iBGP → Lowest IGP next-hop cost → Lowest Router-ID) and installs active `BGP` routes (pref `170`) with resolved next-hop!
8. **Stage 8 — Final RIB Merge, Forwarding Policy & Indexed LPM (`evaluator.ts`):**
   - Applies `routing-options forwarding-table export` policies, sorts routes by prefix & preference (lowest preference wins; ECMP metadata preserved), and builds pre-sorted numeric prefix lookup tables for O(log R) / fast LPM in `packetTracer.ts`.

---

## 3. Major Components & Dependencies

| Component | Path | Responsibility | Depends On |
| --- | --- | --- | --- |
| **Schema Compiler & Trie** | `src/schema/schemaCompiler.ts`, `src/schema/trees/*.ts` | Compact DSL for official Juniper CLI Explorer hierarchies (MX router + EX ELS switch); compiles lazy `Map`-indexed trie & metadata (`cardinality`, `syntaxKind`, `cliExplorerPath`) | `types.ts`, `commandTypes.ts` |
| **Enhanced Config Tree** | `src/engine/configTree.ts`, `src/engine/configLoaders.ts` | Schema-driven curly/set/XML/JSON/inheritance formatters, `inactive`/`protect`/`copy`/`insert`, `apply-groups`, bracket `[ ... ]`, `load set/merge/override/replace/patch`, `wildcard range` | `types.ts`, `schemaCompiler.ts` |
| **L2 Protocol Solver** | `src/engine/l2Solver.ts` | LACP (`aeX`) bundling, deterministic RSTP election & loop blocking, shared L2 broadcast-domain cache (with 802.1Q ROAS), LLDP neighbor discovery, `switch-options` MAC limits | `types.ts`, `configTree.ts` |
| **OSPFv2 Solver** | `src/engine/ospfSolver.ts` | OSPF adjacency validation, DR/BDR election, per-area Dijkstra SPF, ABR summaries, external policy export, LSDB summary | `types.ts`, `l2Solver.ts`, `policyEngine.ts` |
| **BGP Solver** | `src/engine/bgpSolver.ts` | eBGP/iBGP FSM, bounded route exchange, AS-path loop detection, iBGP split-horizon, Juniper best-path selection, Adj-RIB-In / Adj-RIB-Out tracking | `types.ts`, `policyEngine.ts`, `ipMath.ts` |
| **Enhanced Policy & Firewall** | `src/engine/policyEngine.ts` | `prefix-list`, `as-path`, `community`, `next term/policy`, route attribute mutations, `test policy`, L2/L3 firewall filters + `tcp-established` + `icmp-type` | `types.ts`, `configTree.ts`, `ipMath.ts` |
| **Enhanced Packet Tracer** | `src/engine/packetTracer.ts` | Head-index BFS (zero `shift()`), 802.1Q ROAS tag checking, RSTP blocked-port enforcement, VRF routing-instance context, strict/loose uRPF, `lo0` Protect-RE, MTU/DF fragmentation | `evaluator.ts`, `policyEngine.ts` |
| **Official CLI Session & Renderers** | `src/engine/cliSession.ts`, `src/engine/renderers.ts`, `src/engine/pipes.ts`, `src/engine/lineEditor.ts` | Full official config/op commands, caret errors, Spacebar completion, multi-line paste mode, virtual FS (`file *`, `\| save`), `help apropos`, authentic show renderers | `schema/`, `configLoaders.ts`, `commitManager.ts` |
| **Lazy Store & Loader** | `src/store/labStore.ts`, `src/store/cliLoader.ts` | Dynamic chunk import for CLI engine, lazy per-node `CLISession` instantiation, 250ms debounced candidate persistence | `src/engine/*` |
| **UI Enhancements** | `src/components/TopologyCanvas.tsx`, `NodeInspector.tsx`, `CliReferenceModal.tsx` | RSTP `BLK` & LAG `aeX` link badges, live protocol summary in Inspector, lazy searchable CLI Explorer Reference modal | `src/store/*` |

---

## 4. Implementation Order (6 Sprints — Sequential vs. Parallel)

```mermaid
flowchart TD
    S1["Sprint 1 (V2-01..V2-03)\nPerf Foundation, Schema Trie,\nLazy CLI Split & ConfigTree Core"]
    S2["Sprint 2 (V2-04..V2-06)\nOfficial CLI Mechanics, load Modes,\nVirtual FS, Pipes & System/Chassis"]
    S3["Sprint 3 (V2-07..V2-10)\nFull CLI Explorer Trees + EX ELS\nLACP, RSTP, L2 Cache, ROAS & LLDP"]
    S4["Sprint 4 (V2-11..V2-14)\nEnhanced Policy, OSPFv2 SPF,\neBGP/iBGP & Routing-Instances (VRF)"]
    S5["Sprint 5 (V2-15..V2-16)\nuRPF, Protect-RE lo0, MTU/DF\n& Enhanced Firewall Filters"]
    S6["Sprint 6 (V2-17..V2-20)\nLabs 6–11, Canvas Badges, Ref Modal,\n50-Node Perf Guard & E2E CWV Audit"]

    S1 --> S2
    S1 --> S3
    S3 --> S4
    S2 --> S5
    S4 --> S5
    S5 --> S6
```

- **Sprint 1 (Sequential — Must Land First):** Establishes the performance architecture (indexed schema trie, lazy CLI bundle split, debounced persistence, schema-driven `configTree` with `inactive`/`protect`/`apply-groups`) so all subsequent sprints build on fast primitives and never regress the bundle budget.
- **Sprint 2 & Sprint 3 (Parallelizable after Sprint 1):**
  - *Stream A (Sprint 2):* CLI mechanics (`deactivate`, `protect`, `copy`, `insert`, `load`, `wildcard`, virtual FS, extended pipes, caret errors, system/chassis ops).
  - *Stream B (Sprint 3):* Full modular official CLI Explorer trees + L2 protocols (`l2Solver.ts`: LACP, RSTP, shared L2 domain cache, ROAS `vlan-tagging`, LLDP).
- **Sprint 4 (Sequential after Sprint 3):** Enhanced `policyEngine` → `ospfSolver` → `bgpSolver` → `routing-instances` (VRF) & recursive/floating static routes.
- **Sprint 5 (Merges Sprint 2 & Sprint 4):** Data-plane security & forwarding realism (`rpf-check`, `lo0` Protect-RE, MTU/DF, enhanced firewall terms, `show ipv6 neighbors`).
- **Sprint 6 (Final Integration, Real-Case Labs & Perf Gates):** 6 real-case presets (`Labs 6–11`) + grader assertions → canvas badges & lazy CLI Reference modal → 50-node full-protocol scale & bundle budget regression suite → Playwright E2E + Chromium CWV audit.

---

## 5. Verification Checkpoints (Sprint Gates)

| Gate | Required Proof Before Advancing |
| --- | --- |
| **Gate 1 (End of Sprint 1)** | `npm run build` proves entry `index-*.js` **<= 48 kB gzip** (smaller than v1's `54.76 kB`!); `configTree` tests verify `inactive:`, `protect:`, `copy`, `insert`, `apply-groups`, bracket `[ ... ]`, XML/JSON; all 83 v1 tests still green. |
| **Gate 2 (End of Sprint 2)** | Headless `CLISession` tests verify multi-line `load set/merge/override/replace/patch terminal`, `wildcard range`, `file list/show` + `\| save`, `\| find/trim/display xml/json`, Spacebar completion, caret error pointer, and `request system reboot/zeroize`. |
| **Gate 3 (End of Sprint 3)** | Multi-switch integration tests prove LACP `ae0` fails over when 1 of 2 links is disabled (and drops when `minimum-links 2` violated), 3-switch triangle RSTP elects Root Bridge and blocks alternate port (unblocking on link cut), ROAS `vlan-tagging` routes inter-VLAN traffic, and `show lldp neighbors` populates accurately. |
| **Gate 4 (End of Sprint 4)** | Multi-router integration tests prove multi-area OSPFv2 adjacency checks + SPF route installation, eBGP/iBGP peering + `local-preference`/`as-path-prepend`/`next-hop self` selection, and two VRFs (`routing-instances`) with overlapping `10.0.0.0/24` subnets stay 100% isolated. |
| **Gate 5 (End of Sprint 5)** | PacketTracer tests prove asymmetric traffic drops on strict `rpf-check` and passes on `mode loose`, `lo0.0` input filter blocks ICMP to any local router IP (Protect-RE), and `ping size 1500 do-not-fragment` fails across a `mtu 1400` link. |
| **Gate 6 (End of Sprint 6 — v2 Done)** | All 11 labs (Labs 1–5 + Labs 6–11) pass deterministic grader; 50-node full-protocol topology initializes `< 500 ms` and commits `< 50 ms`; `Tab`/`?` `< 0.5 ms` p95; entry JS `<= 48 kB` gzip; `CLS = 0.00`; all 5 CI gates (`typecheck`, `lint`, `test:coverage`, `build`, `test:e2e`) exit `0`. |

---

## 6. Risks & Mitigations

| Risk | Likelihood | Impact | Mitigation |
| --- | --- | --- | --- |
| **Expanded CLI Explorer schema bloats initial JS bundle** | High | High | Split `src/schema/trees/*` + `CLISession` + `CliReferenceModal` into lazy `chunk-junos-cli` via Vite manual chunks & dynamic `import()`; enforce automated gzip budget check in Sprint 1 and Sprint 6. |
| **BGP oscillation / infinite convergence loop in bad user policies** | Medium | High | Cap BGP convergence loop at `max(8, nodeCount)` rounds with deterministic tie-breaking and `AS-path` loop rejection; flag unconverged warning rather than hanging the browser main thread. |
| **RSTP + LACP + ROAS + VRF interaction edge cases** | Medium | High | Strict unidirectional 8-stage pipeline with isolated unit tests per stage (`l2Solver`, `ospfSolver`, `bgpSolver`) + `realCaseScenarios.test.ts` covering combined topologies (e.g., VRF over ROAS over LACP over RSTP). |
| **Breaking existing v1 labs or `localStorage` saves** | Low | High | Keep `schemaVersion: 1` with purely optional additive fields; run all 83 v1 tests & existing Playwright E2E suite at every sprint checkpoint. |
| **Lazy CLI loading adds noticeable pause on first terminal click** | Low | Medium | Preload `chunk-junos-cli` on `requestIdleCallback` (after initial canvas paint) and on pointer hover over any device node so terminal click feels instantaneous (`< 20 ms`). |
| **Schema divergence between `junosSchema` and `configTree` formatting** | Medium | Medium | Derive `STATEMENT_KEYWORDS`, `NAMED_BLOCK_KEYWORDS`, and `SINGLE_VALUE_PATTERNS` directly from compiled schema node metadata (`syntaxKind`, `cardinality`) in Sprint 1 (`V2-01` & `V2-03`). |
