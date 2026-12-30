# Implementation Plan: JNCIA Web Lab

> **Status:** COMPLETE (v1) — Implemented and verified in `D:\jncia-labs`
> **Source of truth:** [SPEC.md](./SPEC.md)
> **Task breakdown:** [TASKS.md](./TASKS.md)

## 1. Architecture Overview

The application strictly separates the **headless simulation engine** (pure TypeScript, zero DOM/React dependencies) from the **browser UI layer** (canvas, terminal tabs, lab panel, persistence). This keeps CLI semantics, commit validation, switching/routing evaluation, and lab grading fast, deterministic, and easy to unit-test in Vitest.

```mermaid
flowchart TD
    subgraph UI["Browser UI Layer (React + TypeScript)"]
        Canvas["Topology Canvas (SVG/Drag-Drop)"]
        Term["Terminal Dock (xterm.js tabs)"]
        LabPanel["Lab Preset & Grader Panel"]
    end

    subgraph State["Client State & Persistence"]
        Store["App Store (in-memory state)"]
        Storage["localStorage + JSON Import/Export"]
    end

    subgraph Engine["Headless Simulation Engine (Pure TypeScript)"]
        CLI["CLI Session & Line Editor"]
        Schema["Declarative Command Schema"]
        Config["Config Tree (Candidate / Active / Rollback / Rescue)"]
        Solver["L2/L3 Topology Evaluator"]
        Tracer["Packet Path Tracer (ping / traceroute)"]
        Grader["Deterministic Lab Grader"]
    end

    Canvas --> Store
    Term --> CLI
    LabPanel --> Grader
    CLI --> Schema
    CLI --> Config
    CLI --> Tracer
    Config -->|"commit / rollback / apply"| Solver
    Store --> Storage
    Store --> Solver
    Solver --> Tracer
    Solver --> Grader
    Config --> Grader
```

### Runtime Flow on Key Actions

1. **Keystroke in `xterm.js`:** Passed to the active node's `CLISession` → handles editing, history, `?` context help, `Tab` completion against `CommandSchema`, and `Enter` dispatch.
2. **`set` / `delete` / `rename`:** Mutates only the node's `candidate` config tree inside the active edit path (`editPath`). Never alters forwarding state until `commit`.
3. **`commit` / `commit check` / `commit confirmed` / `rollback`:**
   - Runs schema + semantic validation (`root-authentication`, CIDR syntax, duplicate VLAN IDs, referenced policy/filter names, interface unit rules).
   - On success, pushes the prior `active` snapshot onto the rollback stack (depth `0..50`, UI exposes `0..5` minimum), promotes `candidate` to `active`, logs a simulated syslog message, and triggers `TopologyEvaluator.evaluate(topology)`.
   - `TopologyEvaluator` recomputes link up/down matching, VLAN/trunk forwarding + `irb` bindings, ARP/MAC tables, and `inet.0`/`inet6.0` routes (direct, local, static/default with preference and routing policy evaluation).
4. **`ping` / `traceroute`:** Uses `PacketTracer` to walk hop-by-hop through the latest `EvaluationResult`, evaluating L2 VLAN/trunk membership, L3 longest-prefix match, and stateless firewall filter terms (`input`/`output`) at every hop.

## 2. Major Components & Dependencies

