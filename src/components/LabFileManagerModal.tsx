import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  canMoveFolder,
  getFolderBreadcrumb,
  type WorkspaceFolder,
  type WorkspaceIndex,
  type WorkspaceLabFile,
} from '../store/workspaceLibrary.ts';

export interface LabFileManagerModalProps {
  readonly index: WorkspaceIndex;
  readonly currentDocName: string;
  readonly currentDocIsTracked: boolean;
  readonly initialFolderId?: string | null;
  readonly onCreateFolder: (name: string, parentId: string | null) => void;
  readonly onRenameFolder: (folderId: string, nextName: string) => void;
  readonly onMoveFolder: (folderId: string, targetParentId: string | null) => void;
  readonly onDeleteFolder: (folderId: string) => void;
  readonly onCreateLab: (name: string, folderId: string | null) => void;
  readonly onSaveCurrentLabToFolder: (name: string, folderId: string | null) => void;
  readonly onOpenLab: (fileId: string) => void;
  readonly onRenameLabFile: (fileId: string, nextName: string) => void;
  readonly onMoveLabFile: (fileId: string, targetFolderId: string | null) => void;
  readonly onDuplicateLabFile: (fileId: string) => void;
  readonly onDeleteLabFile: (fileId: string) => void;
  readonly onExportLabFile: (fileId: string) => void;
  readonly onExportBundle: (folderId: string | null) => void;
  readonly onImportJson: (content: string, targetFolderId: string | null) => void;
  readonly onClose: () => void;
}

type CreateKind = 'folder' | 'lab' | 'save-current' | null;

interface EditingTarget {
  readonly kind: 'folder' | 'file';
  readonly id: string;
  readonly value: string;
}

interface MoveTarget {
  readonly kind: 'folder' | 'file';
  readonly id: string;
}

function formatFolderPath(folders: readonly WorkspaceFolder[], folderId: string | null): string {
  if (folderId === null) return 'Root';
  const trail = getFolderBreadcrumb(folders, folderId);
  return trail.length > 0 ? `Root / ${trail.map((f) => f.name).join(' / ')}` : 'Root';
}

