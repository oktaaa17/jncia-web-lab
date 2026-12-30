import { validateLabDocument } from '../engine/topologyValidation.ts';
import type { LabDocument } from '../engine/types.ts';
import { createDefaultLabDocument } from './labStoreCore.ts';
import {
  buildExportFilename,
  importLabFromJson,
  type StorageLike,
} from './persistence.ts';

export const WORKSPACE_INDEX_KEY = 'jncia-web-lab:workspace-index:v1';
export const WORKSPACE_LAB_PREFIX = 'jncia-web-lab:lab:';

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

export interface WorkspaceIndex {
  readonly schemaVersion: 1;
  readonly activeFileId: string | null;
  readonly folders: readonly WorkspaceFolder[];
  readonly files: readonly WorkspaceLabFile[];
}

export interface WorkspaceBundle {
  readonly schemaVersion: 1;
  readonly kind: 'jncia-workspace-bundle';
  readonly exportedAt: number;
  readonly name: string;
  readonly folders: readonly WorkspaceFolder[];
  readonly files: readonly WorkspaceLabFile[];
  readonly documents: Readonly<Record<string, LabDocument>>;
}

export type SmartImportResult =
  | {
      readonly ok: true;
      readonly kind: 'lab';
      readonly file: WorkspaceLabFile;
      readonly document: LabDocument;
    }
  | {
      readonly ok: true;
      readonly kind: 'bundle';
      readonly folderCount: number;
      readonly fileCount: number;
      readonly firstOpened?: { readonly file: WorkspaceLabFile; readonly document: LabDocument };
    }
  | { readonly ok: false; readonly errors: readonly string[] };

