import { memo, useState } from 'react';
import type { DeviceNode, EvaluationResult, LinkEdge } from '../engine/types.ts';

export interface NodeInspectorProps {
  readonly node: DeviceNode | null;
  readonly evaluation: EvaluationResult;
  readonly links: readonly LinkEdge[];
  readonly onOpenTerminal: (nodeId: string) => void;
  readonly onStartConnect?: (nodeId: string) => void;
  readonly onRenameNode: (nodeId: string, nextName: string) => void;
  readonly onDeleteNode: (nodeId: string) => void;
  readonly onDeleteLink: (linkId: string) => void;
  readonly onClose?: () => void;
}

export const NodeInspector = memo(function NodeInspector({
  node,
  evaluation,
  links,
  onOpenTerminal,
  onStartConnect,
  onRenameNode,
  onDeleteNode,
  onDeleteLink,
  onClose,
}: NodeInspectorProps) {
  const [nameDraft, setNameDraft] = useState<string>('');
  const [editingId, setEditingId] = useState<string | null>(null);

  if (!node) {
    return (
      <aside className="inspector" aria-label="Device inspector">
        <div className="inspector-header">
          <h2>Inspector</h2>
          {onClose && (
            <button
              type="button"
              className="terminal-tab-close"
              aria-label="Close inspector"
              onClick={onClose}
            >
              ×
            </button>
          )}
        </div>
        <div className="inspector-empty">
          <p>Select a router, switch, or host PC on the canvas to inspect interfaces, links, and routes.</p>
        </div>
      </aside>
    );
  }

  const evalNode = evaluation.nodes[node.id];
  const activeName = editingId === node.id ? nameDraft : node.name;
  const nodeLinks = links.filter((l) => l.a.nodeId === node.id || l.b.nodeId === node.id);
  const linkByIf = new Map<string, LinkEdge>();
  for (const link of nodeLinks) {
    if (link.a.nodeId === node.id) linkByIf.set(link.a.ifName, link);
    if (link.b.nodeId === node.id) linkByIf.set(link.b.ifName, link);
  }

  const interfaces = evalNode
    ? Object.values(evalNode.interfaces).sort((a, b) => a.name.localeCompare(b.name))
    : [];

  return (
    <aside className="inspector" aria-label="Device inspector">
      <div className="inspector-header">
        <div>
          <span className={`role-tag role-tag-${node.role}`}>{node.role.toUpperCase()}</span>
          <h2>{evalNode?.hostname ?? node.name}</h2>
        </div>
        <div className="inspector-header-actions">
          {onStartConnect && (
            <button
              type="button"
              className="btn btn-compact"
              onClick={() => onStartConnect(node.id)}
              title="Connect cable to another device"
            >
              Connect
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary btn-compact"
            onClick={() => onOpenTerminal(node.id)}
          >
            CLI
          </button>
          {onClose && (
            <button
              type="button"
              className="terminal-tab-close"
              aria-label="Close inspector"
              onClick={onClose}
            >
              ×
            </button>
          )}
        </div>
      </div>

      {node.config.confirmedPending && (
        <div className="inspector-alert" role="alert">
          Commit confirmed active ({node.config.confirmedPending.minutes}m timeout) — run{' '}
          <code>commit</code> to make permanent.
        </div>
      )}

      <div className="inspector-section">
        <label htmlFor="node-label-input" className="field-label">
          Canvas Label
        </label>
        <div className="inline-form">
          <input
            id="node-label-input"
            type="text"
            className="text-input"
            value={activeName}
            onFocus={() => {
              setEditingId(node.id);
              setNameDraft(node.name);
            }}
            onChange={(e) => {
              setEditingId(node.id);
              setNameDraft(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                onRenameNode(node.id, activeName);
                setEditingId(null);
              }
            }}
          />
          <button
            type="button"
            className="btn btn-compact"
            onClick={() => {
              onRenameNode(node.id, activeName);
              setEditingId(null);
            }}
          >
            Save
          </button>
        </div>
      </div>

      <div className="inspector-section">
        <h3>Interfaces ({interfaces.length})</h3>
        <ul className="interface-list">
          {interfaces.map((iface) => {
            const attachedLink = linkByIf.get(iface.name);
            const peerLabel = iface.peer
              ? `${evaluation.nodes[iface.peer.nodeId]?.hostname ?? iface.peer.nodeId}:${iface.peer.ifName}`
              : null;
            return (
              <li key={iface.name} className="interface-row">
                <div className="interface-row-top">
                  <span className="mono interface-name">{iface.name}</span>
                  <span className={`state-badge ${iface.linkUp ? 'up' : 'down'}`}>
                    {iface.adminUp ? (iface.linkUp ? 'UP' : 'DOWN') : 'ADMIN DOWN'}
                  </span>
                </div>
                {iface.ipv4Addresses.map((ip) => (
                  <div key={ip} className="interface-sub mono">
                    inet {ip}
                  </div>
                ))}
                {iface.ipv6Addresses.map((ip) => (
                  <div key={ip} className="interface-sub mono">
                    inet6 {ip}
                  </div>
                ))}
                {iface.switchMode && (
                  <div className="interface-sub mono">
                    {iface.switchMode} · vlan {iface.vlanMembers.join(', ') || 'none'}
                  </div>
                )}
                {peerLabel && attachedLink && (
                  <div className="interface-peer">
                    <span className="mono">→ {peerLabel}</span>
                    <button
                      type="button"
                      className="btn-link-danger"
                      onClick={() => onDeleteLink(attachedLink.id)}
                    >
                      Unlink
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      {evalNode &&
        ((evalNode.ospfNeighbors?.length ?? 0) > 0 ||
          (evalNode.bgpPeers?.length ?? 0) > 0 ||
          evalNode.stpBridge !== undefined ||
          (evalNode.lacpBundles?.length ?? 0) > 0 ||
          (evalNode.routingInstances?.length ?? 0) > 0) && (
          <div className="inspector-section">
            <h3>Protocols</h3>
            <ul className="compact-list mono">
              {evalNode.stpBridge && (
                <li>
                  <span>RSTP</span>
                  <span className="muted">
                    {evalNode.stpBridge.isRoot ? 'Root' : `Cost ${evalNode.stpBridge.rootCost}`} · Prio{' '}
                    {evalNode.stpBridge.bridgePriority}
                  </span>
                </li>
              )}
              {(evalNode.lacpBundles ?? []).map((b) => (
                <li key={b.bundleName}>
                  <span>LACP {b.bundleName}</span>
                  <span className="muted">
                    {b.up ? 'Up' : 'Down'} ({b.activeLinks}/{b.members.length})
                  </span>
                </li>
              ))}
              {(evalNode.ospfNeighbors?.length ?? 0) > 0 && (
                <li>
                  <span>OSPFv2</span>
                  <span className="muted">
                    {evalNode.ospfNeighbors!.filter((n) => n.state === 'Full').length}/
                    {evalNode.ospfNeighbors!.length} Full
                  </span>
                </li>
              )}
              {(evalNode.bgpPeers?.length ?? 0) > 0 && (
                <li>
                  <span>BGP</span>
                  <span className="muted">
                    {evalNode.bgpPeers!.filter((p) => p.state === 'Established').length}/
                    {evalNode.bgpPeers!.length} Estab
                  </span>
                </li>
              )}
              {(evalNode.routingInstances?.length ?? 0) > 0 && (
                <li>
                  <span>VRFs</span>
                  <span className="muted">
                    {evalNode.routingInstances!.map((ri) => ri.name).join(', ')}
                  </span>
                </li>
              )}
            </ul>
          </div>
        )}

      {evalNode && evalNode.routes.length > 0 && (
        <div className="inspector-section">
          <h3>Active Routes ({evalNode.routes.filter((r) => r.active).length})</h3>
          <ul className="compact-list mono">
            {evalNode.routes
              .filter((r) => r.active)
              .slice(0, 8)
              .map((r) => (
                <li key={`${r.table}-${r.prefix}-${r.protocol}`}>
                  <span>{r.prefix}</span>
                  <span className="muted">
                    {r.protocol}/{r.preference}
                  </span>
                </li>
              ))}
          </ul>
        </div>
      )}

      <div className="inspector-footer">
        <button
          type="button"
          className="btn btn-danger-ghost btn-full"
          onClick={() => onDeleteNode(node.id)}
        >
          Delete {node.name}
        </button>
      </div>
    </aside>
  );
});

export default NodeInspector;
