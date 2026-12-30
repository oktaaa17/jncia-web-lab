# Spec: Inline Lab Rename, Filename-Synced Export & PNETLab Folder/File Manager

> **Status:** COMPLETE — `M01`–`M05` implemented and verified across all 5 quality gates + live `1280×720` Chromium visual audit.
> **Parent Specs:** [SPEC.md](./SPEC.md) · [SPEC-pnetlab-slim-ux.md](./SPEC-pnetlab-slim-ux.md) · [SPEC-device-actions.md](./SPEC-device-actions.md)

## Resolved Decisions

1. **PNETLab-style modal / full overlay File Manager** opened from the slim Left Rail (`Files` icon) and TopBar (folder chip), keeping `0 px` permanent canvas width loss and lazy-loaded via `React.lazy()` for near-zero initial bundle impact.
2. **Full nested folder & lab file management:** create nested folders, create/open/rename/move/duplicate/delete lab files and folders, export individual labs named after the lab (`<slugified-name>.json`), and export/import full workspace or folder bundles (`kind: 'jncia-workspace-bundle'`).

## Objective

Enable learners to rename any lab (including `Untitled JNCIA Lab`) directly from the TopBar or File Manager so exported `.json` files automatically use that specific lab name, and organize multiple custom and JN0-106 practice topologies inside nested folders with instant switching and auto-save — matching PNETLab's file explorer workflow without adding permanent sidebar chrome or storage lag.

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
├── store/
│   ├── persistence.ts              # Add buildExportFilename(name) + export filename sanitization
│   ├── labStore.ts                 # Add renameLab(nextName) keeping id/name synced cleanly
│   └── workspaceLibrary.ts         # NEW: Indexed nested-folder & lab-file store (O(1) active-lab writes + bundle export/import)
├── components/
│   ├── TopBar.tsx                  # Inline editable lab title + File Manager quick button
│   ├── LeftRail.tsx                # Add PNETLab "Files" icon button
│   └── LabFileManagerModal.tsx     # NEW (lazy chunk): PNETLab nested folder/file explorer modal
├── styles/app.css                  # Styles for inline TopBar title input & PNETLab File Manager modal
└── App.tsx                         # Sync active lab with WorkspaceLibrary, wire rename/export/switch/bundle import
tests/
├── unit/workspaceLibrary.test.ts   # NEW: Unit tests for nested folders, cycle-safe move, O(1) writes, rename, export filename, bundles
├── unit/store.test.ts              # Add renameLab + buildExportFilename assertions
└── unit/uiRender.test.ts           # Render checks for TopBar inline title & LabFileManagerModal
e2e/
└── jncia-lab.spec.ts               # E2E test: inline rename + export filename, nested folder/lab creation, auto-save switch, move & delete
```

## Code Style

```ts
// Pure filename sanitization — "Core BGP PTP / Lab #1" -> "core-bgp-ptp-lab-1.json"
export function buildExportFilename(labName: string, extension = '.json'): string;