| Component | Path | Responsibility | Depends On |
| --- | --- | --- | --- |
| **Domain Types & Topology Schema** | `src/engine/types.ts` | Canonical types for devices (`router`, `switch`, `host`), interfaces, links, `ConfigNode`, `EvaluationResult`, `LabPreset`, and save-file versioning | None |
| **Config Tree & Diff Engine** | `src/engine/configTree.ts` | Immutable hierarchical tree operations (`get`, `set`, `delete`, `rename`, `annotate`), curly-brace formatter, `display set` serializer, structural diff (`show \| compare`) | `types.ts` |
| **Commit & Validation Manager** | `src/engine/commitManager.ts` | Candidate/active/rollback/rescue lifecycle, `commit check`, `commit confirmed` timer hook, `configure private`/`exclusive` lock flags, semantic validators | `configTree.ts`, `schema/` |
| **Declarative Command Schema** | `src/schema/junosSchema.ts` | JSON/TS tree describing operational & config commands, arguments, help strings, device-role applicability (`router` vs `switch`), completion providers | `types.ts` |
| **CLI Session & Pipes** | `src/engine/cliSession.ts` | Operational (`>`) vs config (`#`) modes, `edit`/`up`/`top`/`exit`, `?` help, `Tab` completion, history, pipe filters (`\| match`, `\| except`, `\| count`, `\| last`, `\| display set`, `\| no-more`), Linux-style host CLI (`ip addr`, `ip link`, `ip route`, `arp -n`, `ping`, `traceroute`, `hostname`) | `schema/`, `commitManager.ts` |
| **L2/L3 Topology Evaluator** | `src/engine/evaluator.ts` | Link operational state, VLAN/access/trunk & `irb` tables, MAC/ARP learning, `inet.0`/`inet6.0` construction, longest-prefix match, route preference | `types.ts`, `configTree.ts` |
| **Policy & Firewall Evaluator** | `src/engine/policyEngine.ts` | Term-based routing policy matching (`from`/`then accept`/`reject`) and stateless firewall filter evaluation (`input`/`output`, counters, `accept`/`discard`/`reject`/`log`) | `types.ts`, `configTree.ts` |
| **Packet Path Tracer** | `src/engine/packetTracer.ts` | Hop-by-hop `ping` & `traceroute` simulation across `host`, `switch`, and `router` nodes respecting link state, VLAN tags, routing tables, and firewall filters | `evaluator.ts`, `policyEngine.ts` |
| **Operational Output Renderer** | `src/engine/renderers.ts` | Junos-formatted `show` outputs (`interfaces terse`, `route`, `vlans`, `ethernet-switching table`, `arp`, `log messages`, `system uptime/users`, `monitor interface traffic` frame) | `evaluator.ts`, `policyEngine.ts` |
| **Lab Presets & Grader** | `src/labs/` | 5 progressive JNCIA lab definitions + deterministic assertion runner inspecting active config, route/VLAN tables, and simulated reachability probes | `evaluator.ts`, `packetTracer.ts` |
| **App Store & Persistence** | `src/store/` | React-compatible state store, versioned `localStorage` autosave/load, JSON file import/export with schema validation | `src/engine/*`, `src/labs/*` |
| **UI Layer** | `src/components/` | Topology canvas (add/move/delete/wire nodes), multi-tab `xterm.js` terminal dock, toolbar & Lab Presets/Grader drawer | `src/store/` |

## 3. Core Data Contracts (Summary)

```ts
// Versioned save file stored in localStorage and exported JSON
export interface LabDocument {
  schemaVersion: 1;
  id: string;
  name: string;
  nodes: DeviceNode[];
  links: LinkEdge[];
  activeLabId?: string;
}

export interface DeviceNode {
  id: string;
  role: 'router' | 'switch' | 'host';
  name: string;
  position: { x: number; y: number };
  interfaces: string[]; // e.g., ge-0/0/0..ge-0/0/7, lo0
  config: DeviceConfigState; // active, candidate, rollbacks[], rescue
  hostState?: { ipv4?: string; gateway?: string; ipv6?: string };
}

export interface LinkEdge {
  id: string;
  a: { nodeId: string; ifName: string };
  b: { nodeId: string; ifName: string };
}
```

## 4. Implementation Order (Sequential vs. Parallel)

```mermaid
flowchart LR
    A["Phase A: Scaffold & Types"] --> B["Phase B: Config Tree & Commit"]
    B --> C["Phase C: Schema, CLI & Pipes"]
    B --> D["Phase D: L2/L3, Policy & Tracer"]
    C --> E["Phase E: Renderers & UI Integration"]
    D --> E
    E --> F["Phase F: JNCIA Labs, Grader & E2E"]
```

- **Phase A (Sequential):** Scaffold Vite + React + TS + Vitest + ESLint + Playwright; define `src/engine/types.ts`.
- **Phase B (Sequential):** Build `configTree.ts` and `commitManager.ts` with TDD unit tests.
- **Phase C & Phase D (Parallelizable after Phase B):**
  - *Stream 1 (Phase C):* `junosSchema.ts` + `cliSession.ts` (modes, `?`, `Tab`, pipes, host CLI).
  - *Stream 2 (Phase D):* `evaluator.ts` (L2 VLAN/IRB + L3 `inet.0`/`inet6.0` + longest-prefix match) → `policyEngine.ts` (routing policy + firewall filters) → `packetTracer.ts`.
