import { useEffect, useMemo, useRef, useState } from 'react';
import { getFirstFreePhysicalPort, getPhysicalInterfaces } from '../engine/linkGeometry.ts';
import type { DeviceNode, EvaluationResult, LinkEdge, LinkEndpoint } from '../engine/types.ts';

export interface ConnectLinkModalProps {
  readonly sourceNode: DeviceNode;
  readonly targetNode: DeviceNode;
  readonly links: readonly LinkEdge[];
  readonly evaluation: EvaluationResult;
  readonly onConfirm: (a: LinkEndpoint, b: LinkEndpoint) => void;
  readonly onCancel: () => void;
}

export function ConnectLinkModal({
  sourceNode,
  targetNode,
  links,
  evaluation,
  onConfirm,
  onCancel,
}: ConnectLinkModalProps) {
  const wiredInfo = useMemo(() => {
    const map = new Map<string, string>();
    const set = new Set<string>();
    for (const link of links) {
      const keyA = `${link.a.nodeId}:${link.a.ifName}`;
      const keyB = `${link.b.nodeId}:${link.b.ifName}`;
      const hostA = evaluation.nodes[link.a.nodeId]?.hostname ?? link.a.nodeId;
      const hostB = evaluation.nodes[link.b.nodeId]?.hostname ?? link.b.nodeId;
      set.add(keyA);
      set.add(keyB);
      map.set(keyA, `${hostB}:${link.b.ifName}`);
      map.set(keyB, `${hostA}:${link.a.ifName}`);
    }
    return { set, map };
  }, [links, evaluation]);

  const sourcePorts = useMemo(() => getPhysicalInterfaces(sourceNode), [sourceNode]);
  const targetPorts = useMemo(() => getPhysicalInterfaces(targetNode), [targetNode]);

  const defaultSourceIf = getFirstFreePhysicalPort(sourceNode, wiredInfo.set) ?? '';
  const defaultTargetIf = getFirstFreePhysicalPort(targetNode, wiredInfo.set) ?? '';

  const [ifA, setIfA] = useState(defaultSourceIf);
  const [ifB, setIfB] = useState(defaultTargetIf);
  const submitBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    submitBtnRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onCancel]);

  const hostA = evaluation.nodes[sourceNode.id]?.hostname ?? sourceNode.name;
  const hostB = evaluation.nodes[targetNode.id]?.hostname ?? targetNode.name;
  const canConnect = ifA.length > 0 && ifB.length > 0;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canConnect) return;
    onConfirm(
      { nodeId: sourceNode.id, ifName: ifA },
      { nodeId: targetNode.id, ifName: ifB },
    );
  };

  return (
    <div
      className="connect-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="connect-modal-title"
      data-testid="connect-link-modal"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <form className="connect-modal" onSubmit={handleSubmit}>
        <div className="connect-modal-header">
          <h2 id="connect-modal-title">
            Connect Cable: <span className="mono">{hostA}</span> ↔ <span className="mono">{hostB}</span>
          </h2>
          <button
            type="button"
            className="terminal-tab-close"
            aria-label="Close connect modal"
            onClick={onCancel}
          >
            ×
          </button>
        </div>

        <div className="connect-modal-body">
          <div className="connect-field">
            <label htmlFor="connect-select-a" className="field-label">
              {hostA} ({sourceNode.role})
            </label>
            <select
              id="connect-select-a"
              data-testid="connect-if-a"
              className="select-input mono"
              value={ifA}
              onChange={(e) => setIfA(e.target.value)}
              disabled={defaultSourceIf === ''}
            >
              {defaultSourceIf === '' && <option value="">No free interfaces</option>}
              {sourcePorts.map((port) => {
                const peer = wiredInfo.map.get(`${sourceNode.id}:${port}`);
                return (
                  <option key={port} value={port} disabled={Boolean(peer)}>
                    {peer ? `${port} (used → ${peer})` : port}
                  </option>
                );
              })}
            </select>
          </div>

          <div className="connect-arrow" aria-hidden="true">↔</div>

          <div className="connect-field">
            <label htmlFor="connect-select-b" className="field-label">
              {hostB} ({targetNode.role})
            </label>
            <select
              id="connect-select-b"
              data-testid="connect-if-b"
              className="select-input mono"
              value={ifB}
              onChange={(e) => setIfB(e.target.value)}
              disabled={defaultTargetIf === ''}
            >
              {defaultTargetIf === '' && <option value="">No free interfaces</option>}
              {targetPorts.map((port) => {
                const peer = wiredInfo.map.get(`${targetNode.id}:${port}`);
                return (
                  <option key={port} value={port} disabled={Boolean(peer)}>
                    {peer ? `${port} (used → ${peer})` : port}
                  </option>
                );
              })}
            </select>
          </div>
        </div>

        {!canConnect && (
          <div className="connect-warning" role="alert">
            One of these devices has no free physical interfaces. Unlink an existing cable first.
          </div>
        )}

        <div className="connect-modal-footer">
          <button type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button
            ref={submitBtnRef}
            type="submit"
            className="btn btn-primary"
            data-testid="connect-link-submit"
            disabled={!canConnect}
          >
            Connect
          </button>
        </div>
      </form>
    </div>
  );
}

export default ConnectLinkModal;
