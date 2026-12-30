import { memo, useEffect, useRef } from 'react';
import type { DeviceRole } from '../engine/types.ts';

export interface NodeContextMenuProps {
  readonly nodeId: string;
  readonly displayName: string;
  readonly role: DeviceRole;
  readonly x: number;
  readonly y: number;
  readonly hasFreePort: boolean;
  readonly onOpenCli: (nodeId: string) => void;
  readonly onConnect: (nodeId: string) => void;
  readonly onInspect?: (nodeId: string) => void;
  readonly onDelete?: (nodeId: string) => void;
  readonly onClose: () => void;
}

export const NodeContextMenu = memo(function NodeContextMenu({
  nodeId,
  displayName,
  role,
  x,
  y,
  hasFreePort,
  onOpenCli,
  onConnect,
  onInspect,
  onDelete,
  onClose,
}: NodeContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const firstItem = menuRef.current?.querySelector<HTMLButtonElement>(
      'button[role="menuitem"]:not(:disabled)',
    );
    firstItem?.focus();
  }, [nodeId, x, y]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }

    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:not(:disabled)') ??
        [],
    );
    if (items.length === 0) return;

    const currentIdx = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      items[(currentIdx + 1) % items.length]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      items[(currentIdx - 1 + items.length) % items.length]?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      items[0]?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      items[items.length - 1]?.focus();
    }
  };

  const roleBadge = role === 'router' ? 'vMX' : role === 'switch' ? 'EX' : 'PC';

  return (
    <div
      ref={menuRef}
      className="node-context-menu"
      role="menu"
      aria-label={`Actions for ${displayName}`}
      data-testid="node-context-menu"
      style={{ left: `${x}px`, top: `${y}px` }}
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={handleKeyDown}
    >
      <div className="context-menu-header">
        <span className={`role-tag role-tag-${role}`}>{roleBadge}</span>
        <span className="context-menu-title mono">{displayName}</span>
      </div>

      <button
        type="button"
        role="menuitem"
        className="context-menu-item"
        data-testid="ctx-open-cli"
        onClick={() => {
          onOpenCli(nodeId);
          onClose();
        }}
      >
        <span>Open Console (CLI)</span>
        <kbd className="context-menu-kbd">Enter</kbd>
      </button>

      <button
        type="button"
        role="menuitem"
        className="context-menu-item"
        data-testid="ctx-connect-cable"
        disabled={!hasFreePort}
        onClick={() => {
          onConnect(nodeId);
          onClose();
        }}
      >
        <span>{hasFreePort ? 'Connect Cable' : 'Connect (Ports Full)'}</span>
      </button>

      {onInspect && (
        <button
          type="button"
          role="menuitem"
          className="context-menu-item"
          data-testid="ctx-inspect-node"
          onClick={() => {
            onInspect(nodeId);
            onClose();
          }}
        >
          <span>Inspect / Interfaces</span>
        </button>
      )}

      {onDelete && (
        <>
          <div className="context-menu-divider" role="separator" />
          <button
            type="button"
            role="menuitem"
            className="context-menu-item danger"
            data-testid="ctx-delete-node"
            onClick={() => {
              onDelete(nodeId);
              onClose();
            }}
          >
            <span>Delete {displayName}</span>
            <kbd className="context-menu-kbd">Del</kbd>
          </button>
        </>
      )}
    </div>
  );
});

export default NodeContextMenu;
