# Spec: JNCIA Web Lab

> **Status:** COMPLETE (v1) — Implemented and verified in `D:\jncia-labs`
> **Plan:** [PLAN.md](./PLAN.md)
> **Tasks:** [TASKS.md](./TASKS.md)
> **Project path:** `D:\jncia-labs`

## Assumptions

```text
ASSUMPTIONS I'M MAKING:
1. Single-user personal study web app (no backend server, no login auth, no multi-user sync, no database).
2. 100% pure browser execution — zero VMs, zero container runtimes, zero official Juniper/PNETLab OS images.
3. Scope targets core **JNCIA-Junos (`JN0-106`)** workflows + compact EX/vMX-style router & switch configs (NOT 100% official PNETLab image feature parity, which is not achievable in a pure browser).
4. Modern desktop Chromium/Firefox/Edge browsers only (no IE11, mobile layout is out of scope for v1).
5. Persistence uses browser `localStorage` plus manual JSON file import/export.
6. Package manager is `npm` (verified installed: Node v22.22.2, npm 10.9.7, Git 2.33.0.windows.2).
7. Dynamic routing (simplified OSPF/BGP) and uRPF basics remain in **v1.5** per review decision #2, keeping v1 focused and shippable.
8. Lab topology canvas uses lightweight custom React + SVG drag-and-drop (no extra graph dependency, confirmed).
9. `host` (`PC`) nodes use a **Linux-style CLI** (`ip addr`, `ip link`, `ip route`, `ping`, `traceroute`, `arp -n`).
10. Target project location is `D:\jncia-labs` (once writable by the current Windows user).
→ These reflect your answers; tell me if anything changes before `T01`.
```

## Objective

Build a lightweight, pure-browser, PNETLab-style learning lab for personal **JNCIA-Junos (`JN0-106`)** preparation that lets you drag-and-drop compact `router` (`vMX`-style), `switch` (`EX`-style), and Linux-like `host` (`PC`) nodes, wire their interfaces visually, click any device to open a real-feeling Junos/Linux CLI terminal, practice candidate/commit/rollback configuration workflows, verify L2/L3 reachability with `ping`/`traceroute`, and self-check progress with built-in JNCIA lab presets.

### `JN0-106` Syllabus Alignment

Verified JN0-106 blueprint sections (which replaced JN0-105):
1. Networking Fundamentals (domains, routers/switches, Ethernet, ARP, IPv4/IPv6, subnetting, longest-match routing, CoS, TCP/UDP)
2. Junos OS Fundamentals (RE vs PFE, traffic flow, candidate/active/rollback/commit model)
3. User Interfaces (CLI modes, navigation, completion, piping, initial config)
4. Configuration Basics (hostname, time, users/auth, logical/physical interfaces, basic access security)
5. Operational Monitoring & Maintenance (status monitoring, software management concepts, password recovery & rescue config)
6. Routing Fundamentals (`inet.0`/`inet6.0`, static routing, dynamic routing concepts/AD/metrics, general OSPF operations — Hello, neighbor states, areas)
7. Routing Policy & Firewall Filters (export/import policies, stateless filters, uRPF basics)

### Honest Scope Boundary

Official PNETLab images (`vMX` — now EOL, replaced by `vJunos-router` — plus `vJunos-switch` and `vSRX`) are proprietary full operating systems requiring multi-GB RAM and nested virtualization. Replicating **every** official feature in a pure browser is **not achievable**. This project deliberately targets the **high-value JNCIA core** where muscle memory, configuration hierarchy, commit semantics, switching basics, static routing, routing policies, and stateless firewall filters matter most.

### User Stories

1. As a JNCIA learner, I can place routers, switches, and PCs on a canvas, link their ports visually, and click a device to open its CLI in a bottom terminal tab.
2. As a JNCIA learner, I can navigate operational (`>`) and configuration (`#`) modes, use `?` help and `Tab` completion, edit nested hierarchies (`edit`, `up`, `top`, `exit`), view curly-brace and `| display set` outputs, inspect `show | compare`, run `commit` / `commit check` / `commit confirmed`, and recover using `rollback 0..5` or `rescue`.
3. As a JNCIA learner, I can configure IPv4/IPv6 interfaces, VLANs, access/trunk ports, `irb` L3 gateways, static/default routes, routing policies, and stateless firewall filters, and immediately see `ping`, `traceroute`, `show route`, `show vlans`, and `show interfaces terse` react across connected devices.
4. As a JNCIA learner, I can load built-in JNCIA lab presets, click **Check Lab** for deterministic pass/fail feedback with hints, and export/import my labs as JSON.

