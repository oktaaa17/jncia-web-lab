import { memo, useEffect, useRef, useState } from 'react';
import type { GradeReport } from '../engine/types.ts';

export interface TopBarProps {
  readonly labName: string;
  readonly activeFolderPath?: string;
  readonly nodeCount: number;
  readonly linkCount: number;
  readonly zoom: number;
  readonly gradeReport: GradeReport | null;
  readonly labDrawerOpen: boolean;
  readonly inspectorOpen: boolean;
  readonly fileManagerOpen?: boolean;
  readonly hasSelectedNode: boolean;
  readonly onRenameLab?: (nextName: string) => void;
  readonly onOpenFileManager?: () => void;
  readonly onToggleLabDrawer: () => void;
  readonly onToggleInspector: () => void;
  readonly onResetView: () => void;
}

export const TopBar = memo(function TopBar({
  labName,
  activeFolderPath,
  nodeCount,
  linkCount,
  zoom,
  gradeReport,
  labDrawerOpen,
  inspectorOpen,
  fileManagerOpen = false,
  hasSelectedNode,
  onRenameLab,
  onOpenFileManager,
  onToggleLabDrawer,
  onToggleInspector,
  onResetView,
}: TopBarProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(labName);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!editing) {
      setDraft(labName);
    }
  }, [labName, editing]);

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing]);

  const commitRename = () => {
    setEditing(false);
    const trimmed = draft.trim();
    if (trimmed.length > 0 && trimmed !== labName) {
      onRenameLab?.(trimmed);
    } else {
      setDraft(labName);
    }
  };

  const cancelRename = () => {
    setEditing(false);
    setDraft(labName);
  };

  return (
    <header className="topbar" role="banner">
      <div className="topbar-left">
        <span className="brand-mark-sm" aria-hidden="true">JN</span>
        <h1 className="topbar-title">JNCIA Web Lab</h1>
        <span className="topbar-sep" aria-hidden="true">/</span>

        {onOpenFileManager && (
          <button
            type="button"
            className={`topbar-folder-btn ${fileManagerOpen ? 'active' : ''}`}
            data-testid="topbar-files-btn"
            onClick={onOpenFileManager}
            title={
              activeFolderPath
                ? `Lab Files (${activeFolderPath}) — click to manage folders & labs`
                : 'Open Lab File Manager (folders & saved labs)'
            }
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
              <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
            </svg>
            {activeFolderPath && <span className="topbar-folder-path">{activeFolderPath}</span>}
          </button>
        )}

        {editing && onRenameLab ? (
          <input
            ref={inputRef}
            type="text"
            className="topbar-lab-name-input"
            data-testid="topbar-lab-name-input"
            aria-label="Rename active lab"
            value={draft}
            maxLength={80}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commitRename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commitRename();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                cancelRename();
              }
            }}
          />
        ) : onRenameLab ? (
          <button
            type="button"
            className="topbar-lab-name-btn"
            data-testid="topbar-lab-name-btn"
            title="Click to rename lab (used as export filename)"
            onClick={() => {
              setDraft(labName);
              setEditing(true);
            }}
          >
            <span className="topbar-lab-name">{labName}</span>
            <svg
              className="topbar-edit-icon"
              width="11"
              height="11"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
            </svg>
          </button>
        ) : (
          <span className="topbar-lab-name">{labName}</span>
        )}

        <span className="topbar-meta mono">
          {nodeCount}n · {linkCount}l
        </span>
      </div>

      <div className="topbar-right">
        {gradeReport && (
          <button
            type="button"
            className={`topbar-pill mono ${gradeReport.passed ? 'pass' : 'progress'}`}
            onClick={onToggleLabDrawer}
            title="Toggle JNCIA Labs checklist"
          >
            {gradeReport.passed
              ? `PASS ${gradeReport.score}/${gradeReport.total}`
              : `Lab ${gradeReport.score}/${gradeReport.total}`}
          </button>
        )}

        <button
          type="button"
          className="topbar-btn mono"
          onClick={onResetView}
          title="Fit topology to viewport"
        >
          {Math.round(zoom * 100)}%
        </button>

        {onOpenFileManager && (
          <button
            type="button"
            className={`topbar-btn ${fileManagerOpen ? 'active' : ''}`}
            onClick={onOpenFileManager}
            aria-expanded={fileManagerOpen}
          >
            Files
          </button>
        )}

        <button
          type="button"
          className={`topbar-btn ${labDrawerOpen ? 'active' : ''}`}
          onClick={onToggleLabDrawer}
          aria-expanded={labDrawerOpen}
        >
          Labs
        </button>

        <button
          type="button"
          className={`topbar-btn ${inspectorOpen ? 'active' : ''}`}
          onClick={onToggleInspector}
          aria-expanded={inspectorOpen}
        >
          Inspector
          {hasSelectedNode && !inspectorOpen && <span className="topbar-dot" aria-hidden="true" />}
        </button>
      </div>
    </header>
  );
});
