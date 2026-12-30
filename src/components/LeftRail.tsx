import { memo, useRef } from 'react';
import type { DeviceRole } from '../engine/types.ts';

export interface LeftRailProps {
  readonly wireMode: boolean;
  readonly quickPingOpen: boolean;
  readonly labDrawerOpen: boolean;
  readonly inspectorOpen: boolean;
  readonly fileManagerOpen?: boolean;
  readonly cliRefOpen?: boolean;
  readonly zoom: number;
  readonly onAddNode: (role: DeviceRole) => void;
  readonly onToggleWireMode: () => void;
  readonly onToggleQuickPing: () => void;
  readonly onOpenFileManager?: () => void;
  readonly onOpenCliReference?: () => void;
  readonly onToggleLabDrawer: () => void;
  readonly onToggleInspector: () => void;
  readonly onZoomChange: (nextZoom: number) => void;
  readonly onResetView: () => void;
  readonly onExportJson: () => void;
  readonly onImportJsonFile: (content: string) => void;
  readonly onResetWorkspace: () => void;
}

export const LeftRail = memo(function LeftRail({
  wireMode,
  quickPingOpen,
  labDrawerOpen,
  inspectorOpen,
  fileManagerOpen = false,
  cliRefOpen = false,
  zoom,
  onAddNode,
  onToggleWireMode,
  onToggleQuickPing,
  onOpenFileManager,
  onOpenCliReference,
  onToggleLabDrawer,
  onToggleInspector,
  onZoomChange,
  onResetView,
  onExportJson,
  onImportJsonFile,
  onResetWorkspace,
}: LeftRailProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onImportJsonFile(reader.result);
      }
    };
    reader.readAsText(file);
    event.target.value = '';
  };

  return (
    <nav className="left-rail" aria-label="Lab tools">
      <div className="rail-group" role="group" aria-label="Add devices">
        <button
          type="button"
          className="rail-btn rail-role-router"
          aria-label="+ Router"
          title="Add Router (vMX)"
          onClick={() => onAddNode('router')}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <circle cx="12" cy="12" r="8.5" />
            <path d="M8 12h8M12 8v8" />
          </svg>
          <span className="rail-caption">RTR</span>
        </button>

        <button
          type="button"
          className="rail-btn rail-role-switch"
          aria-label="+ Switch"
          title="Add Switch (EX)"
          onClick={() => onAddNode('switch')}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <rect x="3" y="6" width="18" height="12" rx="2" />
            <path d="M7 10h10M17 14H7" />
          </svg>
          <span className="rail-caption">SW</span>
        </button>

        <button
          type="button"
          className="rail-btn rail-role-host"
          aria-label="+ Host PC"
          title="Add Host (PC)"
          onClick={() => onAddNode('host')}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <rect x="3" y="4" width="18" height="12" rx="2" />
            <path d="M8 20h8M12 16v4" />
          </svg>
          <span className="rail-caption">PC</span>
        </button>
      </div>

      <div className="rail-divider" aria-hidden="true" />

      <div className="rail-group" role="group" aria-label="Topology tools">
        <button
          type="button"
          className={`rail-btn ${wireMode ? 'active' : ''}`}
          aria-label="Wire Ports"
          aria-pressed={wireMode}
          title={wireMode ? 'Wire Mode ON (Esc to exit)' : 'Wire Ports (or drag node cable handle)'}
          onClick={onToggleWireMode}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <path d="M12 22v-5M9 8V2M15 8V2M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z" />
          </svg>
        </button>

        <button
          type="button"
          className={`rail-btn ${quickPingOpen ? 'active' : ''}`}
          data-testid="toggle-quick-ping"
          aria-label="Quick Ping"
          aria-pressed={quickPingOpen}
          title="Quick Ping connectivity tester"
          onClick={onToggleQuickPing}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <path d="M4 12h4l2.5-6 3 12 2.5-6H20" />
          </svg>
        </button>

        <button
          type="button"
          className="rail-btn"
          aria-label="Fit view"
          title="Fit topology to viewport"
          onClick={onResetView}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
          </svg>
        </button>

        <button
          type="button"
          className="rail-btn"
          aria-label="Zoom in"
          title="Zoom in"
          onClick={() => onZoomChange(Math.min(1.8, Number((zoom + 0.1).toFixed(2))))}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="M21 21l-4.35-4.35M11 8v6M8 11h6" />
          </svg>
        </button>

        <button
          type="button"
          className="rail-btn"
          aria-label="Zoom out"
          title="Zoom out"
          onClick={() => onZoomChange(Math.max(0.5, Number((zoom - 0.1).toFixed(2))))}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="M21 21l-4.35-4.35M8 11h6" />
          </svg>
        </button>
      </div>

      <div className="rail-divider" aria-hidden="true" />

      <div className="rail-group" role="group" aria-label="Panels">
        {onOpenFileManager && (
          <button
            type="button"
            className={`rail-btn ${fileManagerOpen ? 'active' : ''}`}
            data-testid="open-file-manager"
            aria-label="Lab Files"
            aria-expanded={fileManagerOpen}
            title="Lab File Manager (folders & saved labs)"
            onClick={onOpenFileManager}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
            </svg>
          </button>
        )}

        <button
          type="button"
          className={`rail-btn ${labDrawerOpen ? 'active' : ''}`}
          data-testid="toggle-labs-drawer"
          aria-label="JNCIA Labs"
          aria-expanded={labDrawerOpen}
          title="Toggle JNCIA Labs drawer"
          onClick={onToggleLabDrawer}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <path d="M4 5h16M4 12h16M4 19h10" />
          </svg>
        </button>

        <button
          type="button"
          className={`rail-btn ${inspectorOpen ? 'active' : ''}`}
          data-testid="toggle-inspector"
          aria-label="Inspector"
          aria-expanded={inspectorOpen}
          title="Toggle Device Inspector"
          onClick={onToggleInspector}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <rect x="3" y="3" width="18" height="18" rx="2" />
            <path d="M15 3v18" />
          </svg>
        </button>

        {onOpenCliReference && (
          <button
            type="button"
            className={`rail-btn ${cliRefOpen ? 'active' : ''}`}
            data-testid="open-cli-reference"
            aria-label="CLI Reference"
            aria-expanded={cliRefOpen}
            title="Juniper CLI Explorer Quick Reference"
            onClick={onOpenCliReference}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <circle cx="12" cy="12" r="9" />
              <path d="M9.5 9a2.5 2.5 0 0 1 5 0c0 1.5-2.5 2-2.5 3.5M12 17h.01" />
            </svg>
          </button>
        )}
      </div>

      <div className="rail-group rail-bottom" role="group" aria-label="Workspace files">
        <button
          type="button"
          className="rail-btn"
          aria-label="Export"
          title="Export lab JSON"
          onClick={onExportJson}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <path d="M12 3v12M8 11l4 4 4-4M4 17v3h16v-3" />
          </svg>
        </button>

        <button
          type="button"
          className="rail-btn"
          aria-label="Import"
          title="Import lab JSON"
          onClick={() => fileInputRef.current?.click()}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <path d="M12 15V3M8 7l4-4 4 4M4 17v3h16v-3" />
          </svg>
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="application/json,.json"
          className="sr-only"
          aria-label="Import lab JSON file"
          onChange={handleFileChange}
        />

        <button
          type="button"
          className="rail-btn rail-danger"
          aria-label="Reset"
          title="Reset canvas workspace"
          onClick={onResetWorkspace}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" />
          </svg>
        </button>
      </div>
    </nav>
  );
});