// Indexed storage: metadata index stays tiny (< 3 kB), only active lab payload is serialized on edit
export interface WorkspaceFolder {
  readonly id: string;
  readonly name: string;
  readonly parentId: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface WorkspaceLabFile {
  readonly id: string;
  readonly name: string;
  readonly folderId: string | null;
  readonly nodeCount: number;
  readonly linkCount: number;
  readonly activeLabId?: string;
  readonly createdAt: number;
  readonly updatedAt: number;
}
```

## Task Breakdown (`M01`–`M05`)

- [x] **M01** — Add `buildExportFilename()` in `persistence.ts`, `LabStore.renameLab()` in `labStore.ts`, and indexed nested-folder `WorkspaceLibrary` (`src/store/workspaceLibrary.ts`) with full unit tests (`tests/unit/workspaceLibrary.test.ts`, `tests/unit/store.test.ts`).
  - Acceptance: Renaming updates `document.name` and produces sanitized `<name>.json`; nested folder create/rename/move (cycle-checked)/delete cleans orphaned storage keys; single-lab edit only writes 1 payload key; single-lab and workspace/folder bundle export & import round-trip cleanly.
  - Verify: `npx vitest run tests/unit/workspaceLibrary.test.ts tests/unit/store.test.ts`
- [x] **M02** — Add inline lab rename + File Manager trigger to `TopBar.tsx` and `Files` button to `LeftRail.tsx`.
  - Acceptance: Clicking the lab name in `TopBar` opens an inline input (`Enter`/blur saves, `Escape` cancels) and immediately syncs with `LabStore` and `WorkspaceLibrary`; `LeftRail` has accessible `Files` button.
  - Verify: `npm run typecheck`
- [x] **M03** — Build lazy-loaded PNETLab overlay `src/components/LabFileManagerModal.tsx` and slim dark styling in `src/styles/app.css`.
  - Acceptance: Supports breadcrumb navigation through nested folders, search filter, `+ New Folder`, `+ New Lab`, `Save Current Lab`, row actions (`Open`, `Rename`, `Move`, `Duplicate`, `Export <name>.json`, `Delete`), folder export/delete, and smart `.json` import (single lab or workspace bundle); keyboard accessible (`Escape` closes, focus management).
  - Verify: `npm run typecheck` & `npx vitest run tests/unit/uiRender.test.ts`
- [x] **M04** — Wire `WorkspaceLibrary`, lazy `LabFileManagerModal`, specific-name export (`buildExportFilename`), auto-save on lab switch, and import routing in `src/App.tsx`.
  - Acceptance: Editing/renaming active lab auto-syncs to its tracked file entry; switching labs saves current lab first and restores target lab's full configs/links; exporting downloads `<sanitized-lab-name>.json`; entry JS stays `< 55 kB` gzipped (`LabFileManagerModal` split into separate lazy chunk).
  - Verify: `npm run typecheck; npm run lint; npm run test:coverage; npm run build`
- [x] **M05** — Add Playwright E2E test verifying inline TopBar rename + export download filename, nested folder + multi-lab file creation, auto-saved switching across labs, folder move/delete, and live `1280×720` Chromium visual inspection.
  - Acceptance: All 5 quality gates exit `0`; 6/6 E2E tests pass; `0` console errors; File Manager modal screenshot inspected cleanly.
  - Verify: `npm run test:e2e` + live Chromium screenshot check

## Testing Strategy & Boundaries

- **Unit (Vitest):** `workspaceLibrary.test.ts` covering nested folders, ancestor-cycle move rejection, orphaned payload cleanup on recursive folder delete, O(1) active-lab write counts (spying on `storage.setItem`), single-lab & bundle round-trip, and `buildExportFilename` edge cases (empty, unicode/punctuation, long names).
- **E2E (Playwright):** Live download event assertion verifying exported filename matches renamed lab (`page.waitForEvent('download')`), plus end-to-end nested folder creation, creating two separate labs, switching between them with config/device preservation, and deleting a folder.
- **Always:** Preserve `schemaVersion: 1` for single-lab `LabDocument` JSON; keep `src/engine/` pure; keep entry JS `< 55 kB` gzipped; keep `CLS = 0`; pass all 5 gates.
- **Ask first:** New npm dependencies or breaking `LabDocument` `schemaVersion: 1`.
- **Never:** Break existing `data-testid` hooks or lose current lab edits when switching files.

## Success Criteria

1. Clicking `Untitled JNCIA Lab` (or any lab name) in `TopBar` renames the lab inline; clicking `Export` downloads `<sanitized-lab-name>.json` containing that exact `name`.
2. Opening the PNETLab-style `Files` modal lets users create nested folders, create/open/rename/move/duplicate/delete lab files, and export either an individual lab (`.json`) or a folder/workspace bundle (`.jncia-workspace.json`).
3. Switching between lab files auto-saves the active lab and loads the target lab's exact topology and configs; editing one lab writes only that lab's storage key (never re-serializing all inactive labs).
4. `LabFileManagerModal` builds as its own lazy chunk so initial entry JS stays `< 55 kB` gzipped, and all 5 quality gates + 6/6 Playwright E2E tests pass with `0` console errors.
