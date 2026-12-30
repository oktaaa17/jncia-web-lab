import { lazy, memo, Suspense, useRef, useState } from 'react';
import { configsEqual } from '../engine/configTree.ts';
import type { CLISession } from '../engine/cliSession.ts';
import type { DeviceNode, EvaluationResult } from '../engine/types.ts';

const LazyXtermView = lazy(() => import('./XtermView.tsx'));

export interface TerminalDockProps {
  readonly openNodeIds: readonly string[];
  readonly activeNodeId: string | null;
  readonly nodes: readonly DeviceNode[];
  readonly evaluation: EvaluationResult;
  readonly getSession: (nodeId: string) => CLISession | undefined;
  readonly getEvaluation: () => EvaluationResult;
  readonly onSelectTab: (nodeId: string) => void;
  readonly onCloseTab: (nodeId: string) => void;
}

export const TerminalDock = memo(function TerminalDock({
  openNodeIds,
  activeNodeId,
  nodes,
  evaluation,
  getSession,
  getEvaluation,
  onSelectTab,
  onCloseTab,
}: TerminalDockProps) {
  const [height, setHeight] = useState(216);
  const [collapsed, setCollapsed] = useState(false);
  const dragStartRef = useRef<{ y: number; height: number } | null>(null);

  if (openNodeIds.length === 0) {
    return null;
  }

  const nodeById = new Map(nodes.map((n) => [n.id, n]));

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragStartRef.current = { y: e.clientY, height };

    const handleMove = (ev: PointerEvent) => {
      if (!dragStartRef.current) return;
      const delta = dragStartRef.current.y - ev.clientY;
      const next = Math.max(160, Math.min(window.innerHeight - 180, dragStartRef.current.height + delta));
      setHeight(next);
      setCollapsed(false);
    };

    const handleUp = () => {
      dragStartRef.current = null;
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
  };

  return (
    <section
      className="terminal-dock"
      style={{ height: collapsed ? '36px' : `${height}px` }}
      aria-label="Device CLI terminals"
    >
      <div
        className="terminal-resize-handle"
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize terminal dock"
        onPointerDown={handleResizePointerDown}
      />
      <div className="terminal-tabbar" role="tablist" aria-label="Open device consoles">
        {openNodeIds.map((nodeId) => {
          const node = nodeById.get(nodeId);
          if (!node) return null;
          const hostname = evaluation.nodes[nodeId]?.hostname ?? node.name;
          const isActive = nodeId === activeNodeId;
          const isDirty =
            node.role !== 'host' && !configsEqual(node.config.active, node.config.candidate);

          return (
            <div
              key={nodeId}
              className={`terminal-tab ${isActive ? 'active' : ''}`}
              role="tab"
              aria-selected={isActive}
              data-testid={`terminal-tab-${nodeId}`}
              onClick={() => {
                setCollapsed(false);
                onSelectTab(nodeId);
              }}
            >
              <span className={`role-tag role-tag-${node.role}`}>
                {node.role === 'router' ? 'vMX' : node.role === 'switch' ? 'EX' : 'PC'}
              </span>
              <span className="mono">{hostname}</span>
              {isDirty && (
                <span
                  className="terminal-tab-dirty"
                  title="Uncommitted candidate configuration changes"
                  aria-label="Uncommitted changes"
                />
              )}
              <button
                type="button"
                className="terminal-tab-close"
                aria-label={`Close ${hostname} terminal`}
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseTab(nodeId);
                }}
              >
                ×
              </button>
            </div>
          );
        })}

        <div className="terminal-tabbar-actions">
          <button
            type="button"
            className="btn btn-compact"
            onClick={() => setCollapsed((c) => !c)}
          >
            {collapsed ? 'Expand' : 'Minimize'}
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="terminal-body">
          <Suspense fallback={<div className="xterm-loading mono muted">Loading terminal...</div>}>
            {openNodeIds.map((nodeId) => {
              const session = getSession(nodeId);
              if (!session) {
                return nodeId === activeNodeId ? (
                  <div key={nodeId} className="xterm-loading mono muted">
                    Loading Junos CLI engine...
                  </div>
                ) : null;
              }
              return (
                <LazyXtermView
                  key={nodeId}
                  nodeId={nodeId}
                  session={session}
                  isActive={nodeId === activeNodeId}
                  getEvaluation={getEvaluation}
                />
              );
            })}
          </Suspense>
        </div>
      )}
    </section>
  );
});

export default TerminalDock;