### Feature Matrix (v1 IN Scope vs. v1.5 vs. OUT of Scope)

| Area | v1 IN Scope | v1.5 Backlog | OUT of Scope |
| --- | --- | --- | --- |
| **Device models** | `router` (`ge-0/0/0..7`, `lo0`), `switch` (`ge-0/0/0..11`, `irb`), `host` (`eth0`) | Extra port profiles | Real PFE/ASIC emulation, `vSRX` security zones/NAT |
| **CLI mechanics** | `>` / `#`, `edit`/`up`/`top`/`exit`/`quit`, `set`/`delete`/`rename`/`annotate`, `show` (curly & `\| display set`), `show \| compare`, `commit`, `commit check`, `commit confirmed`, `rollback 0..5`, `configure private`/`exclusive`, `rescue`, `?`, `Tab`, pipes (`\| match`, `\| except`, `\| count`, `\| last`, `\| no-more`) | `load merge`/`replace` from textarea | 100% Junos command tree, real Junos Python/SLAX scripts |
| **System & auth** | `host-name`, `root-authentication`, `login user`/`class`, `syslog` messages, `show system uptime`/`users`, `show log messages` | Password complexity prompts | Real SSH/NETCONF daemon, software ISO upgrades |
| **Interfaces & L2** | IPv4/IPv6 addresses, `disable`, `description`, VLANs (`vlan-id`), `interface-mode access`/`trunk`, `vlan members`, `irb`, `show interfaces [terse]`, `show vlans`, `show ethernet-switching table`, `show arp` | LACP/LAG basics, STP view | Full EVPN-VXLAN, Q-in-Q, hardware TCAM/CoS queuing |
| **Routing & policy** | `inet.0`/`inet6.0`, direct/local/static/default routes, route preference (AD), longest-prefix match, term-based routing policy (`from`/`then accept`/`reject`), stateless firewall filters (`input`/`output`, `accept`/`discard`/`reject`/`log`/`count`) | Basic OSPF (Hello, neighbor states, areas), basic BGP peering, uRPF basics (`rpf-check`) | MPLS/RSVP/LDP, IS-IS, multicast, full BGP communities |
| **Host CLI (`host` node)** | Linux-style: `ip addr add/del/show`, `ip link set <if> up/down`, `ip route add/del/show`, `arp -n`, `ping`, `traceroute`, `hostname`, `clear`, `help` | `ss` / `nc` mock probes | Full Linux kernel/shell, apt, Docker |
| **Troubleshooting** | `ping`, `traceroute`, `show route [prefix]`, `show firewall`, simulated tick-based `monitor interface traffic` | Packet-hop visual highlight on canvas | Wireshark / real PCAP capture |
| **Canvas & labs** | Drag/drop nodes, port-to-port wiring, pan/zoom, `xterm.js` tabs, `localStorage` + JSON import/export, 5 JNCIA lab presets + grader | Custom lab builder UI | Multi-user sharing, cloud sync, J-Web UI clone |

## Tech Stack

- **Runtime / Tooling (verified locally):** Node.js `v22.22.2`, npm `10.9.7`, Git `2.33.0.windows.2`
- **Frontend:** React + TypeScript + Vite (exact semver versions locked in `package.json` / `package-lock.json` during Task T01)
- **Terminal Emulator:** `@xterm/xterm` + `@xterm/addon-fit`
- **Topology Canvas:** Lightweight custom React + SVG canvas (draggable nodes, port-to-port edge wiring, pan/zoom)
- **Unit & Integration Testing:** Vitest (with V8 coverage provider)
- **E2E Testing:** Playwright (`@playwright/test`)
- **Linting:** ESLint (flat config `eslint.config.js`) + TypeScript `tsc --noEmit`

## Commands