function formatShortTime(ts: number): string {
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export const LabFileManagerModal = memo(function LabFileManagerModal({
  index,
  currentDocName,
  currentDocIsTracked,
  initialFolderId = null,
  onCreateFolder,
  onRenameFolder,
  onMoveFolder,
  onDeleteFolder,
  onCreateLab,
  onSaveCurrentLabToFolder,
  onOpenLab,
  onRenameLabFile,
  onMoveLabFile,
  onDuplicateLabFile,
  onDeleteLabFile,
  onExportLabFile,
  onExportBundle,
  onImportJson,
  onClose,
}: LabFileManagerModalProps) {
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(() => {
    if (initialFolderId && index.folders.some((f) => f.id === initialFolderId)) {
      return initialFolderId;
    }
    return null;
  });
  const [search, setSearch] = useState('');
  const [createKind, setCreateKind] = useState<CreateKind>(null);
  const [createName, setCreateName] = useState('');
  const [editing, setEditing] = useState<EditingTarget | null>(null);
  const [moving, setMoving] = useState<MoveTarget | null>(null);
  const [confirmDeleteFolderId, setConfirmDeleteFolderId] = useState<string | null>(null);

  const createInputRef = useRef<HTMLInputElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // If currently browsed folder was deleted, return safely to Root
  const validFolderId =
    currentFolderId !== null && index.folders.some((f) => f.id === currentFolderId)
      ? currentFolderId
      : null;

  useEffect(() => {
    if (createKind) {
      createInputRef.current?.focus();
      createInputRef.current?.select();
    }
  }, [createKind]);

  const editingKey = editing ? `${editing.kind}:${editing.id}` : null;

  useEffect(() => {
    if (editingKey) {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }
  }, [editingKey]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (createKind) {
          setCreateKind(null);
        } else if (editing) {
          setEditing(null);
        } else if (moving) {
          setMoving(null);
        } else if (confirmDeleteFolderId) {
          setConfirmDeleteFolderId(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [createKind, editing, moving, confirmDeleteFolderId, onClose]);

  const breadcrumb = useMemo(
    () => getFolderBreadcrumb(index.folders, validFolderId),
    [index.folders, validFolderId],
  );

  const currentFolder = validFolderId
    ? index.folders.find((f) => f.id === validFolderId) ?? null
    : null;

  const trimmedSearch = search.trim().toLowerCase();

  const visibleFolders = useMemo(() => {
    const list = trimmedSearch
      ? index.folders.filter((f) => f.name.toLowerCase().includes(trimmedSearch))
      : index.folders.filter((f) => f.parentId === validFolderId);
    return [...list].sort((a, b) => a.name.localeCompare(b.name));
  }, [index.folders, validFolderId, trimmedSearch]);

  const visibleFiles = useMemo(() => {
    const list = trimmedSearch
      ? index.files.filter((f) => f.name.toLowerCase().includes(trimmedSearch))
      : index.files.filter((f) => f.folderId === validFolderId);
    return [...list].sort((a, b) => b.updatedAt - a.updatedAt);
  }, [index.files, validFolderId, trimmedSearch]);

  const folderCounts = useMemo(() => {
    const map = new Map<string, { folders: number; files: number }>();
    for (const f of index.folders) {
      if (f.parentId !== null) {
        const cur = map.get(f.parentId) ?? { folders: 0, files: 0 };
        cur.folders += 1;
        map.set(f.parentId, cur);
      }
    }
    for (const file of index.files) {
      if (file.folderId !== null) {
        const cur = map.get(file.folderId) ?? { folders: 0, files: 0 };
        cur.files += 1;
        map.set(file.folderId, cur);
      }
    }
    return map;
  }, [index.folders, index.files]);

  const allFolderOptions = useMemo(() => {
    return index.folders
      .map((f) => ({
        id: f.id,
        label: formatFolderPath(index.folders, f.id),
      }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [index.folders]);

  const startCreate = (kind: CreateKind) => {
    setEditing(null);
    setMoving(null);
    setConfirmDeleteFolderId(null);
    setCreateKind(kind);
    if (kind === 'folder') {
      setCreateName('');
    } else if (kind === 'lab') {
      setCreateName('New JNCIA Lab');
    } else if (kind === 'save-current') {
      setCreateName(currentDocName || 'Saved JNCIA Lab');
    }
  };

  const handleSubmitCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = createName.trim();
    if (!trimmed) return;
    if (createKind === 'folder') {
      onCreateFolder(trimmed, validFolderId);
    } else if (createKind === 'lab') {
      onCreateLab(trimmed, validFolderId);
      onClose();
    } else if (createKind === 'save-current') {
      onSaveCurrentLabToFolder(trimmed, validFolderId);
    }
    setCreateKind(null);
    setCreateName('');
  };

  const handleCommitRename = () => {
    if (!editing) return;
    const trimmed = editing.value.trim();
    if (trimmed.length > 0) {
      if (editing.kind === 'folder') {
        onRenameFolder(editing.id, trimmed);
      } else {
        onRenameLabFile(editing.id, trimmed);
      }
    }
    setEditing(null);
  };

  const handleFileImportChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onImportJson(reader.result, validFolderId);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const renderMoveSelect = (target: MoveTarget, currentParentId: string | null) => (
    <select
      className="fm-move-select"
      aria-label="Move destination folder"
      data-testid={`fm-move-select-${target.id}`}
      value={currentParentId ?? '__root__'}
      onChange={(e) => {
        const dest = e.target.value === '__root__' ? null : e.target.value;
        if (target.kind === 'folder') {
          onMoveFolder(target.id, dest);
        } else {
          onMoveLabFile(target.id, dest);
        }
        setMoving(null);
      }}
      onBlur={() => setMoving(null)}
      autoFocus
    >
      <option value="__root__">Root</option>
      {allFolderOptions
        .filter((opt) =>
          target.kind === 'folder' ? canMoveFolder(index.folders, target.id, opt.id) : true,
        )
        .map((opt) => (
          <option key={opt.id} value={opt.id}>
            {opt.label}
          </option>
        ))}
    </select>
  );

  const renderFolderRow = (folder: WorkspaceFolder) => {
    const counts = folderCounts.get(folder.id) ?? { folders: 0, files: 0 };
    const isEmpty = counts.folders === 0 && counts.files === 0;
    const isEditing = editing?.kind === 'folder' && editing.id === folder.id;
    const isMoving = moving?.kind === 'folder' && moving.id === folder.id;
    const isConfirmingDelete = confirmDeleteFolderId === folder.id;

    return (
      <div
        key={folder.id}
        className="fm-row fm-row-folder"
        data-testid={`fm-folder-${folder.id}`}
      >
        <div className="fm-row-main">
          <svg
            className="fm-icon fm-icon-folder"
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            aria-hidden="true"
          >
            <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
          </svg>
          {isEditing ? (
            <input
              ref={renameInputRef}
              type="text"
              className="fm-inline-input"
              data-testid={`fm-rename-input-${folder.id}`}
              value={editing.value}
              onChange={(e) => setEditing({ ...editing, value: e.target.value })}
              onBlur={handleCommitRename}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleCommitRename();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setEditing(null);
                }
              }}
            />
          ) : (
            <button
              type="button"
              className="fm-name-btn"
              data-testid={`fm-open-folder-${folder.id}`}
              onClick={() => {
                setSearch('');
                setCurrentFolderId(folder.id);
              }}
            >
              <span>{folder.name}</span>
              {trimmedSearch && (
                <span className="fm-subpath mono">
                  {formatFolderPath(index.folders, folder.parentId)}
                </span>
              )}
            </button>
          )}
        </div>

        <span className="fm-row-meta mono">
          {counts.folders > 0 ? `${counts.folders}d · ` : ''}
          {counts.files} {counts.files === 1 ? 'lab' : 'labs'}
        </span>

        <div className="fm-row-actions">
          {isMoving ? (
            renderMoveSelect({ kind: 'folder', id: folder.id }, folder.parentId)
          ) : isConfirmingDelete ? (
            <>
              <span className="fm-confirm-label">Delete all?</span>
              <button
                type="button"
                className="btn btn-compact btn-danger-ghost"
                data-testid={`fm-confirm-delete-folder-${folder.id}`}
                onClick={() => {
                  onDeleteFolder(folder.id);
                  setConfirmDeleteFolderId(null);
                }}
              >
                Confirm
              </button>
              <button
                type="button"
                className="btn btn-compact"
                onClick={() => setConfirmDeleteFolderId(null)}
              >
                Cancel
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="btn btn-compact"
                data-testid={`fm-rename-folder-${folder.id}`}
                onClick={() => setEditing({ kind: 'folder', id: folder.id, value: folder.name })}
              >
                Rename
              </button>
              <button
                type="button"
                className="btn btn-compact"
                data-testid={`fm-move-folder-${folder.id}`}
                onClick={() => setMoving({ kind: 'folder', id: folder.id })}
              >
                Move
              </button>
              <button
                type="button"
                className="btn btn-compact"
                title="Export folder bundle (.jncia-workspace.json)"
                onClick={() => onExportBundle(folder.id)}
              >
                Export
              </button>
              <button
                type="button"
                className="btn btn-compact btn-danger-ghost"
                data-testid={`fm-delete-folder-${folder.id}`}
                onClick={() => {
                  if (isEmpty) {
                    onDeleteFolder(folder.id);
                  } else {
                    setConfirmDeleteFolderId(folder.id);
                  }
                }}
              >
                Delete
              </button>
            </>
          )}
        </div>
      </div>
    );
  };

  const renderFileRow = (file: WorkspaceLabFile) => {
    const isActive = index.activeFileId === file.id;
    const isEditing = editing?.kind === 'file' && editing.id === file.id;
    const isMoving = moving?.kind === 'file' && moving.id === file.id;

    return (
      <div
        key={file.id}
        className={`fm-row fm-row-file ${isActive ? 'active' : ''}`}
        data-testid={`fm-file-${file.id}`}
      >
        <div className="fm-row-main">
          <svg
            className="fm-icon fm-icon-file"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            aria-hidden="true"
          >
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
            <path d="M14 2v6h6" />
          </svg>
          {isEditing ? (
            <input
              ref={renameInputRef}
              type="text"
              className="fm-inline-input"
              data-testid={`fm-rename-input-${file.id}`}
              value={editing.value}
              onChange={(e) => setEditing({ ...editing, value: e.target.value })}
              onBlur={handleCommitRename}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleCommitRename();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setEditing(null);
                }
              }}
            />
          ) : (
            <button
              type="button"
              className="fm-name-btn"
              data-testid={`fm-open-file-${file.id}`}
              onClick={() => {
                onOpenLab(file.id);
                onClose();
              }}
            >
              <span>{file.name}</span>
              {isActive && <span className="fm-active-badge">OPEN</span>}
              {trimmedSearch && (
                <span className="fm-subpath mono">
                  {formatFolderPath(index.folders, file.folderId)}
                </span>
              )}
            </button>
          )}
        </div>

        <span className="fm-row-meta mono">
          {file.nodeCount}n · {file.linkCount}l · {formatShortTime(file.updatedAt)}
        </span>

        <div className="fm-row-actions">
          {isMoving ? (
            renderMoveSelect({ kind: 'file', id: file.id }, file.folderId)
          ) : (
            <>
              <button
                type="button"
                className="btn btn-compact"
                data-testid={`fm-rename-file-${file.id}`}
                onClick={() => setEditing({ kind: 'file', id: file.id, value: file.name })}
              >
                Rename
              </button>
              <button
                type="button"
                className="btn btn-compact"
                data-testid={`fm-move-file-${file.id}`}
                onClick={() => setMoving({ kind: 'file', id: file.id })}
              >
                Move
              </button>
              <button
                type="button"
                className="btn btn-compact"
                onClick={() => onDuplicateLabFile(file.id)}
              >
                Copy
              </button>
              <button
                type="button"
                className="btn btn-compact"
                data-testid={`fm-export-file-${file.id}`}
                title={`Export ${file.name} as JSON`}
                onClick={() => onExportLabFile(file.id)}
              >
                Export
              </button>
              <button
                type="button"
                className="btn btn-compact btn-danger-ghost"
                data-testid={`fm-delete-file-${file.id}`}
                onClick={() => onDeleteLabFile(file.id)}
              >
                Delete
              </button>
            </>
          )}
        </div>
      </div>
    );
  };

  return (
    <div
      className="connect-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Lab File Manager"
      data-testid="lab-file-manager-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="fm-modal">
        <div className="fm-header">
          <div className="fm-header-left">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
              <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
            </svg>
            <h3>Lab File Manager</h3>
            <span className="muted mono">
              {index.folders.length}f · {index.files.length} labs
            </span>
          </div>
          <div className="fm-header-actions">
            <button
              type="button"
              className="btn btn-compact"
              data-testid="fm-import-btn"
              onClick={() => fileInputRef.current?.click()}
            >
              Import JSON
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              className="sr-only"
              aria-label="Import lab or workspace JSON"
              onChange={handleFileImportChange}
            />
            <button
              type="button"
              className="btn btn-compact"
              data-testid="fm-export-workspace-btn"
              title="Export all folders and labs as a backup bundle"
              onClick={() => onExportBundle(null)}
            >
              Backup All
            </button>
            <button
              type="button"
              className="terminal-tab-close"
              aria-label="Close Lab File Manager"
              onClick={onClose}
            >
              ×
            </button>
          </div>
        </div>

        <div className="fm-toolbar">
          <nav className="fm-breadcrumbs" aria-label="Folder path">
            <button
              type="button"
              className={`fm-crumb ${validFolderId === null ? 'current' : ''}`}
              data-testid="fm-crumb-root"
              onClick={() => {
                setSearch('');
                setCurrentFolderId(null);
              }}
            >
              Root
            </button>
            {breadcrumb.map((folder) => (
              <span key={folder.id} className="fm-crumb-wrap">
                <span className="fm-crumb-sep" aria-hidden="true">/</span>
                <button
                  type="button"
                  className={`fm-crumb ${folder.id === validFolderId ? 'current' : ''}`}
                  data-testid={`fm-crumb-${folder.id}`}
                  onClick={() => {
                    setSearch('');
                    setCurrentFolderId(folder.id);
                  }}
                >
                  {folder.name}
                </button>
              </span>
            ))}
          </nav>

          <div className="fm-toolbar-right">
            <input
              type="search"
              className="fm-search-input"
              placeholder="Search labs..."
              aria-label="Search labs and folders"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <button
              type="button"
              className="btn btn-compact"
              data-testid="fm-new-folder-btn"
              onClick={() => startCreate('folder')}
            >
              + Folder
            </button>
            <button
              type="button"
              className="btn btn-primary btn-compact"
              data-testid="fm-new-lab-btn"
              onClick={() => startCreate('lab')}
            >
              + New Lab
            </button>
            {!currentDocIsTracked && (
              <button
                type="button"
                className="btn btn-compact"
                data-testid="fm-save-current-btn"
                onClick={() => startCreate('save-current')}
              >
                Save Current
              </button>
            )}
          </div>
        </div>

        {createKind && (
          <form className="fm-create-bar" onSubmit={handleSubmitCreate}>
            <span className="fm-create-label">
              {createKind === 'folder'
                ? 'New Folder:'
                : createKind === 'lab'
                  ? 'New Lab File:'
                  : 'Save Active Lab As:'}
            </span>
            <input
              ref={createInputRef}
              type="text"
              className="fm-inline-input"
              data-testid="fm-create-input"
              placeholder={createKind === 'folder' ? 'e.g. JN0-106 / Static Routing' : 'e.g. Core PTP Lab'}
              value={createName}
              maxLength={80}
              onChange={(e) => setCreateName(e.target.value)}
            />
            <button
              type="submit"
              className="btn btn-primary btn-compact"
              data-testid="fm-create-submit"
              disabled={createName.trim().length === 0}
            >
              {createKind === 'lab' ? 'Create & Open' : 'Save'}
            </button>
            <button
              type="button"
              className="btn btn-compact"
              onClick={() => setCreateKind(null)}
            >
              Cancel
            </button>
          </form>
        )}

        <div className="fm-list" role="region" aria-label="Folders and lab files">
          {!trimmedSearch && currentFolder && (
            <button
              type="button"
              className="fm-row fm-row-parent"
              data-testid="fm-parent-folder"
              onClick={() => setCurrentFolderId(currentFolder.parentId)}
            >
              <span className="mono">..</span>
              <span className="muted">Up to parent folder</span>
            </button>
          )}

          {visibleFolders.map(renderFolderRow)}
          {visibleFiles.map(renderFileRow)}

          {visibleFolders.length === 0 && visibleFiles.length === 0 && (
            <div className="fm-empty" role="status">
              <p className="muted">
                {trimmedSearch
                  ? `No folders or labs matching "${search}".`
                  : 'This folder is empty. Create a new lab file or subfolder to organize topologies.'}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
});

export default LabFileManagerModal;