function getDefaultStorage(): StorageLike | undefined {
  if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
    try {
      return globalThis.localStorage;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

let idCounter = 0;
function makeId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter.toString(36)}`;
}

function labPayloadKey(fileId: string): string {
  return `${WORKSPACE_LAB_PREFIX}${fileId}`;
}

export function canMoveFolder(
  folders: readonly WorkspaceFolder[],
  folderId: string,
  targetParentId: string | null,
): boolean {
  if (targetParentId === null) return true;
  if (folderId === targetParentId) return false;
  const byId = new Map(folders.map((f) => [f.id, f]));
  let cursor: string | null = targetParentId;
  const visited = new Set<string>();
  while (cursor !== null) {
    if (cursor === folderId) return false;
    if (visited.has(cursor)) return false;
    visited.add(cursor);
    cursor = byId.get(cursor)?.parentId ?? null;
  }
  return byId.has(targetParentId);
}

export function getFolderBreadcrumb(
  folders: readonly WorkspaceFolder[],
  folderId: string | null,
): WorkspaceFolder[] {
  if (folderId === null) return [];
  const byId = new Map(folders.map((f) => [f.id, f]));
  const trail: WorkspaceFolder[] = [];
  const seen = new Set<string>();
  let cur: string | null = folderId;
  while (cur !== null && !seen.has(cur)) {
    seen.add(cur);
    const folder = byId.get(cur);
    if (!folder) break;
    trail.unshift(folder);
    cur = folder.parentId;
  }
  return trail;
}

export function getDescendantFolderIds(
  folders: readonly WorkspaceFolder[],
  rootFolderId: string,
): Set<string> {
  const result = new Set<string>([rootFolderId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of folders) {
      if (f.parentId !== null && result.has(f.parentId) && !result.has(f.id)) {
        result.add(f.id);
        grew = true;
      }
    }
  }
  return result;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseWorkspaceIndex(raw: string | null): WorkspaceIndex | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || parsed['schemaVersion'] !== 1) return null;
  if (!Array.isArray(parsed['folders']) || !Array.isArray(parsed['files'])) return null;

  const folders: WorkspaceFolder[] = [];
  for (const item of parsed['folders']) {
    if (
      isRecord(item) &&
      typeof item['id'] === 'string' &&
      typeof item['name'] === 'string' &&
      (typeof item['parentId'] === 'string' || item['parentId'] === null)
    ) {
      folders.push({
        id: item['id'],
        name: item['name'],
        parentId: item['parentId'],
        createdAt: typeof item['createdAt'] === 'number' ? item['createdAt'] : Date.now(),
        updatedAt: typeof item['updatedAt'] === 'number' ? item['updatedAt'] : Date.now(),
      });
    }
  }

  const folderIds = new Set(folders.map((f) => f.id));
  const files: WorkspaceLabFile[] = [];
  for (const item of parsed['files']) {
    if (
      isRecord(item) &&
      typeof item['id'] === 'string' &&
      typeof item['name'] === 'string' &&
      (typeof item['folderId'] === 'string' || item['folderId'] === null)
    ) {
      const folderId =
        item['folderId'] !== null && folderIds.has(item['folderId']) ? item['folderId'] : null;
      files.push({
        id: item['id'],
        name: item['name'],
        folderId,
        nodeCount: typeof item['nodeCount'] === 'number' ? item['nodeCount'] : 0,
        linkCount: typeof item['linkCount'] === 'number' ? item['linkCount'] : 0,
        ...(typeof item['activeLabId'] === 'string' ? { activeLabId: item['activeLabId'] } : {}),
        createdAt: typeof item['createdAt'] === 'number' ? item['createdAt'] : Date.now(),
        updatedAt: typeof item['updatedAt'] === 'number' ? item['updatedAt'] : Date.now(),
      });
    }
  }

  const activeRaw = parsed['activeFileId'];
  const activeFileId =
    typeof activeRaw === 'string' && files.some((f) => f.id === activeRaw) ? activeRaw : null;

  return {
    schemaVersion: 1,
    activeFileId,
    folders,
    files,
  };
}

export class WorkspaceLibrary {
  private readonly storage?: StorageLike;
  private readonly now: () => number;
  private index: WorkspaceIndex;
  private readonly memoryPayloads = new Map<string, LabDocument>();
  private readonly listeners = new Set<() => void>();

  constructor(options: {
    readonly storage?: StorageLike;
    readonly seedDocument?: LabDocument;
    readonly now?: () => number;
  } = {}) {
    this.storage = options.storage ?? getDefaultStorage();
    this.now = options.now ?? (() => Date.now());

    const loaded = this.readIndexFromStorage();
    if (loaded) {
      this.index = loaded;
    } else {
      const seed = options.seedDocument ?? createDefaultLabDocument();
      const ts = this.now();
      const initialId = seed.id || makeId('lab');
      const seededDoc: LabDocument = { ...seed, id: initialId };
      const initialFile: WorkspaceLabFile = {
        id: initialId,
        name: seededDoc.name,
        folderId: null,
        nodeCount: seededDoc.nodes.length,
        linkCount: seededDoc.links.length,
        ...(seededDoc.activeLabId ? { activeLabId: seededDoc.activeLabId } : {}),
        createdAt: ts,
        updatedAt: ts,
      };
      this.index = {
        schemaVersion: 1,
        activeFileId: initialId,
        folders: [],
        files: [initialFile],
      };
      this.writeLabPayload(initialId, seededDoc);
      this.writeIndexToStorage();
    }
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getIndex = (): WorkspaceIndex => this.index;

  getActiveFile(): WorkspaceLabFile | undefined {
    if (!this.index.activeFileId) return undefined;
    return this.index.files.find((f) => f.id === this.index.activeFileId);
  }

  loadLabDocument(fileId: string): LabDocument | null {
    const inMem = this.memoryPayloads.get(fileId);
    if (inMem) return inMem;
    if (!this.storage) return null;
    try {
      const raw = this.storage.getItem(labPayloadKey(fileId));
      if (!raw) return null;
      const parsed = importLabFromJson(raw);
      if (!parsed.ok) return null;
      this.memoryPayloads.set(fileId, parsed.document);
      return parsed.document;
    } catch {
      return null;
    }
  }

  /**
   * Syncs edits to the currently active file using O(1) payload write (never touches inactive labs).
   * Only writes the metadata index if name/counts/activeLabId actually changed.
   */
  syncActiveDocument(doc: LabDocument): void {
    const activeId = this.index.activeFileId;
    if (!activeId) return;
    const existing = this.index.files.find((f) => f.id === activeId);
    if (!existing) return;

    const alignedDoc: LabDocument = doc.id === activeId ? doc : { ...doc, id: activeId };
    this.writeLabPayload(activeId, alignedDoc);

    const metaChanged =
      existing.name !== alignedDoc.name ||
      existing.nodeCount !== alignedDoc.nodes.length ||
      existing.linkCount !== alignedDoc.links.length ||
      existing.activeLabId !== alignedDoc.activeLabId;

    if (metaChanged) {
      const ts = this.now();
      this.updateIndex({
        ...this.index,
        files: this.index.files.map((f) =>
          f.id === activeId
            ? {
                ...f,
                name: alignedDoc.name,
                nodeCount: alignedDoc.nodes.length,
                linkCount: alignedDoc.links.length,
                ...(alignedDoc.activeLabId ? { activeLabId: alignedDoc.activeLabId } : {}),
                updatedAt: ts,
              }
            : f,
        ),
      });
    }
  }

  setActiveFileId(fileId: string | null): void {
    if (fileId !== null && !this.index.files.some((f) => f.id === fileId)) return;
    if (this.index.activeFileId === fileId) return;
    this.updateIndex({
      ...this.index,
      activeFileId: fileId,
    });
  }

  createFolder(name: string, parentId: string | null = null): WorkspaceFolder | null {
    const trimmed = name.trim();
    if (trimmed.length === 0) return null;
    if (parentId !== null && !this.index.folders.some((f) => f.id === parentId)) {
      return null;
    }
    const ts = this.now();
    const folder: WorkspaceFolder = {
      id: makeId('fld'),
      name: trimmed,
      parentId,
      createdAt: ts,
      updatedAt: ts,
    };
    this.updateIndex({
      ...this.index,
      folders: [...this.index.folders, folder],
    });
    return folder;
  }

  renameFolder(folderId: string, nextName: string): boolean {
    const trimmed = nextName.trim();
    if (trimmed.length === 0) return false;
    const exists = this.index.folders.some((f) => f.id === folderId);
    if (!exists) return false;
    const ts = this.now();
    this.updateIndex({
      ...this.index,
      folders: this.index.folders.map((f) =>
        f.id === folderId ? { ...f, name: trimmed, updatedAt: ts } : f,
      ),
    });
    return true;
  }

  moveFolder(folderId: string, targetParentId: string | null): boolean {
    if (!this.index.folders.some((f) => f.id === folderId)) return false;
    if (!canMoveFolder(this.index.folders, folderId, targetParentId)) return false;
    const ts = this.now();
    this.updateIndex({
      ...this.index,
      folders: this.index.folders.map((f) =>
        f.id === folderId ? { ...f, parentId: targetParentId, updatedAt: ts } : f,
      ),
    });
    return true;
  }

  deleteFolder(folderId: string): {
    readonly removedFolderIds: readonly string[];
    readonly removedFileIds: readonly string[];
    readonly activeWasDeleted: boolean;
  } {
    if (!this.index.folders.some((f) => f.id === folderId)) {
      return { removedFolderIds: [], removedFileIds: [], activeWasDeleted: false };
    }
    const toRemoveFolders = getDescendantFolderIds(this.index.folders, folderId);
    const removedFiles = this.index.files.filter(
      (f) => f.folderId !== null && toRemoveFolders.has(f.folderId),
    );
    const removedFileIdSet = new Set(removedFiles.map((f) => f.id));

    for (const fileId of removedFileIdSet) {
      this.removeLabPayload(fileId);
    }

    const activeWasDeleted =
      this.index.activeFileId !== null && removedFileIdSet.has(this.index.activeFileId);
    const nextFiles = this.index.files.filter((f) => !removedFileIdSet.has(f.id));

    this.updateIndex({
      ...this.index,
      activeFileId: activeWasDeleted ? (nextFiles[0]?.id ?? null) : this.index.activeFileId,
      folders: this.index.folders.filter((f) => !toRemoveFolders.has(f.id)),
      files: nextFiles,
    });

    return {
      removedFolderIds: [...toRemoveFolders],
      removedFileIds: [...removedFileIdSet],
      activeWasDeleted,
    };
  }

  createLabFile(
    name: string,
    folderId: string | null = null,
    baseDoc?: LabDocument,
  ): { readonly file: WorkspaceLabFile; readonly document: LabDocument } {
    const safeFolderId =
      folderId !== null && this.index.folders.some((f) => f.id === folderId) ? folderId : null;
    const trimmed = name.trim() || 'Untitled JNCIA Lab';
    const ts = this.now();
    const id = makeId('lab');
    const source = baseDoc ?? createDefaultLabDocument();
    const doc: LabDocument = {
      ...source,
      schemaVersion: 1,
      id,
      name: trimmed,
    };
    const file: WorkspaceLabFile = {
      id,
      name: trimmed,
      folderId: safeFolderId,
      nodeCount: doc.nodes.length,
      linkCount: doc.links.length,
      ...(doc.activeLabId ? { activeLabId: doc.activeLabId } : {}),
      createdAt: ts,
      updatedAt: ts,
    };

    this.writeLabPayload(id, doc);
    this.updateIndex({
      ...this.index,
      activeFileId: id,
      files: [...this.index.files, file],
    });
    return { file, document: doc };
  }

  renameLabFile(fileId: string, nextName: string): boolean {
    const trimmed = nextName.trim();
    if (trimmed.length === 0) return false;
    const file = this.index.files.find((f) => f.id === fileId);
    if (!file) return false;

    const doc = this.loadLabDocument(fileId);
    if (doc) {
      this.writeLabPayload(fileId, { ...doc, name: trimmed });
    }
    const ts = this.now();
    this.updateIndex({
      ...this.index,
      files: this.index.files.map((f) =>
        f.id === fileId ? { ...f, name: trimmed, updatedAt: ts } : f,
      ),
    });
    return true;
  }

  moveLabFile(fileId: string, targetFolderId: string | null): boolean {
    if (!this.index.files.some((f) => f.id === fileId)) return false;
    if (targetFolderId !== null && !this.index.folders.some((f) => f.id === targetFolderId)) {
      return false;
    }
    const ts = this.now();
    this.updateIndex({
      ...this.index,
      files: this.index.files.map((f) =>
        f.id === fileId ? { ...f, folderId: targetFolderId, updatedAt: ts } : f,
      ),
    });
    return true;
  }

  duplicateLabFile(
    fileId: string,
  ): { readonly file: WorkspaceLabFile; readonly document: LabDocument } | null {
    const existing = this.index.files.find((f) => f.id === fileId);
    if (!existing) return null;
    const doc = this.loadLabDocument(fileId) ?? createDefaultLabDocument();
    return this.createLabFile(`${existing.name} (Copy)`, existing.folderId, doc);
  }

  deleteLabFile(fileId: string): { readonly deleted: boolean; readonly activeWasDeleted: boolean } {
    if (!this.index.files.some((f) => f.id === fileId)) {
      return { deleted: false, activeWasDeleted: false };
    }
    this.removeLabPayload(fileId);
    const activeWasDeleted = this.index.activeFileId === fileId;
    const nextFiles = this.index.files.filter((f) => f.id !== fileId);
    this.updateIndex({
      ...this.index,
      activeFileId: activeWasDeleted ? (nextFiles[0]?.id ?? null) : this.index.activeFileId,
      files: nextFiles,
    });
    return { deleted: true, activeWasDeleted };
  }

  exportLabFile(fileId: string): { readonly filename: string; readonly json: string } | null {
    const file = this.index.files.find((f) => f.id === fileId);
    if (!file) return null;
    const doc = this.loadLabDocument(fileId);
    if (!doc) return null;
    const synced: LabDocument = doc.name === file.name ? doc : { ...doc, name: file.name };
    return {
      filename: buildExportFilename(synced.name, '.json'),
      json: JSON.stringify(synced, null, 2),
    };
  }

  exportBundle(folderId: string | null = null): { readonly filename: string; readonly json: string } {
    let foldersToExport: WorkspaceFolder[];
    let filesToExport: WorkspaceLabFile[];
    let bundleName: string;

    if (folderId === null) {
      foldersToExport = [...this.index.folders];
      filesToExport = [...this.index.files];
      bundleName = 'jncia-workspace';
    } else {
      const rootFolder = this.index.folders.find((f) => f.id === folderId);
      const ids = getDescendantFolderIds(this.index.folders, folderId);
      foldersToExport = this.index.folders
        .filter((f) => ids.has(f.id))
        .map((f) => (f.id === folderId ? { ...f, parentId: null } : f));
      filesToExport = this.index.files.filter(
        (f) => f.folderId !== null && ids.has(f.folderId),
      );
      bundleName = rootFolder ? rootFolder.name : 'jncia-folder';
    }

    const documents: Record<string, LabDocument> = {};
    for (const f of filesToExport) {
      const doc = this.loadLabDocument(f.id);
      if (doc) {
        documents[f.id] = doc;
      }
    }

    const bundle: WorkspaceBundle = {
      schemaVersion: 1,
      kind: 'jncia-workspace-bundle',
      exportedAt: this.now(),
      name: bundleName,
      folders: foldersToExport,
      files: filesToExport,
      documents,
    };

    return {
      filename: buildExportFilename(bundleName, '.jncia-workspace.json'),
      json: JSON.stringify(bundle, null, 2),
    };
  }

  importJsonSmart(rawJson: string, targetFolderId: string | null = null): SmartImportResult {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch (err) {
      return {
        ok: false,
        errors: [`Invalid JSON syntax: ${err instanceof Error ? err.message : String(err)}`],
      };
    }

    // Detect workspace/folder bundle
    if (
      isRecord(parsed) &&
      parsed['kind'] === 'jncia-workspace-bundle' &&
      parsed['schemaVersion'] === 1 &&
      Array.isArray(parsed['folders']) &&
      Array.isArray(parsed['files']) &&
      isRecord(parsed['documents'])
    ) {
      const safeRoot =
        targetFolderId !== null && this.index.folders.some((f) => f.id === targetFolderId)
          ? targetFolderId
          : null;
      const folderIdMap = new Map<string, string>();
      const ts = this.now();
      const newFolders: WorkspaceFolder[] = [];

      for (const rawF of parsed['folders']) {
        if (!isRecord(rawF) || typeof rawF['id'] !== 'string' || typeof rawF['name'] !== 'string') {
          continue;
        }
        folderIdMap.set(rawF['id'], makeId('fld'));
      }

      for (const rawF of parsed['folders']) {
        if (!isRecord(rawF) || typeof rawF['id'] !== 'string' || typeof rawF['name'] !== 'string') {
          continue;
        }
        const mappedId = folderIdMap.get(rawF['id']);
        if (!mappedId) continue;
        const origParent = typeof rawF['parentId'] === 'string' ? rawF['parentId'] : null;
        const mappedParent = origParent ? (folderIdMap.get(origParent) ?? safeRoot) : safeRoot;
        newFolders.push({
          id: mappedId,
          name: rawF['name'].trim() || 'Imported Folder',
          parentId: mappedParent,
          createdAt: ts,
          updatedAt: ts,
        });
      }

      const newFiles: WorkspaceLabFile[] = [];
      const docsMap = parsed['documents'];
      let firstOpened: { readonly file: WorkspaceLabFile; readonly document: LabDocument } | undefined;

      for (const rawFile of parsed['files']) {
        if (
          !isRecord(rawFile) ||
          typeof rawFile['id'] !== 'string' ||
          typeof rawFile['name'] !== 'string'
        ) {
          continue;
        }
        const rawDoc = docsMap[rawFile['id']];
        const validation = validateLabDocument(rawDoc);
        if (!validation.valid) continue;

        const newId = makeId('lab');
        const origFolder = typeof rawFile['folderId'] === 'string' ? rawFile['folderId'] : null;
        const mappedFolder = origFolder ? (folderIdMap.get(origFolder) ?? safeRoot) : safeRoot;
        const doc: LabDocument = {
          ...validation.document,
          id: newId,
          name: rawFile['name'].trim() || validation.document.name,
        };
        const file: WorkspaceLabFile = {
          id: newId,
          name: doc.name,
          folderId: mappedFolder,
          nodeCount: doc.nodes.length,
          linkCount: doc.links.length,
          ...(doc.activeLabId ? { activeLabId: doc.activeLabId } : {}),
          createdAt: ts,
          updatedAt: ts,
        };
        this.writeLabPayload(newId, doc);
        newFiles.push(file);
        if (!firstOpened) {
          firstOpened = { file, document: doc };
        }
      }

      if (newFolders.length === 0 && newFiles.length === 0) {
        return { ok: false, errors: ['Workspace bundle contained no valid folders or labs.'] };
      }

      this.updateIndex({
        ...this.index,
        activeFileId: firstOpened ? firstOpened.file.id : this.index.activeFileId,
        folders: [...this.index.folders, ...newFolders],
        files: [...this.index.files, ...newFiles],
      });

      return {
        ok: true,
        kind: 'bundle',
        folderCount: newFolders.length,
        fileCount: newFiles.length,
        ...(firstOpened ? { firstOpened } : {}),
      };
    }

    // Fallback: standard single LabDocument (schemaVersion 1)
    const validation = validateLabDocument(parsed);
    if (!validation.valid) {
      return { ok: false, errors: validation.errors };
    }
    const created = this.createLabFile(validation.document.name, targetFolderId, validation.document);
    return {
      ok: true,
      kind: 'lab',
      file: created.file,
      document: created.document,
    };
  }

  private readIndexFromStorage(): WorkspaceIndex | null {
    if (!this.storage) return null;
    try {
      return parseWorkspaceIndex(this.storage.getItem(WORKSPACE_INDEX_KEY));
    } catch {
      return null;
    }
  }

  private writeIndexToStorage(): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(WORKSPACE_INDEX_KEY, JSON.stringify(this.index));
    } catch {
      // Ignore storage quota errors safely
    }
  }

  private writeLabPayload(fileId: string, doc: LabDocument): void {
    this.memoryPayloads.set(fileId, doc);
    if (!this.storage) return;
    try {
      this.storage.setItem(labPayloadKey(fileId), JSON.stringify(doc));
    } catch {
      // Ignore storage quota errors safely
    }
  }

  private removeLabPayload(fileId: string): void {
    this.memoryPayloads.delete(fileId);
    if (!this.storage) return;
    try {
      this.storage.removeItem(labPayloadKey(fileId));
    } catch {
      // Ignore storage errors safely
    }
  }

  private updateIndex(next: WorkspaceIndex): void {
    this.index = next;
    this.writeIndexToStorage();
    for (const listener of this.listeners) {
      listener();
    }
  }
}