```powershell
# Install dependencies (after T01 scaffold)
npm install

# Start local dev server
npm run dev

# Type-check without emitting build artifacts
npm run typecheck

# Lint source and test files
npm run lint

# Run unit + integration tests
npm test

# Run tests with coverage report
npm run test:coverage

# Run Playwright E2E tests
npm run test:e2e

# Production static build + local preview
npm run build
npm run preview
```

## Project Structure

```text
jncia-labs/
├── SPEC.md                    # Shared specification (this file)
├── PLAN.md                    # Architecture, risks, and phase gates
├── TASKS.md                   # Dependency-ordered implementation tasks
├── src/
│   ├── engine/                # Pure TS headless engine (NO React/DOM imports)
│   │   ├── types.ts           # Canonical domain & save-file types
│   │   ├── topologyValidation.ts
│   │   ├── ipMath.ts          # IPv4/IPv6 CIDR parsing & LPM helpers
│   │   ├── configTree.ts      # Immutable tree, formatters, diff
│   │   ├── configValidators.ts
│   │   ├── commitManager.ts   # Candidate/active/rollback/rescue/confirmed
│   │   ├── lineEditor.ts      # Pure key/history/cursor state machine
│   │   ├── pipes.ts           # | match, | except, | count, | last, | no-more
│   │   ├── cliSession.ts      # Mode dispatch, ?, Tab, host CLI
│   │   ├── evaluator.ts       # L2 VLAN/IRB + L3 inet.0/inet6.0 tables
│   │   ├── policyEngine.ts    # Routing policy + stateless firewall filters
│   │   ├── packetTracer.ts    # Hop-by-hop ping & traceroute
│   │   └── renderers.ts       # Junos-formatted show outputs
│   ├── schema/
│   │   ├── commandTypes.ts
│   │   └── junosSchema.ts     # Declarative command tree & help strings
│   ├── labs/
│   │   ├── presets.ts         # 5 JNCIA lab scenarios
│   │   └── grader.ts          # Deterministic pass/fail grader
│   ├── store/
│   │   ├── labStore.ts        # App state & CLISession registry
│   │   └── persistence.ts     # Versioned localStorage + JSON import/export
│   ├── components/
│   │   ├── TopologyCanvas.tsx
│   │   ├── Toolbar.tsx
│   │   ├── NodeInspector.tsx
│   │   ├── TerminalDock.tsx
│   │   ├── XtermView.tsx
│   │   └── LabPanel.tsx
│   ├── styles/
│   │   └── app.css
│   ├── App.tsx
│   └── main.tsx
├── tests/
│   ├── unit/                  # Vitest unit tests (engine, schema, store, grader)
│   └── integration/           # Multi-node network flow + 50-node scale tests
└── e2e/
    └── jncia-lab.spec.ts      # Playwright browser E2E suite
```

## Code Style

- **Strict TypeScript:** `strict: true`, `noUncheckedIndexedAccess: true`; no `any` in `src/engine/` or `src/schema/`.
- **Immutability & Pure Core:** Functions under `src/engine/` avoid global mutable state and never import React, `window`, `document`, or `localStorage` directly (inject timers/clocks where needed).
- **Naming:** `camelCase` for functions/variables, `PascalCase` for types/components, `kebab-case.ts` avoided in favor of `camelCase.ts` matching the structure above (`.tsx` for React components).
- **Example pattern:**

```ts
export interface CommandResult {
  readonly output: string;
  readonly prompt: string;
  readonly didCommit: boolean;
  readonly error?: string;
}

export function applySetPath(
  root: ConfigNode,
  tokens: readonly string[],
): ConfigNode {
  if (tokens.length === 0) return root;
  const [head, ...rest] = tokens;
  if (head === undefined) return root;

  const existing = root.children[head] ?? createConfigNode();
  return {
    ...root,
    children: {
      ...root.children,
      [head]: rest.length === 0 ? { ...existing, isLeaf: true } : applySetPath(existing, rest),
    },
  };
}
```

## Testing Strategy

