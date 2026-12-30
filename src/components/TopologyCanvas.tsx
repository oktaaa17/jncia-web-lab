import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getFirstFreePhysicalPort,
  layoutTopologyLinks,
  type Point2D,
} from '../engine/linkGeometry.ts';
import type {
  DeviceNode,
  DeviceRole,
  EvaluationResult,
  LinkEdge,
  Position,
  TraceResult,
} from '../engine/types.ts';

const LazyNodeContextMenu = lazy(() => import('./NodeContextMenu.tsx'));

export interface TopologyCanvasProps {
  readonly nodes: readonly DeviceNode[];
  readonly links: readonly LinkEdge[];
  readonly evaluation: EvaluationResult;
  readonly selectedNodeId: string | null;
  readonly wireMode: boolean;
  readonly wireSourceNodeId: string | null;
  readonly lastTrace?: TraceResult | null;
  readonly zoom: number;
  readonly pan: Position;
  readonly onPanChange: (nextPan: Position) => void;
  readonly onZoomChange: (nextZoom: number) => void;
  readonly onSelectNode: (nodeId: string | null) => void;
  readonly onNodeActivate: (nodeId: string) => void;
  readonly onInspectNode?: (nodeId: string) => void;
  readonly onDeleteNode?: (nodeId: string) => void;
  readonly onMoveNode: (nodeId: string, pos: Position) => void;
  readonly onSelectWireSource: (nodeId: string | null) => void;
  readonly onRequestConnect: (sourceNodeId: string, targetNodeId: string) => void;
  readonly onDeleteLink: (linkId: string) => void;
  readonly onViewportResize?: (size: { readonly width: number; readonly height: number }) => void;
  readonly overlay?: React.ReactNode;
}

export const CANVAS_NODE_WIDTH = 104;
export const CANVAS_NODE_HEIGHT = 72;

function RoleEmblem({ role }: { readonly role: DeviceRole }) {
  if (role === 'router') {
    return (
      <svg className="node-emblem-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
        <circle cx="12" cy="12" r="8.5" />
        <path d="M7.5 12h9M12 7.5v9M14.5 9.5L17 12l-2.5 2.5M9.5 9.5L7 12l2.5 2.5" />
      </svg>
    );
  }
  if (role === 'switch') {
    return (
      <svg className="node-emblem-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
        <rect x="3" y="6" width="18" height="12" rx="2" />
        <path d="M7 10h10M15 8l2 2-2 2M17 14H7M9 12l-2 2 2 2" />
      </svg>
    );
  }
  return (
    <svg className="node-emblem-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M8 20h8M12 16v4" />
    </svg>
  );
}

function CablePlugIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
      <path d="M12 22v-5M9 8V2M15 8V2M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z" />
    </svg>
  );
}

function InspectIcon() {
  return (
    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 16v-4M12 8h.01" />
    </svg>
  );
}

function DeleteXIcon() {
  return (
    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
      <path d="M18 6L6 18M6 6l12 12" />
    </svg>
  );
}

function getPrimaryIpLabel(node: DeviceNode, evaluation: EvaluationResult): string {
  const evalNode = evaluation.nodes[node.id];
  if (!evalNode) return '';
  for (const iface of Object.values(evalNode.interfaces)) {
    if (iface.ipv4Addresses[0]) return iface.ipv4Addresses[0];
    if (iface.ipv6Addresses[0]) return iface.ipv6Addresses[0];
  }
  return node.role === 'switch' ? `${evalNode.vlans.length} VLAN` : '';
}

function findNodeIdAtPoint(clientX: number, clientY: number): string | null {
  if (typeof document === 'undefined' || typeof document.elementsFromPoint !== 'function') {
    return null;
  }
  const elements = document.elementsFromPoint(clientX, clientY);
  for (const el of elements) {
    const nodeEl = el.closest<HTMLElement>('[data-node-id]');
    if (nodeEl?.dataset.nodeId) {
      return nodeEl.dataset.nodeId;
    }
  }
  return null;
}

