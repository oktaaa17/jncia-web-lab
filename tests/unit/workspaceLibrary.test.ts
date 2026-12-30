import { describe, expect, it, vi } from 'vitest';
import { getPresetById } from '../../src/labs/presets.ts';
import type { StorageLike } from '../../src/store/persistence.ts';
import {
  canMoveFolder,
  getFolderBreadcrumb,
  WORKSPACE_INDEX_KEY,
  WORKSPACE_LAB_PREFIX,
  WorkspaceLibrary,
} from '../../src/store/workspaceLibrary.ts';

function createTrackedStorage(): StorageLike & {
  readonly map: Map<string, string>;
  readonly setItemSpy: ReturnType<typeof vi.fn>;
} {
  const map = new Map<string, string>();
  const setItemSpy = vi.fn((key: string, value: string) => {
    map.set(key, value);
  });
  return {
    map,
    setItemSpy,
    getItem: (key) => map.get(key) ?? null,
    setItem: setItemSpy,
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

describe('WorkspaceLibrary (PNETLab nested folders & O(1) indexed lab files)', () => {
  it('supports nested folders, cycle-safe folder moves, lab CRUD, and recursive payload cleanup', () => {
    const storage = createTrackedStorage();
    const lib = new WorkspaceLibrary({ storage });

    // Initial root lab exists
    expect(lib.getIndex().files).toHaveLength(1);
    const rootFile = lib.getIndex().files[0]!;
    expect(rootFile.name).toBe('Untitled JNCIA Lab');

    // Create nested folders: JN0-106 / Routing / Static
    const fRoot = lib.createFolder('JN0-106', null)!;
    const fRouting = lib.createFolder('Routing', fRoot.id)!;
    const fStatic = lib.createFolder('Static', fRouting.id)!;

    expect(getFolderBreadcrumb(lib.getIndex().folders, fStatic.id).map((f) => f.name)).toEqual([
      'JN0-106',
      'Routing',
      'Static',
    ]);

    // Cycle protection: cannot move JN0-106 into itself or into its descendant Static
    expect(canMoveFolder(lib.getIndex().folders, fRoot.id, fRoot.id)).toBe(false);
    expect(canMoveFolder(lib.getIndex().folders, fRoot.id, fStatic.id)).toBe(false);
    expect(lib.moveFolder(fRoot.id, fStatic.id)).toBe(false);

    // Valid move: move Static directly under JN0-106
    expect(lib.moveFolder(fStatic.id, fRoot.id)).toBe(true);
    expect(getFolderBreadcrumb(lib.getIndex().folders, fStatic.id).map((f) => f.name)).toEqual([
      'JN0-106',
      'Static',
    ]);

    // Create a lab file inside Static, rename, duplicate, export with sanitized filename
    const lab3Preset = getPresetById('lab-3-static-routing')!;
    const created = lib.createLabFile('PTP R1-R2 Static', fStatic.id, lab3Preset.document);
    expect(created.file.folderId).toBe(fStatic.id);
    expect(created.file.nodeCount).toBe(4);
    expect(created.file.linkCount).toBe(3);

    expect(lib.renameLabFile(created.file.id, 'Core Static Route #1')).toBe(true);
    const exported = lib.exportLabFile(created.file.id)!;
    expect(exported.filename).toBe('core-static-route-1.json');
    expect(JSON.parse(exported.json).name).toBe('Core Static Route #1');

    const dup = lib.duplicateLabFile(created.file.id)!;
    expect(dup.file.name).toBe('Core Static Route #1 (Copy)');
    expect(dup.file.folderId).toBe(fStatic.id);

    // Move duplicate back to root
    expect(lib.moveLabFile(dup.file.id, null)).toBe(true);
    expect(lib.getIndex().files.find((f) => f.id === dup.file.id)?.folderId).toBeNull();

    // Recursive delete of JN0-106 cleans descendant folders AND removes orphaned lab payload from storage
    const deletedKey = `${WORKSPACE_LAB_PREFIX}${created.file.id}`;
    expect(storage.map.has(deletedKey)).toBe(true);

    const delRes = lib.deleteFolder(fRoot.id);
    expect(delRes.removedFolderIds).toHaveLength(3);
    expect(delRes.removedFileIds).toEqual([created.file.id]);
    expect(storage.map.has(deletedKey)).toBe(false);
    expect(lib.getIndex().folders).toHaveLength(0);
    // Root lab and moved duplicate remain intact
    expect(lib.getIndex().files).toHaveLength(2);
  });

  it('writes only the active lab payload key on edit (O(1) storage writes across many labs)', () => {
    const storage = createTrackedStorage();
    const lib = new WorkspaceLibrary({ storage });

    // Create 15 saved labs
    for (let i = 1; i <= 15; i += 1) {
      lib.createLabFile(`Lab ${i}`, null);
    }
    const active = lib.getActiveFile()!;
    const activeDoc = lib.loadLabDocument(active.id)!;

    storage.setItemSpy.mockClear();

    // Syncing an edit with same node/link counts writes ONLY 1 payload key (does NOT rewrite index or other 15 labs)
    lib.syncActiveDocument({ ...activeDoc });
    expect(storage.setItemSpy).toHaveBeenCalledTimes(1);
    expect(storage.setItemSpy).toHaveBeenCalledWith(
      `${WORKSPACE_LAB_PREFIX}${active.id}`,
      expect.any(String),
    );

    // Renaming writes active payload + metadata index (2 writes total, still O(1) vs 16 labs)
    storage.setItemSpy.mockClear();
    lib.syncActiveDocument({ ...activeDoc, name: 'Renamed Fast Lab' });
    expect(storage.setItemSpy).toHaveBeenCalledTimes(2);
    expect(storage.setItemSpy.mock.calls.map((c) => c[0])).toEqual([
      `${WORKSPACE_LAB_PREFIX}${active.id}`,
      WORKSPACE_INDEX_KEY,
    ]);
  });

  it('exports and smart-imports both nested folder bundles and single LabDocuments', () => {
    const storageA = createTrackedStorage();
    const libA = new WorkspaceLibrary({ storage: storageA });
    const f1 = libA.createFolder('BGP Practice', null)!;
    const f2 = libA.createFolder('Core', f1.id)!;
    const lab3 = getPresetById('lab-3-static-routing')!;
    const created = libA.createLabFile('Core Lab A', f2.id, lab3.document);

    // Export folder bundle & single lab
    const bundle = libA.exportBundle(f1.id);
    expect(bundle.filename).toBe('bgp-practice.jncia-workspace.json');
    const singleLab = libA.exportLabFile(created.file.id)!;

    // Import both into a brand-new WorkspaceLibrary
    const storageB = createTrackedStorage();
    const libB = new WorkspaceLibrary({ storage: storageB });

    const bundleImport = libB.importJsonSmart(bundle.json, null);
    expect(bundleImport.ok).toBe(true);
    if (bundleImport.ok && bundleImport.kind === 'bundle') {
      expect(bundleImport.folderCount).toBe(2);
      expect(bundleImport.fileCount).toBe(1);
      expect(bundleImport.firstOpened?.file.name).toBe('Core Lab A');
      expect(bundleImport.firstOpened?.document.nodes).toHaveLength(4);
    }

    const singleImport = libB.importJsonSmart(singleLab.json, null);
    expect(singleImport.ok).toBe(true);
    if (singleImport.ok && singleImport.kind === 'lab') {
      expect(singleImport.file.name).toBe('Core Lab A');
      expect(singleImport.document.nodes).toHaveLength(4);
    }

    // Invalid JSON rejected cleanly
    expect(libB.importJsonSmart('{broken').ok).toBe(false);
  });

  it('persists index across reloads, supports folder rename, lab delete, and listener notifications', () => {
    const storage = createTrackedStorage();
    const lib = new WorkspaceLibrary({ storage });
    const listener = vi.fn();
    const unsub = lib.subscribe(listener);

    const f1 = lib.createFolder('Old Folder', null)!;
    expect(lib.renameFolder(f1.id, 'Renamed Folder')).toBe(true);
    expect(lib.renameFolder(f1.id, '   ')).toBe(false);
    expect(lib.renameFolder('missing', 'X')).toBe(false);
    expect(lib.moveLabFile('missing', null)).toBe(false);

    const labA = lib.createLabFile('Lab A', f1.id);
    const labB = lib.createLabFile('Lab B', null);
    lib.setActiveFileId(labA.file.id);
    expect(lib.getActiveFile()?.id).toBe(labA.file.id);
    expect(listener).toHaveBeenCalled();

    // Reload from same storage -> folders & files restored
    const reloaded = new WorkspaceLibrary({ storage });
    expect(reloaded.getIndex().folders.map((f) => f.name)).toEqual(['Renamed Folder']);
    expect(reloaded.getIndex().activeFileId).toBe(labA.file.id);
    expect(reloaded.loadLabDocument(labA.file.id)?.name).toBe('Lab A');

    // Delete active lab -> activeFileId cleanly falls back to another existing file
    const delA = reloaded.deleteLabFile(labA.file.id);
    expect(delA.deleted).toBe(true);
    expect(delA.activeWasDeleted).toBe(true);
    expect(reloaded.deleteLabFile('missing').deleted).toBe(false);
    expect(reloaded.getIndex().files.some((f) => f.id === labB.file.id)).toBe(true);

    // Full workspace bundle export
    const fullBundle = reloaded.exportBundle(null);
    expect(fullBundle.filename).toBe('jncia-workspace.jncia-workspace.json');

    unsub();
  });
});
