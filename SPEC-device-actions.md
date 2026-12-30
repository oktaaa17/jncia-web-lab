# Spec: Direct Canvas Device Deletion, PNETLab Context Menu & Undo

> **Status:** COMPLETE — `D01`–`D04` implemented and verified across all 5 quality gates + live `1280×720` Chromium visual check.
> **Parent Specs:** [SPEC.md](./SPEC.md) · [SPEC-pnetlab-cabling.md](./SPEC-pnetlab-cabling.md) · [SPEC-pnetlab-slim-ux.md](./SPEC-pnetlab-slim-ux.md)

## Resolved Decisions

1. **Three direct canvas deletion affordances:**
   - **Right-click PNETLab context menu** (`Open Console`, `Connect Cable`, `Inspect / Interfaces`, `Delete Device`).
   - **Hover / selected quick red `×` delete button** on the device tile (top-left corner, clear of bottom-left LED, top-right Inspect, and mid-right Cable handle).
   - **`Delete` / `Backspace` keyboard shortcut** when a device node is focused on the canvas (never fires inside xterm.js or text inputs).
2. **Instant delete with 1-click Undo toast:** Removing a device immediately deletes it + attached links + open terminal tab, and displays a 6-second bottom-right toast (`Deleted <name> … [Undo]`) that restores the exact device config, host state, position, and compatible cables in one click.

## Objective

Users working in the slim PNETLab canvas-first UI (where `NodeInspector` starts collapsed) must be able to remove any device directly from the canvas via mouse or keyboard with zero modal friction and safe 1-click undo, while preserving `CLS = 0`, bundle budgets, and render isolation.

## Tech Stack & Verification Commands

- React 19, TypeScript 6 (`strict: true`, `noUncheckedIndexedAccess: true`), Vite 8, Vitest + V8 coverage, ESLint, Playwright.
- Commands:
  ```powershell
  npm run typecheck
  npm run lint
  npm run test:coverage
  npm run build
  npm run test:e2e
  ```

## Project Structure (Affected Files)

```text
src/
├── store/labStore.ts               # deleteNode() returns DeletedNodeSnapshot; add restoreDeletedNode()
├── components/
│   ├── NodeContextMenu.tsx         # NEW: Memoized slim PNETLab right-click menu (WCAG keyboard nav)
│   └── TopologyCanvas.tsx          # Add quick × delete handle, Delete/Backspace handler, context menu state
├── styles/app.css                  # Styles for .delete-handle, .node-context-menu, .toast-action-btn
└── App.tsx                         # Wire onDeleteNode + 6s Undo toast action
tests/
├── unit/store.test.ts              # TDD tests for deleteNode snapshot + restoreDeletedNode (links & config)
└── unit/uiRender.test.ts           # Render coverage for NodeContextMenu & canvas delete handle
e2e/
└── jncia-lab.spec.ts               # E2E coverage: hover × delete + Undo, right-click menu delete, Delete key
```

## Code Style

```ts
export interface DeletedNodeSnapshot {
  readonly node: DeviceNode;
  readonly links: readonly LinkEdge[];
}

// Restores node + valid links atomically with single topology re-eval and persistence write
restoreDeletedNode(deleted: DeletedNodeSnapshot): boolean
```

## Task Breakdown (`D01`–`D04`)

- [x] **D01** — Add `DeletedNodeSnapshot` return on `LabStore.deleteNode()` + `LabStore.restoreDeletedNode()`, backed by unit tests in `tests/unit/store.test.ts`.
  - Acceptance: Deleting a configured router with cables returns `{ node, links }`; calling `restoreDeletedNode()` brings back active/candidate config, position, and attached cables (skipping any link whose peer or port was subsequently occupied).
  - Verify: `npx vitest run tests/unit/store.test.ts`
- [x] **D02** — Build memoized `src/components/NodeContextMenu.tsx` (PNETLab right-click menu with full `ArrowUp`/`ArrowDown`/`Home`/`End`/`Escape` WCAG menu navigation) and add quick `×` delete handle + `Delete`/`Backspace` handler to `TopologyCanvas.tsx`.
  - Acceptance: Right-clicking any node opens menu clamped within canvas bounds without re-rendering sibling panels; hovering or selecting a node reveals `delete-node-<id>`; pressing `Delete`/`Backspace` on a focused node deletes it; xterm/input typing is unaffected.
  - Verify: `npm run typecheck` & `npx vitest run tests/unit/uiRender.test.ts`
- [x] **D03** — Wire `onDeleteNode` + 6-second floating Undo toast in `App.tsx` and polish `.delete-handle`, `.node-context-menu`, and `.toast-action-btn` in `src/styles/app.css`.
  - Acceptance: Deleting from canvas (`×`, context menu, or `Delete` key) or Inspector shows floating bottom-right Undo toast (`CLS = 0`); clicking `Undo` restores device + cables.
  - Verify: `npm run typecheck; npm run lint; npm run test:coverage; npm run build`
- [x] **D04** — Add Playwright E2E test covering canvas `×` delete + Undo restore, right-click context menu delete, and keyboard `Delete`, plus live `1280×720` visual verification of node hover handles and context menu.
  - Acceptance: All 5 quality gates exit `0`; entry JS remains `< 55 kB` gzipped; `0` console errors; screenshot visually verified.
  - Verify: `npm run test:e2e` + live Chromium screenshot check

## Testing Strategy & Boundaries

- **Unit (Vitest):** Store delete/restore edge cases (config preservation, partial link conflicts, duplicate restore guard), SSR render checks for `NodeContextMenu` and `TopologyCanvas` handles.
- **E2E (Playwright):** Live Chromium verification of all 3 deletion paths, Undo restore of node + links, and zero interference with xterm.js Backspace/Delete.
- **Always:** Preserve `schemaVersion: 1`, keep `src/engine/` pure, keep entry bundle `< 55 kB` gzipped, keep `CLS = 0`, pass all 5 gates.
- **Ask first:** New npm dependencies or changing `LabDocument` schema.
- **Never:** Break existing `data-testid` attributes or intercept typing inside terminal/input elements.

## Success Criteria

1. Hovering or clicking any device on the canvas exposes a clear red `×` delete button (`data-testid="delete-node-<id>"`) without opening Inspector.
2. Right-clicking any device opens a slim PNETLab context menu (`Open Console`, `Connect Cable`, `Inspect / Interfaces`, `Delete Device`) positioned cleanly inside the canvas with full keyboard navigation.
3. Pressing `Delete` or `Backspace` on a focused canvas device removes it (without affecting xterm.js or form inputs).
4. Deleting a device immediately removes it + its attached links + its terminal tab and displays a floating bottom-right Undo toast (`CLS = 0`) that restores the node, its config, and its cables in one click.
5. Entry bundle remains `< 55 kB` gzipped (`< +1 kB` delta), 50-node benchmark stays green, and all 5 quality gates exit `0`.
