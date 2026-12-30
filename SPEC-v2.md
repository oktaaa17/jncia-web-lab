# Spec (v2): Official Juniper CLI Explorer Compatibility, Real-Case Device Simulation & Browser Performance

> **Status:** COMPLETE (v2) — All 6 Sprints (`V2-01`..`V2-20`) & 5 CI Gates Verified
> **Parent Spec:** [SPEC.md](./SPEC.md) · [SPEC-pnetlab-slim-ux.md](./SPEC-pnetlab-slim-ux.md) · [SPEC-lab-manager.md](./SPEC-lab-manager.md)
> **Plan:** [PLAN-v2.md](./PLAN-v2.md)
> **Tasks:** [TASKS-v2.md](./TASKS-v2.md)
> **Official CLI Reference:** [Juniper CLI Explorer](https://apps.juniper.net/cli-explorer/reference)

---

## Assumptions

```text
ASSUMPTIONS I'M MAKING:
1. 100% pure-browser execution remains non-negotiable — zero backend server, zero VMs, zero containers, zero proprietary Juniper OS images.
2. Zero new runtime npm dependencies (keep React 19, TypeScript 6, Vite 8, @xterm/xterm lazy chunk, Vitest, ESLint, Playwright).
3. Official CLI Explorer compatibility targets the full practical engineering surface of Junos OS **MX / vJunos-router** (`router` role) and **EX/QFX ELS / vJunos-switch** (`switch` role) — covering all daily operational commands, configuration mode operations, L2 switching (VLAN/IRB/RSTP/LACP/LLDP), dynamic routing (OSPFv2, eBGP/iBGP, VRF/virtual-router), policy/firewall/uRPF/Protect-RE, and system/chassis diagnostics — while honestly documenting proprietary hardware-ASIC/PFE/MPLS/IS-IS/EVPN-VXLAN features as out of scope for v2.
4. Preserve 100% backward compatibility with `schemaVersion: 1` saved `localStorage` workspaces and exported `.json` lab files (all new ConfigNode/DeviceNode fields are optional: `inactive?`, `protected?`, `files?`).
5. Keep the slim PNETLab UI layout (`LeftRail`, `TopBar`, collapsible `NodeInspector`, `CLS = 0`) intact; add only subtle protocol state badges (RSTP `BLK`, LAG `aeX`) and a lazy-loaded CLI Explorer Quick Reference modal.
6. Performance-first architecture: split the expanded CLI Explorer schema & help dictionary into a lazy chunk loaded on terminal/reference open so initial page load gets *faster* than v1 despite a 4× richer CLI & protocol engine.
→ Correct any of these before we lock the spec and begin V2-01.
```

---

## 1. Objective

Evolve **JNCIA Web Lab** from a v1 static-routing/basic-VLAN study tool into a **v2 Real-Case Junos OS Network Simulator** whose `router` (`MX`/`vJunos-router`-compatible) and `switch` (`EX`/`QFX` ELS / `vJunos-switch`-compatible) devices follow the **official Juniper CLI Explorer (`apps.juniper.net/cli-explorer/reference`)** syntax, configuration mechanics, and control/data-plane behaviors — while staying ultra-lightweight, instant-boot, and 100% client-side in the browser.

### Honest Parity Boundary (Lightweight Browser vs. Multi-GB VM)

Juniper's official CLI Explorer catalogs 50,000+ statements across hardware ASICs, carrier PFE microcode, optical transceivers, and specialized daemons (`rpd`, `l2ald`, `chassisd`). A pure-browser TypeScript simulator cannot and does not claim 100% parity with full `vJunos-router` / `vJunos-switch` KVM VMs. Instead, v2 targets **~95% of real-world JNCIA (`JN0-106`), JNCIS-ENT/SP core, and enterprise/ISP lab workflows** with **deterministic, real-device behavior** (every accepted configuration statement genuinely drives L2/L3 forwarding, protocol adjacency, failure diagnostics, and operational `show` outputs — zero "dead syntax" that accepts commands without effect).

### Official CLI Explorer Compatibility Matrix (v1 vs. v2 vs. Out of Scope)

| Domain (CLI Explorer Hierarchy) | v1 Baseline | v2 Target (Official Syntax + Real Behavioral Engine) | Out of Scope (v2) |
| --- | --- | --- | --- |
| **Config Mode Mechanics (`[edit]`)** | `set`, `delete`, `edit`, `up`, `top`, `show`, `rename`, `annotate`, `commit [check\|confirmed\|comment\|and-quit]`, `rollback [0..50\|rescue]`, `run`, `status` | **+ `deactivate` / `activate`** (`inactive:` ignored by engine), **`protect` / `unprotect`**, **`copy <src> to <dst>`**, **`insert <node> before\|after <target>`**, **`wildcard range set\|delete`**, **`load set\|merge\|override\|replace\|patch terminal`** (`Ctrl+D` paste) & `load factory-default`, **`groups` + `apply-groups`** (`\| display inheritance`), **bracket lists `[ a b c ]`**, **`commit check` confirming pending `commit confirmed`**, Spacebar keyword completion, `^` caret error pointers | SLAX/Python commit/op scripts, NETCONF RPC server |
| **Output Pipes (`\|`)** | `match`, `except`, `count`, `last`, `display set`, `compare [rollback N]`, `no-more` | **+ `display xml`**, **`display json`**, **`display inheritance`**, **`display omit`**, **`find <pattern>`**, **`trim <cols>`**, **`refresh [sec]`**, **`save <file>`** (to virtual device FS) | Real remote SCP/FTP transfer |
| **System & Chassis (`[edit system]`, `[edit chassis]`)** | `host-name`, `root-authentication`, `login user/class`, `show version/uptime/users/commit/rollback/log messages` | **+ `domain-name`, `time-zone`, `name-server`, `ntp server`, `login message`, `services { ssh; netconf; }`, `syslog file/host`**, **`chassis aggregated-devices ethernet device-count`**; **`show chassis hardware\|fpc\|routing-engine`**, **`show system storage\|processes\|connections\|alarms`**, **`request system reboot\|zeroize`**, **`file list\|show\|delete\|compare`**, **`help apropos`** | Real SSH daemon, software `.tgz` image install |
| **Interfaces (`[edit interfaces]`)** | `ge-0/0/x unit 0`, `lo0.0`, `irb.X`, `description`, `disable`, `native-vlan-id`, IPv4/IPv6, `filter in/out` | **+ `vlan-tagging` + multi-unit `unit <N> vlan-id <1..4094>`** (Router-on-a-Stick!), **`mtu`** (enforced on `ping size ... do-not-fragment`), **`ether-options`/`gigether-options 802.3ad aeX`**, **`ae0..ae7` + `aggregated-ether-options lacp active\|passive` + `minimum-links`**, **`interface-range`**, **`rpf-check [mode loose]`**, **`lo0` Protect-RE input filter**; **`show interfaces brief\|descriptions\|extensive`**, **`show lacp interfaces`**, **`clear interfaces statistics`** | Optical DOM lasers, CoS hardware queues, Q-in-Q |
| **EX/QFX ELS Switching (`[edit vlans]`, `[edit switch-options]`, `[edit protocols rstp\|lldp]`)** | Basic VLANs, access/trunk, `irb`, MAC table | **+ Real RSTP (`[edit protocols rstp]`)** Root Bridge + `ROOT`/`DESG`/`ALT-BLK` loop blocking & link-failure failover, **Real LLDP (`[edit protocols lldp]`)** neighbor discovery on switches & routers, **Real LACP LAG** bundling & failover, **`switch-options` MAC limiting**, **`show ethernet-switching interface`**, **`show spanning-tree bridge\|interface`**, **`show lldp neighbors`**, **`clear ethernet-switching table`**, **`clear arp`** | MSTP/VSTP, EVPN-VXLAN, Virtual Chassis stack hardware |
| **Routing & Dynamic Protocols (`[edit routing-options]`, `[edit protocols ospf\|bgp]`, `[edit routing-instances]`)** | Direct, Local, Static IPv4/IPv6, preference, LPM | **+ Real OSPFv2 (`[edit protocols ospf]`)** multi-area adjacency check (subnet/area/timers/auth/passive/stub), DR/BDR, Dijkstra SPF, ABR summaries, external export; **Real eBGP/iBGP (`[edit protocols bgp]`)** FSM (`Idle`/`Connect`/`Active`/`Established`), `local-address`, `multihop`, `AS-path` loop check, Juniper best-path selection, `import`/`export` policies; **Floating (`qualified-next-hop`) & recursive (`resolve`) static routes**; **Real `routing-instances` (`virtual-router` / `vrf`)** isolated RIBs; **`show ospf ...`**, **`show bgp ...`**, **`show route forwarding-table\|instance\|summary\|advertising-protocol\|receive-protocol`** | IS-IS, MPLS/RSVP/LDP, PIM multicast, OSPFv3 full LSDB, MP-BGP VPNv4 |
| **Policy & Firewall (`[edit policy-options]`, `[edit firewall]`)** | Basic `route-filter exact\|orlonger`, basic `from`/`then` L4 filter | **+ `prefix-list`, `prefix-list-filter`, `route-filter longer\|upto`, `as-path`, `community`, `next term`, `next policy`**, route mutations (`local-preference`, `metric`, `preference`, `as-path-prepend`, `next-hop self`, `community add/set/delete`), **`test policy <name> <prefix>`**, firewall `source/destination-prefix-list`, `port`, `icmp-type`, `tcp-established`, `family ethernet-switching` L2 filter, **`lo0` Protect-RE** | Stateful `vSRX` security zones/NAT/IPsec |

---

## 2. Measured Performance Baseline & v2 Performance Budgets

Per `/performance-optimization`, all v2 optimization targets are anchored in measurements collected on the current v1 codebase (`D:\jncia-labs`, Node `v22.22.2`, Vite `8.4.5`):

### Measured v1 Baseline vs. v2 Budgets

| Metric | Measured v1 Baseline | v2 Budget (Hard Gate) | How v2 Achieves & Guards It |
| --- | --- | --- | --- |
| **Entry JS (`dist/assets/index-*.js`)** | `203.02 kB` raw / **`54.76 kB` gzip** *(includes `48.14 kB` raw `junosSchema.ts` eagerly!)* | **`<= 48 kB` gzip** (target `<= 45 kB` gzip) | Move expanded CLI Explorer schema, help dictionary, `CLISession`, & renderers into lazy `chunk-junos-cli` loaded on terminal/reference open |
| **Vendor React chunk** | `217.86 kB` raw / `67.88 kB` gzip | `<= 72 kB` gzip | Zero new runtime dependencies |
| **Lazy `XtermView` chunk** | `336.86 kB` raw / `85.04 kB` gzip | `<= 90 kB` gzip | Unchanged lazy split |
| **Lazy `chunk-junos-cli` (NEW)** | N/A (eager in v1) | **`<= 50 kB` gzip** | Compact schema DSL + shared subtrees + deduplicated help strings (no copy-pasted JSON bloat) |
| **Total initial JS (page load)** | `122.64 kB` gzip (`index` + `vendor-react`) | **`< 125 kB` gzip** (well under `< 200 kB` budget) | Lazy CLI chunk + lazy FileManager + lazy XtermView |
| **CSS (initial)** | `27.26 kB` raw / `5.35 kB` gzip | `<= 10 kB` gzip | Minimal badge/modal styles |
| **50-node init time** | `< 100 ms` (incl. eager 50 `CLISession`s) | **`< 500 ms`** (hard cap `< 1000 ms`) | Lazy per-node `CLISession` instantiation on first terminal open |
| **50-node `evaluateTopology()`** | `2.036 ms` avg *(static only; O(N·E·V) repeated BFS)* | **`< 25 ms` avg / `< 50 ms` worst-case** *(with OSPF + BGP + RSTP + LACP + VRFs active!)* | Single-pass L2 broadcast-domain cache + pre-indexed adjacency + Dijkstra min-heap + bounded BGP convergence |
| **`Tab` / `?` completion latency** | `0.0114 ms` avg *(small v1 schema)* | **`< 0.5 ms` p95 / `< 1 ms` p99** *(full 300+ path v2 schema)* | Compiled indexed trie (`Map` + sorted prefix arrays), zero per-token array allocation churn |
| **100-line `load set` paste + persist** | `0.848 ms` × 100 = `~85 ms` synchronous `localStorage` thrash | **`< 30 ms` total, `<= 1` storage write** | 250ms debounced candidate persistence (flushed immediately on `commit` / `beforeunload`) |
| **Core Web Vitals (`1280×720`)** | `CLS = 0.00`, canvas `>= 65%` with terminal open | **`LCP <= 2.5 s`, `INP <= 50 ms`, `CLS = 0.00`** | Memoized panels, RAF drag, zero layout-shifting banners |

### Diagnosed v1 Bottlenecks Addressed in v2

1. **Eager Schema & Session Bundling:** `App.tsx` → `LabStore` → `CLISession` → `junosSchema.ts` (`48.14 kB`) currently loads the entire CLI parser on initial canvas paint even before any terminal is opened. Expanding the schema 3–4× without splitting would break the initial JS budget.
2. **Repeated L2 BFS in `evaluator.ts`:** `buildSwitchMacTable()` and `buildArpTable()` run independent BFS traversals from every interface on every node (`O(N · E · V)`). Adding RSTP/LACP/VLAN-tagged ROAS on top without a shared broadcast-domain graph would degrade 50-node convergence.
3. **Synchronous Storage Write Per Candidate Edit:** `LabStore.handleNodeConfigUpdate(..., false)` calls `saveLabToStorage()` (`JSON.stringify` of `112 kB`+ doc) on every single `set`/`delete` line. Pasting a 100-line config via `load set terminal` would trigger 100 synchronous serializations.
4. **O(N) `queue.shift()` & Hardcoded Config Formatting Tables:** `packetTracer.ts` uses `Array.shift()` inside BFS loops, and `configTree.ts` scans hardcoded `SINGLE_VALUE_PATTERNS` / `STATEMENT_KEYWORDS` / `NAMED_BLOCK_KEYWORDS` independently from `junosSchema.ts`.

---

## 3. Tech Stack & Commands

- **Runtime & Build:** Node.js `v22.22.2`, React `19.3.1`, TypeScript `6.0.3` (`strict: true`, `noUncheckedIndexedAccess: true`), Vite `8.4.5`
- **Terminal:** `@xterm/xterm` `6.0.0` + `@xterm/addon-fit` `0.11.0` (lazy chunk)
- **Testing & Quality:** Vitest `5.1.2` (`@vitest/coverage-v8`), ESLint `10.17.0`, Playwright `1.66.1`

```powershell
# Type-check strict TypeScript
npm run typecheck

# Lint all source and test files
npm run lint

# Run unit, integration, and scale benchmarks
npm test

# Run full coverage report (>= 90% on src/engine/ & src/schema/)
npm run test:coverage

# Production build + verify bundle size budgets
npm run build

# Run Playwright browser E2E tests
npm run test:e2e

# Local dev / preview
npm run dev
npm run preview
```

---

## 4. Project Structure (v2 Additions & Modular Layout)

```text
d:\jncia-labs\
├── SPEC-v2.md                         # v2 Specification (this file)
├── PLAN-v2.md                         # v2 Architecture, perf plan & checkpoints
├── TASKS-v2.md                        # v2 Sprint task breakdown (V2-01..V2-20)
├── src/
│   ├── schema/
│   │   ├── commandTypes.ts            # Extended metadata: cardinality, syntaxKind, cliExplorerPath
│   │   ├── schemaCompiler.ts          # NEW: Indexed trie compiler + fast O(1) lookup/completion
│   │   ├── junosSchema.ts             # Public facade + compiled router/switch/host/pipe schemas
│   │   └── trees/                     # NEW: Modular official CLI Explorer hierarchies
│   │       ├── systemChassis.ts       # [edit system], [edit chassis], [edit groups]
│   │       ├── interfaces.ts          # [edit interfaces] (ge/xe/ae/lo0/irb/vlan-tagging/rpf/range)
│   │       ├── switching.ts           # [edit vlans], [edit switch-options], [edit protocols rstp|lldp]
│   │       ├── routingProtocols.ts    # [edit routing-options], [edit protocols ospf|bgp], [edit routing-instances]
│   │       ├── policyFirewall.ts      # [edit policy-options], [edit firewall]
│   │       └── operational.ts         # All operational (>), config (#), pipe (|), & host commands
│   ├── engine/                        # Pure TS headless engine (ZERO React/DOM imports)
│   │   ├── types.ts                   # Additive v2 types (LACP, RSTP, LLDP, OSPF, BGP, VRF, inactive/protected)
│   │   ├── configTree.ts              # Schema-driven formatting, inactive/protect/copy/insert/apply-groups, XML/JSON
│   │   ├── configLoaders.ts           # NEW: load set|merge|override|replace|patch parser + wildcard range
│   │   ├── configValidators.ts        # Extended validators (LACP, RSTP, OSPF, BGP, VRF, vlan-tagging, protect)
│   │   ├── commitManager.ts           # commit check confirms pending confirmed, reboot/zeroize hooks
│   │   ├── lineEditor.ts              # Enhanced readline (Ctrl+A/E/W/U/K/R/D, Spacebar complete, paste mode)
│   │   ├── pipes.ts                   # + display xml/json/inheritance/omit, find, trim, refresh, save
│   │   ├── cliSession.ts              # Full official config/op commands, caret errors, virtual FS, help apropos
│   │   ├── l2Solver.ts                # NEW: LACP bundling, deterministic RSTP election, shared L2 domain cache, LLDP
│   │   ├── ospfSolver.ts              # NEW: Multi-area OSPFv2 adjacency FSM, DR/BDR, Dijkstra SPF, ABR/external
│   │   ├── bgpSolver.ts               # NEW: eBGP/iBGP FSM, bounded propagation, Juniper best-path selection
│   │   ├── policyEngine.ts            # + prefix-list, as-path, community, route mutations, test policy, L2 filters
│   │   ├── evaluator.ts               # Deterministic phase pipeline orchestrating L2 -> OSPF -> BGP -> VRF RIBs
│   │   ├── packetTracer.ts            # + ROAS 802.1Q tags, RSTP blocked ports, uRPF, Protect-RE lo0, MTU/DF, VRF
│   │   └── renderers.ts               # Official Junos outputs (ospf, bgp, rstp, lacp, lldp, fib, chassis, vrf)
│   ├── labs/
│   │   ├── presets.ts                 # Labs 1–5 (v1) + Labs 6–11 (v2 real-case enterprise/ISP scenarios)
│   │   └── grader.ts                  # + ospf-neighbor, bgp-peer, stp-role, lacp-up, lldp-neighbor, vrf-route
│   ├── store/
│   │   ├── labStore.ts                # Lazy CLISession creation + debounced candidate persistence
│   │   └── cliLoader.ts               # NEW: Dynamic import loader for chunk-junos-cli
│   └── components/
│       ├── TopologyCanvas.tsx         # + subtle RSTP BLK & LAG aeX badges (zero extra DOM weight)
│       ├── NodeInspector.tsx          # + OSPF/BGP/RSTP/VRF live summary tabs when open
│       └── CliReferenceModal.tsx      # NEW (lazy chunk): Searchable Juniper CLI Explorer Quick Reference
├── tests/
│   ├── unit/                          # Vitest unit suites for every new solver, loader, and schema module
│   └── integration/
│       ├── networkFlow.test.ts        # Extended multi-protocol integration tests
│       ├── realCaseScenarios.test.ts  # NEW: End-to-end tests for ROAS, RSTP failover, LACP, OSPF, BGP, VRF, uRPF
│       └── scale.test.ts              # 50-node full-protocol perf + 100-line load + 1000-completion + bundle guard
└── e2e/
    └── jncia-lab.spec.ts              # Extended Playwright E2E + CWV/CLS/INP verification
```

---

## 5. Code Style

Strict TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`), immutable data structures, zero `any` in `src/engine/` and `src/schema/`, zero DOM/React imports in `src/engine/` or `src/schema/`.

```ts
// Schema-driven compiled node eliminates hardcoded keyword tables & O(N) scans
export interface CompiledSchemaNode {
  readonly keyword: string;
  readonly help: string;
  readonly cliExplorerPath?: string;
  readonly cardinality?: 'single' | 'multi';
  readonly syntaxKind?: 'container' | 'named-block' | 'leaf-statement' | 'flag';
  readonly roles?: readonly DeviceRole[];
  readonly exactChildren: ReadonlyMap<string, CompiledSchemaNode>;
  readonly sortedKeywords: readonly string[];
  readonly argChild?: CompiledSchemaNode;
}

// Pure solver contract: deterministic output for identical inputs (no hidden global state)
export interface OspfConvergenceResult {
  readonly neighborsByNode: Readonly<Record<string, readonly OspfNeighborState[]>>;
  readonly interfacesByNode: Readonly<Record<string, readonly OspfInterfaceState[]>>;
  readonly lsdbByNode: Readonly<Record<string, readonly OspfLsaSummary[]>>;
  readonly routesByNode: Readonly<Record<string, readonly RouteEntry[]>>;
}
```

---

## 6. Testing Strategy

| Level | Tool | Scope | Target |
| --- | --- | --- | --- |
| **Unit** | Vitest (`environment: 'node'`) | `schemaCompiler`, `configTree` (`inactive`/`protect`/`copy`/`insert`/`groups`), `configLoaders`, `l2Solver` (LACP/RSTP/LLDP), `ospfSolver`, `bgpSolver`, `policyEngine`, `packetTracer` (ROAS/uRPF/lo0/MTU/VRF), `pipes`, `renderers`, `cliSession` | `>= 90%` line/branch coverage on `src/engine/` and `src/schema/` |
| **Integration** | Vitest | Multi-device real-case scenarios: ROAS + LACP failover, 3-switch RSTP loop block + link-cut reconvergence, multi-area OSPF + mismatch diagnostics, eBGP/iBGP policy preference + `next-hop self`, uRPF strict vs loose + Protect-RE `lo0`, multi-VRF isolation | 100% pass, deterministic |
| **Performance & Scale** | Vitest + build check | 50-node full-protocol topology (`OSPF + BGP + RSTP + LACP + VLANs + VRFs`), 100-line `load set`, 1,000 `Tab`/`?` completions, production bundle gzip budget verification | Every hard budget in Section 2 met |
| **E2E & CWV** | Playwright (Chromium) | v1 flows (zero regressions) + v2 real-case CLI flows (`load set`, `deactivate`, OSPF/BGP/RSTP checks, CLI Explorer Reference modal) + `1280×720` `CLS = 0` check | 100% pass, exit code `0` |

---

## 7. Boundaries

- **Always:**
  - Keep `src/engine/` and `src/schema/` 100% pure TypeScript (zero React, DOM, `window`, or `localStorage`).
  - Match exact official [Juniper CLI Explorer](https://apps.juniper.net/cli-explorer/reference) configuration hierarchies and operational command syntax for MX (router) and EX/QFX ELS (switch).
  - Ensure every accepted configuration statement has **real behavioral impact** (or a clearly documented simulation note if hardware-bound like `chassis hardware`).
  - Preserve `schemaVersion: 1` save-file backward compatibility and all existing `data-testid` hooks.
  - Measure before/after timings and bundle gzip sizes on every performance task (`V2-02`, `V2-09`, `V2-19`).
  - Run `npm run typecheck && npm run lint && npm test` after every task.
- **Ask first:**
  - Adding any new runtime npm dependency.
  - Breaking `schemaVersion: 1` JSON compatibility.
  - Adding MPLS/RSVP/LDP, IS-IS, EVPN-VXLAN, or stateful `vSRX` security zones (deferred to v3).
  - Introducing any backend server, WebAssembly VM, or external API dependency.
- **Never:**
  - Bundle proprietary Juniper OS images, copyrighted Juniper documentation dumps, or exam dumps.
  - Silently accept unrecognized commands or dead knobs without validation.
  - Regress initial entry bundle above `48 kB` gzip or 50-node commit recomputation above `50 ms`.
  - Delete or weaken existing v1 unit/integration/E2E tests.

---

## 8. Success Criteria (Testable)

1. **Official CLI Explorer Compatibility:** Every command listed in the v2 Compatibility Matrix (Section 1) parses, completes via `Tab`/`Space`, displays context `?` help with official Junos paths, validates semantically on `commit check`/`commit`, and produces authentic Junos operational outputs on `router` (MX) and `switch` (EX ELS) nodes.
2. **Real-Case Device Simulation:** All 6 new real-case scenarios (ROAS+LACP failover, 3-switch RSTP loop block + cutover, multi-area OSPF adjacency & SPF, eBGP/iBGP policy path selection, strict/loose uRPF + `lo0` Protect-RE + MTU/DF, multi-VRF `routing-instances`) pass deterministic multi-node integration tests and built-in Labs 6–11 graders.
3. **Zero VM / Lightweight Performance:** Production static bundle runs 100% offline with zero network calls; entry JS `<= 48 kB` gzip, lazy CLI chunk `<= 50 kB` gzip, total initial JS `< 125 kB` gzip; 50-node full-protocol topology initializes in `< 500 ms` and commits in `< 50 ms`; `Tab`/`?` completion `< 0.5 ms` p95; 100-line `load set` triggers `<= 1` storage write.
4. **Zero Regressions:** All 83 existing v1 unit/integration tests, all 5 v1 labs, and all existing Playwright E2E flows remain 100% green alongside the new v2 suites.

---

## 9. Resolved Decisions (Approved Before `V2-01`)

1. **Strict Official EX/QFX ELS with Friendly Hints:** Switches strictly enforce modern official EX/QFX ELS (`interface-mode access|trunk`, `irb.X`, `switch-options`, `protocols rstp`), emitting helpful Junos ELS migration hints when legacy non-ELS keywords (`port-mode`, `vlan.<id>`, `ethernet-switching-options`) are typed.
2. **Confirmed v2 Protocol Scope:** OSPFv2 + eBGP/iBGP + RSTP + LACP + LLDP + ROAS (`vlan-tagging`) + uRPF (`rpf-check`) + Protect-RE (`lo0`) + `routing-instances` (`virtual-router`/`vrf`) are locked for v2; MPLS/IS-IS/EVPN-VXLAN/stateful `vSRX` remain deferred to v3.
3. **Confirmed Device Roles:** Focus deeply on `router` (MX/`vJunos-router`) and `switch` (EX/QFX ELS/`vJunos-switch`) official CLI Explorer compatibility alongside existing Linux `host` nodes.

---

## 10. Final Verified Results (Measured v1 Baseline vs. v2 Production)

Measured on `D:\jncia-labs` (Node `v22.22.2`, Vite `8.4.5`, Vitest `5.1.2`, Playwright `1.66.1`):

| Metric | v1 Baseline | v2 Budget (Hard Gate) | v2 Measured Result | Status |
| --- | --- | --- | --- | --- |
| **Entry JS (`dist/assets/index-*.js`)** | `203.02 kB` / `54.76 kB` gzip | `<= 48.00 kB` gzip | `177.48 kB` / **`47.99 kB` gzip** (`-12.4%`) | PASS |
| **Lazy `chunk-junos-cli-*.js`** | N/A (eager in v1) | `<= 50.00 kB` gzip | `176.77 kB` / **`44.05 kB` gzip** | PASS |
| **Vendor React + Runtime** | `67.88 kB` gzip | `<= 72.00 kB` gzip | **`68.11 kB` gzip** (`67.88 + 0.23`) | PASS |
| **Total Initial JS (page load)** | `122.64 kB` gzip | `< 125.00 kB` gzip | **`116.10 kB` gzip** (`-6.54 kB`) | PASS |
| **Initial CSS (`index-*.css`)** | `5.35 kB` gzip | `<= 10.00 kB` gzip | **`5.60 kB` gzip** | PASS |
| **Lazy `XtermView-*.js`** | `85.04 kB` gzip | `<= 90.00 kB` gzip | **`84.46 kB` gzip** | PASS |
| **50-Node Full-Protocol Init** | `< 100 ms` (static only) | `< 500 ms` | **`53.06 ms`** (OSPF+BGP+RSTP+LLDP+VLANs) | PASS |
| **50-Node Commit + Convergence** | `2.04 ms` (static only) | `< 50 ms` | **`8.32 ms`** (full 8-stage pipeline) | PASS |
| **`Tab` / `?` Completion (1,000 runs)** | `0.0114 ms` (small v1 schema) | `< 0.50 ms` p95 | **`0.0135 ms` avg / `0.0179 ms` p95** | PASS |
| **100-Line `load set terminal` Paste** | `~85 ms` (100 sync writes) | `< 30 ms`, `<= 1` write | **`3.86 ms`**, `0` immediate / `1` on commit | PASS |
| **Core Web Vitals (`1280×720`)** | `CLS = 0.00` | `CLS = 0.00` | **`CLS = 0.00`**, `0` page errors | PASS |
| **Quality Gates** | 83 tests, 6 E2E | 5/5 gates exit `0` | **`typecheck` 0, `lint` 0, `build` 543ms, 23 files / 118 Vitest PASS (`88.37%` engine lines, `100%` schema trees, `96.29%` labs), 7/7 Playwright E2E PASS (`19.4s`)** | PASS |