- **Phase E (Sequential, merges C & D):** Operational output renderers → App store + `localStorage`/JSON persistence → Topology Canvas UI + `xterm.js` multi-tab terminal dock.
- **Phase F (Sequential):** 5 JNCIA lab presets + deterministic grader + Playwright E2E suite + performance check on a 50-node generated topology.

## 5. Verification Checkpoints (Gates)

| Checkpoint | Gate Before Moving On |
| --- | --- |
| **After Phase A** | `npm run typecheck && npm run lint && npm run build && npm test` all succeed with exit code `0`. |
| **After Phase B** | Unit tests cover nested `set`/`delete`/`rename`, curly + `display set` output, `show \| compare` diffs, invalid commit rejection, `rollback`, `commit confirmed` revert timer, and `rescue`. |
| **After Phase C** | Headless CLI test drives an entire session using `edit`, `?`, `Tab`, `commit`, and `\| match` / `\| count` without touching the DOM. |
| **After Phase D** | Integration test wires `HostA ↔ Switch ↔ Router ↔ HostB`, commits configs, verifies `ping`/`traceroute` succeed, then breaks VLAN / static route / firewall `discard` term and verifies exact failure behavior. |
| **After Phase E** | Manual smoke in browser: add/move/link nodes, click node to open `xterm.js` tab, configure & commit, refresh browser, confirm state persists cleanly; export/import JSON round-trips identically. |
| **After Phase F** | All 5 JNCIA presets are solvable and pass automated grader tests; Playwright E2E passes; 50-node topology loads in < 1s and `commit` recomputes in < 50ms. |

## 6. Risks & Mitigations

| Risk | Likelihood | Impact | Mitigation |
| --- | --- | --- | --- |
| **Scope creep toward "all PNETLab/official Junos features"** | High | High | Enforce the IN/OUT table in `SPEC.md`; put dynamic routing (basic OSPF/BGP) in a separate v1.5 backlog rather than blocking v1. |
| **Hard-to-maintain CLI parser** | Medium | High | Drive `?`, `Tab`, syntax validation, and device-role scoping from one declarative `junosSchema.ts` tree instead of ad-hoc `if/else` string matching. |
| **`xterm.js` raw-key quirks** (arrows, Backspace, Ctrl+C, Tab, paste, resize) | Medium | Medium | Isolate terminal line-editing logic in a pure `LineEditor` helper tested in Vitest; keep the `xterm.js` adapter thin (only `onData`, `write`, `fitAddon`). |
| **VLAN/IRB + L3 + firewall interaction bugs** | Medium | High | Model `PacketTracer` as a single explicit hop-by-hop function returning a structured `TraceStep[]` log (used by both `ping`/`traceroute` output and Vitest assertions). |
| **`commit confirmed` timer leaks or race conditions** | Low | Medium | Inject a clock/timer abstraction into `CommitManager` so Vitest fake timers can verify auto-rollback deterministically; cancel pending timers on node delete or lab load. |
| **`localStorage` corruption or schema drift** | Low | Medium | Include `schemaVersion: 1` and validate loaded JSON before hydrating; fall back gracefully with a user-visible warning instead of crashing on startup. |

## 7. Optional v1.5 Extension Path (Post-MVP)

Once v1 is stable and verified, the clean engine boundaries allow adding (aligned with **JN0-106** objectives):
- Simplified single-area/multi-area **OSPF** Hello/neighbor-state machine & SPF route calculation inside `evaluator.ts`
- Simplified **uRPF** (`rpf-check`) verification inside `packetTracer.ts`
- Simplified **eBGP/iBGP** peering (`AS`, local-pref, AS-path, next-hop) inside `evaluator.ts` + `policyEngine.ts`
- Additional presets (JN0-106 OSPF/uRPF & JNCIS crossover labs) without modifying the UI canvas or terminal dock.