| Level | Tool | Location | What It Covers | Target |
| --- | --- | --- | --- | --- |
| **Unit** | Vitest | `tests/unit/*.test.ts` | `configTree`, `commitManager`, `configValidators`, `ipMath`, `junosSchema`, `lineEditor`, `pipes`, `cliSession`, `evaluator`, `policyEngine`, `packetTracer`, `renderers`, `labGrader`, `store`, `persistence` | >= 90% line/branch coverage on `src/engine/` |
| **Integration** | Vitest | `tests/integration/*.test.ts` | Multi-node topologies (`host ↔ switch ↔ router ↔ host`), broken VLAN/route/firewall diagnostics, 50-node load & commit timing | All critical paths green |
| **E2E** | Playwright | `e2e/jncia-lab.spec.ts` | Load preset → click node → type Junos commands in `xterm.js` → `commit` → `ping` → Check Lab pass → refresh persistence | 1 core end-to-end flow passing |

- Tests for `src/engine/` run with zero browser DOM (`environment: 'node'`).
- `commit confirmed` tests use Vitest fake timers via an injected timer interface.

## Boundaries

- **Always:**
  - Keep `src/engine/` free of React, DOM, and browser storage APIs.
  - Validate user/imported JSON against `schemaVersion: 1` before hydrating state.
  - Run `npm run typecheck`, `npm run lint`, and relevant `npm test` suites after each implementation task.
  - Update `SPEC.md` before changing data contracts or adding/cutting scope.
  - Clearly label simulated/simplified behaviors where they diverge from real Junos hardware.
- **Ask first:**
  - Adding any new npm dependency beyond the approved stack (e.g., `@xyflow/react`, `zustand`, Tailwind).
  - Pulling v1.5 items (OSPF/BGP) into v1 scope.
  - Changing the `LabDocument` save schema version or breaking existing exported JSON files.
  - Attempting to integrate any backend server, container runtime, or external Juniper OS image.
- **Never:**
  - Bundle, fetch, or embed proprietary Juniper OS images, licenses, or copyrighted Juniper exam dump text.
  - Commit secrets, API keys, or tokens.
  - Delete or weaken failing tests without fixing the root cause or getting explicit approval.
  - Claim 100% parity with official PNETLab/vJunos hardware images.

## Success Criteria (Reframed & Testable)

- **Zero backend / zero VM:** Built static bundle runs completely offline from `npm run preview` with zero network API requests.
- **Authentic CLI workflow:** A learner can pass all 5 built-in JNCIA lab presets using only `xterm.js` CLI commands (`edit`, `set`, `delete`, `show | compare`, `commit`, `commit check`, `commit confirmed`, `rollback`, `rescue`, `?`, `Tab`, pipes, `ping`, `traceroute`).
- **Connected L2/L3 simulation:** Changing an interface IP, disabling a link, breaking a VLAN/trunk tag, removing a static route, or inserting a stateless firewall `discard` term immediately changes `ping`/`traceroute` and `show` outputs across neighboring nodes after `commit`.
- **Lightweight scale:** A generated 50-node topology (`router` + `switch` + `host`) initializes in **< 1000 ms** and completes `commit` + full `TopologyEvaluator.evaluate()` recomputation in **< 50 ms** on the local machine.
- **Persistence:** Topology layout, links, and active/candidate configs persist across page reload via `localStorage` and round-trip cleanly via JSON export/import.
- **Quality gates:** `npm run typecheck`, `npm run lint`, `npm run test:coverage` (>= 90% on `src/engine/`, >= 80% overall), `npm run test:e2e`, and `npm run build` all pass with exit code `0`.

## Resolved Decisions & Remaining Gate

- **Location:** `D:\jncia-labs` *(blocked until you create `D:\jncia-labs` as Administrator with Modify permission for your user — currently staged here)*.
- **OSPF/BGP timing:** Kept in **v1.5** (`B01`–`B02`) so v1 ships fast. *(Note: because `JN0-106` explicitly includes general OSPF operations and uRPF basics, both are explicitly queued right in v1.5 alongside basic BGP.)*
- **Canvas library:** Lightweight custom React + SVG canvas (zero extra graph dependency).
- **`host` node CLI style:** **Linux-style** (`ip addr`, `ip link`, `ip route`, `arp -n`, `ping`, `traceroute`).
- **Exam baseline:** **JNCIA-Junos `JN0-106`** (verify any later Juniper refresh on the Learning Portal / Pearson VUE).