export const TopologyCanvas = memo(function TopologyCanvas({
  nodes,
  links,
  evaluation,
  selectedNodeId,
  wireMode,
  wireSourceNodeId,
  lastTrace = null,
  zoom,
  pan,
  onPanChange,
  onZoomChange,
  onSelectNode,
  onNodeActivate,
  onInspectNode,
  onDeleteNode,
  onMoveNode,
  onSelectWireSource,
  onRequestConnect,
  onDeleteLink,
  onViewportResize,
  overlay,
}: TopologyCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [selectedLinkId, setSelectedLinkId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    readonly nodeId: string;
    readonly x: number;
    readonly y: number;
  } | null>(null);
  const [dragOverride, setDragOverride] = useState<{ readonly nodeId: string; readonly pos: Position } | null>(null);
  const [cablePreview, setCablePreview] = useState<{
    readonly sourceNodeId: string;
    readonly cursor: Point2D;
    readonly hoverTargetId: string | null;
  } | null>(null);

  const rafRef = useRef<number | null>(null);
  const dragRef = useRef<{
    type: 'node' | 'pan' | 'cable';
    nodeId?: string;
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
    lastPos?: Position;
    moved: boolean;
  } | null>(null);

  const zoomRef = useRef(zoom);
  const panRef = useRef(pan);
  const wireModeRef = useRef(wireMode);
  const wireSourceRef = useRef(wireSourceNodeId);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || !onViewportResize) return;
    const report = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        onViewportResize({ width: Math.round(rect.width), height: Math.round(rect.height) });
      }
    };
    report();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(report);
    observer.observe(el);
    return () => observer.disconnect();
  }, [onViewportResize]);

  useEffect(() => {
    zoomRef.current = zoom;
    panRef.current = pan;
    wireModeRef.current = wireMode;
    wireSourceRef.current = wireSourceNodeId;
  }, [zoom, pan, wireMode, wireSourceNodeId]);

  useEffect(() => {
    const toCanvasPoint = (clientX: number, clientY: number): Point2D => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return { x: clientX, y: clientY };
      return {
        x: Math.round((clientX - rect.left - panRef.current.x) / zoomRef.current),
        y: Math.round((clientY - rect.top - panRef.current.y) / zoomRef.current),
      };
    };

    const handlePointerMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const dx = e.clientX - drag.startClientX;
      const dy = e.clientY - drag.startClientY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
        drag.moved = true;
      }
      if (!drag.moved) return;

      if (drag.type === 'pan') {
        onPanChange({ x: drag.originX + dx, y: drag.originY + dy });
        return;
      }

      if (drag.type === 'node' && drag.nodeId) {
        const nextPos: Position = {
          x: Math.round(drag.originX + dx / zoomRef.current),
          y: Math.round(drag.originY + dy / zoomRef.current),
        };
        drag.lastPos = nextPos;
        const targetId = drag.nodeId;
        if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
        rafRef.current = requestAnimationFrame(() => {
          rafRef.current = null;
          setDragOverride({ nodeId: targetId, pos: nextPos });
        });
        return;
      }

      if (drag.type === 'cable' && drag.nodeId) {
        const sourceId = drag.nodeId;
        const pt = toCanvasPoint(e.clientX, e.clientY);
        const hovered = findNodeIdAtPoint(e.clientX, e.clientY);
        const validHover = hovered && hovered !== sourceId ? hovered : null;
        if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
        rafRef.current = requestAnimationFrame(() => {
          rafRef.current = null;
          setCablePreview({ sourceNodeId: sourceId, cursor: pt, hoverTargetId: validHover });
        });
      }
    };

    const handlePointerUp = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      dragRef.current = null;

      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }

      if (drag.type === 'node' && drag.nodeId) {
        setDragOverride(null);
        if (drag.moved && drag.lastPos) {
          onMoveNode(drag.nodeId, drag.lastPos);
        } else if (!drag.moved) {
          if (wireModeRef.current || wireSourceRef.current) {
            const currentSource = wireSourceRef.current;
            if (!currentSource) {
              onSelectWireSource(drag.nodeId);
              onSelectNode(drag.nodeId);
            } else if (currentSource === drag.nodeId) {
              onSelectWireSource(null);
            } else {
              onRequestConnect(currentSource, drag.nodeId);
            }
          } else {
            onNodeActivate(drag.nodeId);
          }
        }
        return;
      }

      if (drag.type === 'cable' && drag.nodeId) {
        setCablePreview(null);
        const sourceId = drag.nodeId;
        if (drag.moved) {
          const dropNodeId = findNodeIdAtPoint(e.clientX, e.clientY);
          if (dropNodeId && dropNodeId !== sourceId) {
            onRequestConnect(sourceId, dropNodeId);
          }
        } else {
          if (wireSourceRef.current && wireSourceRef.current !== sourceId) {
            onRequestConnect(wireSourceRef.current, sourceId);
          } else {
            onSelectWireSource(wireSourceRef.current === sourceId ? null : sourceId);
            onSelectNode(sourceId);
          }
        }
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [onMoveNode, onNodeActivate, onPanChange, onRequestConnect, onSelectNode, onSelectWireSource]);

  const wiredEndpoints = useMemo(() => {
    const set = new Set<string>();
    for (const link of links) {
      set.add(`${link.a.nodeId}:${link.a.ifName}`);
      set.add(`${link.b.nodeId}:${link.b.ifName}`);
    }
    return set;
  }, [links]);

  const positionsMap = useMemo(() => {
    const map = new Map<string, Position>();
    for (const node of nodes) {
      map.set(
        node.id,
        dragOverride && dragOverride.nodeId === node.id ? dragOverride.pos : node.position,
      );
    }
    return map;
  }, [nodes, dragOverride]);

  const laidOutLinks = useMemo(
    () => layoutTopologyLinks(links, positionsMap, CANVAS_NODE_WIDTH, CANVAS_NODE_HEIGHT),
    [links, positionsMap],
  );

  const traceHighlights = useMemo(() => {
    const nodeStatus = new Map<string, 'ok' | 'drop'>();
    const dropDetailByNode = new Map<string, string>();
    const activeLinkIds = new Set<string>();
    const failedLinkIds = new Set<string>();

    if (!lastTrace) {
      return { nodeStatus, dropDetailByNode, activeLinkIds, failedLinkIds };
    }

    const traversedNodeIds: string[] = [];
    for (const step of lastTrace.steps) {
      const isFail =
        step.action === 'drop' ||
        step.action === 'firewall-discard' ||
        step.action === 'firewall-reject';
      if (isFail) {
        nodeStatus.set(step.nodeId, 'drop');
        dropDetailByNode.set(step.nodeId, step.detail);
      } else if (!nodeStatus.has(step.nodeId)) {
        nodeStatus.set(step.nodeId, 'ok');
      }
      if (traversedNodeIds[traversedNodeIds.length - 1] !== step.nodeId) {
        traversedNodeIds.push(step.nodeId);
      }
    }

    for (let i = 0; i < traversedNodeIds.length - 1; i += 1) {
      const fromId = traversedNodeIds[i]!;
      const toId = traversedNodeIds[i + 1]!;
      for (const link of links) {
        const matchesPair =
          (link.a.nodeId === fromId && link.b.nodeId === toId) ||
          (link.b.nodeId === fromId && link.a.nodeId === toId);
        if (matchesPair) {
          if (nodeStatus.get(toId) === 'drop') {
            failedLinkIds.add(link.id);
          } else {
            activeLinkIds.add(link.id);
          }
        }
      }
    }

    return { nodeStatus, dropDetailByNode, activeLinkIds, failedLinkIds };
  }, [lastTrace, links]);

  const handleCloseContextMenu = useCallback(() => {
    setContextMenu(null);
  }, []);

  useEffect(() => {
    if (!contextMenu) return;
    const onGlobalPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('.node-context-menu')) return;
      setContextMenu(null);
    };
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setContextMenu(null);
      }
    };
    window.addEventListener('pointerdown', onGlobalPointerDown, true);
    window.addEventListener('keydown', onGlobalKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onGlobalPointerDown, true);
      window.removeEventListener('keydown', onGlobalKeyDown);
    };
  }, [contextMenu]);

  const handleStartConnectFromMenu = useCallback(
    (nodeId: string) => {
      onSelectNode(nodeId);
      onSelectWireSource(nodeId);
    },
    [onSelectNode, onSelectWireSource],
  );

  const handleBackgroundPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (
      target.closest(
        '.device-node, .link-group, .link-action-bar, .canvas-banner, .connect-modal-backdrop, .quick-ping-float, .node-context-menu, .toast-stack',
      )
    ) {
      return;
    }
    setContextMenu(null);
    setSelectedLinkId(null);
    onSelectNode(null);
    if (wireSourceNodeId) {
      onSelectWireSource(null);
    }
    dragRef.current = {
      type: 'pan',
      startClientX: e.clientX,
      startClientY: e.clientY,
      originX: pan.x,
      originY: pan.y,
      moved: false,
    };
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!e.ctrlKey && Math.abs(e.deltaY) < 4) return;
    setContextMenu(null);
    const factor = e.deltaY > 0 ? -0.08 : 0.08;
    const next = Math.max(0.5, Math.min(1.8, Number((zoom + factor).toFixed(2))));
    onZoomChange(next);
  };

  const selectedLink = selectedLinkId ? links.find((l) => l.id === selectedLinkId) : undefined;
  const contextMenuNode = contextMenu
    ? nodes.find((n) => n.id === contextMenu.nodeId)
    : undefined;
  const rubberSourcePos = cablePreview ? positionsMap.get(cablePreview.sourceNodeId) : undefined;
  const activeConnectPrompt = wireMode || wireSourceNodeId !== null;

  return (
    <section
      ref={containerRef}
      className={`topology-canvas ${activeConnectPrompt || cablePreview ? 'wire-mode' : ''}`}
      aria-label="Network topology canvas"
      onPointerDown={handleBackgroundPointerDown}
      onWheel={handleWheel}
    >
      {overlay}

      {activeConnectPrompt && !cablePreview && (
        <div className="canvas-banner" role="status">
          {wireSourceNodeId
            ? `Connect from ${evaluation.nodes[wireSourceNodeId]?.hostname ?? wireSourceNodeId} → click target device (Esc)`
            : 'Wire Mode — click or drag a cable handle between two devices (Esc)'}
        </div>
      )}

      {selectedLink && (
        <div className="link-action-bar" role="region" aria-label="Selected cable actions">
          <span className="mono">
            {evaluation.nodes[selectedLink.a.nodeId]?.hostname ?? selectedLink.a.nodeId}:
            {selectedLink.a.ifName} ↔{' '}
            {evaluation.nodes[selectedLink.b.nodeId]?.hostname ?? selectedLink.b.nodeId}:
            {selectedLink.b.ifName}
          </span>
          <span className={`state-badge ${evaluation.linkUpById[selectedLink.id] ? 'up' : 'down'}`}>
            {evaluation.linkUpById[selectedLink.id] ? 'UP' : 'DOWN'}
          </span>
          <button
            type="button"
            className="btn btn-compact btn-danger-ghost"
            onClick={() => {
              onDeleteLink(selectedLink.id);
              setSelectedLinkId(null);
            }}
          >
            Delete
          </button>
        </div>
      )}

      {nodes.length === 0 && (
        <div className="canvas-empty" role="status">
          <h2>Ready to Build</h2>
          <p>
            Add a <strong>Router</strong>, <strong>Switch</strong>, or <strong>PC</strong> from the
            left rail, drag its cable plug to link ports, or load a <strong>JN0-106</strong> preset.
          </p>
        </div>
      )}

      <div
        className="canvas-stage"
        style={{
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
        }}
      >
        <svg className="canvas-svg" width="3200" height="2000" aria-hidden="true">
          {laidOutLinks.map(({ link, geometry }) => {
            const isUp = evaluation.linkUpById[link.id] === true;
            const isSelected = selectedLinkId === link.id;
            const isTraceOk = traceHighlights.activeLinkIds.has(link.id);
            const isTraceFail = traceHighlights.failedLinkIds.has(link.id);

            const evalNodeA = evaluation.nodes[link.a.nodeId];
            const evalNodeB = evaluation.nodes[link.b.nodeId];
            const ifStateA = evalNodeA?.interfaces[link.a.ifName];
            const ifStateB = evalNodeB?.interfaces[link.b.ifName];
            const bundleA = ifStateA?.bundleName;
            const bundleB = ifStateB?.bundleName;
            const stpStateA = bundleA ? evalNodeA?.interfaces[bundleA]?.stpState : ifStateA?.stpState;
            const stpStateB = bundleB ? evalNodeB?.interfaces[bundleB]?.stpState : ifStateB?.stpState;
            const aBlocked = stpStateA === 'BLK';
            const bBlocked = stpStateB === 'BLK';
            const linkBlocked = aBlocked || bBlocked;

            const labelAText = `${link.a.ifName}${aBlocked ? ' BLK' : bundleA ? ` ${bundleA}` : ''}`;
            const labelBText = `${link.b.ifName}${bBlocked ? ' BLK' : bundleB ? ` ${bundleB}` : ''}`;
            const widthA = Math.max(58, labelAText.length * 6.4 + 10);
            const widthB = Math.max(58, labelBText.length * 6.4 + 10);

            return (
              <g
                key={link.id}
                data-testid={`canvas-link-${link.id}`}
                className="link-group"
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedLinkId((prev) => (prev === link.id ? null : link.id));
                }}
              >
                <path d={geometry.pathD} fill="none" className="link-hit-area" />
                <path
                  d={geometry.pathD}
                  fill="none"
                  className={`link-line ${isUp ? 'link-up' : 'link-down'} ${linkBlocked ? 'link-stp-blk' : ''} ${isSelected ? 'link-selected' : ''} ${isTraceOk ? 'link-trace-ok' : ''} ${isTraceFail ? 'link-trace-fail' : ''}`}
                />
                <g transform={`translate(${geometry.labelA.x}, ${geometry.labelA.y})`}>
                  <rect
                    x={-widthA / 2}
                    y="-8"
                    width={widthA}
                    height="16"
                    rx="3"
                    className={`link-label-bg ${aBlocked ? 'link-label-blk' : ''}`}
                  />
                  <text y="3" textAnchor="middle" className="link-label-text">
                    {labelAText}
                  </text>
                </g>
                <g transform={`translate(${geometry.labelB.x}, ${geometry.labelB.y})`}>
                  <rect
                    x={-widthB / 2}
                    y="-8"
                    width={widthB}
                    height="16"
                    rx="3"
                    className={`link-label-bg ${bBlocked ? 'link-label-blk' : ''}`}
                  />
                  <text y="3" textAnchor="middle" className="link-label-text">
                    {labelBText}
                  </text>
                </g>
              </g>
            );
          })}

          {cablePreview && rubberSourcePos && (
            <line
              x1={rubberSourcePos.x + CANVAS_NODE_WIDTH / 2}
              y1={rubberSourcePos.y + CANVAS_NODE_HEIGHT / 2}
              x2={cablePreview.cursor.x}
              y2={cablePreview.cursor.y}
              className="cable-rubber-band"
            />
          )}
        </svg>

        {nodes.map((node) => {
          const evalNode = evaluation.nodes[node.id];
          const pos = positionsMap.get(node.id) ?? node.position;
          const isSelected = selectedNodeId === node.id;
          const isWireSource = wireSourceNodeId === node.id || cablePreview?.sourceNodeId === node.id;
          const isDropTarget = cablePreview?.hoverTargetId === node.id;
          const traceState = traceHighlights.nodeStatus.get(node.id);
          const dropDetail = traceHighlights.dropDetailByNode.get(node.id);
          const displayName = evalNode?.hostname ?? node.name;
          const ipLabel = getPrimaryIpLabel(node, evaluation);
          const hasFreePort = getFirstFreePhysicalPort(node, wiredEndpoints) !== undefined;
          const upLinkCount = evalNode
            ? Object.values(evalNode.interfaces).filter((i) => i.peer && i.linkUp).length
            : 0;

          return (
            <div
              key={node.id}
              data-node-id={node.id}
              data-testid={`canvas-node-${node.id}`}
              className={`device-node role-${node.role} ${isSelected ? 'selected' : ''} ${isWireSource ? 'wire-source' : ''} ${isDropTarget ? 'cable-drop-target' : ''} ${traceState === 'ok' ? 'trace-ok' : ''} ${traceState === 'drop' ? 'trace-drop' : ''}`}
              style={{
                left: `${pos.x}px`,
                top: `${pos.y}px`,
                width: `${CANVAS_NODE_WIDTH}px`,
                height: `${CANVAS_NODE_HEIGHT}px`,
              }}
              role="button"
              tabIndex={0}
              aria-label={`${displayName} (${node.role})`}
              title={dropDetail ?? `${displayName} — click for CLI, right-click for actions, drag plug to connect`}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onSelectNode(node.id);
                const rect = containerRef.current?.getBoundingClientRect();
                const menuW = 192;
                const menuH = 188;
                const rawX = rect ? e.clientX - rect.left : 16;
                const rawY = rect ? e.clientY - rect.top : 16;
                const clampedX = rect
                  ? Math.max(8, Math.min(rect.width - menuW - 8, Math.round(rawX)))
                  : 16;
                const clampedY = rect
                  ? Math.max(8, Math.min(rect.height - menuH - 8, Math.round(rawY)))
                  : 16;
                setContextMenu({ nodeId: node.id, x: clampedX, y: clampedY });
              }}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                if ((e.target as HTMLElement).closest('.cable-handle, .inspect-handle, .delete-handle')) {
                  return;
                }
                setContextMenu(null);
                e.stopPropagation();
                dragRef.current = {
                  type: 'node',
                  nodeId: node.id,
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                  originX: pos.x,
                  originY: pos.y,
                  moved: false,
                };
              }}
              onKeyDown={(e) => {
                if ((e.key === 'Delete' || e.key === 'Backspace') && onDeleteNode && e.target === e.currentTarget) {
                  e.preventDefault();
                  setContextMenu(null);
                  onDeleteNode(node.id);
                  return;
                }
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  if (wireMode || wireSourceNodeId) {
                    if (!wireSourceNodeId) {
                      onSelectWireSource(node.id);
                    } else if (wireSourceNodeId !== node.id) {
                      onRequestConnect(wireSourceNodeId, node.id);
                    }
                  } else {
                    onNodeActivate(node.id);
                  }
                }
              }}
            >
              <div className={`node-emblem role-${node.role}`}>
                <span className={`node-led ${upLinkCount > 0 ? 'up' : 'idle'}`} aria-hidden="true" />
                <RoleEmblem role={node.role} />

                {onDeleteNode && (
                  <button
                    type="button"
                    className={`delete-handle ${isSelected ? 'visible' : ''}`}
                    data-testid={`delete-node-${node.id}`}
                    aria-label={`Delete ${displayName}`}
                    title={`Delete ${displayName} (Del)`}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      setContextMenu(null);
                      onDeleteNode(node.id);
                    }}
                  >
                    <DeleteXIcon />
                  </button>
                )}

                <button
                  type="button"
                  className={`cable-handle ${activeConnectPrompt || isSelected ? 'visible' : ''} ${!hasFreePort ? 'full' : ''}`}
                  data-testid={`cable-handle-${node.id}`}
                  aria-label={`Connect cable from ${displayName}`}
                  title={
                    hasFreePort
                      ? `Drag to connect cable from ${displayName}`
                      : `${displayName} ports full`
                  }
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    e.stopPropagation();
                    setContextMenu(null);
                    dragRef.current = {
                      type: 'cable',
                      nodeId: node.id,
                      startClientX: e.clientX,
                      startClientY: e.clientY,
                      originX: pos.x,
                      originY: pos.y,
                      moved: false,
                    };
                  }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <CablePlugIcon />
                </button>

                {onInspectNode && (
                  <button
                    type="button"
                    className={`inspect-handle ${isSelected ? 'visible' : ''}`}
                    data-testid={`inspect-node-${node.id}`}
                    aria-label={`Inspect ${displayName}`}
                    title={`Inspect ${displayName} interfaces & routes`}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      setContextMenu(null);
                      onInspectNode(node.id);
                    }}
                  >
                    <InspectIcon />
                  </button>
                )}
              </div>

              <div className="node-caption">
                <span className="device-node-name">{displayName}</span>
                {ipLabel && <span className="device-node-ip mono">{ipLabel}</span>}
              </div>

              {isDropTarget && <span className="drop-badge">Connect</span>}
              {traceState === 'drop' && dropDetail && (
                <span className="trace-drop-pill" data-testid={`trace-drop-${node.id}`}>
                  DROP
                </span>
              )}
            </div>
          );
        })}
      </div>

      {contextMenu && contextMenuNode && (
        <Suspense fallback={null}>
          <LazyNodeContextMenu
            nodeId={contextMenuNode.id}
            displayName={evaluation.nodes[contextMenuNode.id]?.hostname ?? contextMenuNode.name}
            role={contextMenuNode.role}
            x={contextMenu.x}
            y={contextMenu.y}
            hasFreePort={getFirstFreePhysicalPort(contextMenuNode, wiredEndpoints) !== undefined}
            onOpenCli={onNodeActivate}
            onConnect={handleStartConnectFromMenu}
            {...(onInspectNode ? { onInspect: onInspectNode } : {})}
            {...(onDeleteNode ? { onDelete: onDeleteNode } : {})}
            onClose={handleCloseContextMenu}
          />
        </Suspense>
      )}
    </section>
  );
});
