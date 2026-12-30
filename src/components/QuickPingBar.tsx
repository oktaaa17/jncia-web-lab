import { memo, useMemo, useState } from 'react';
import type { DeviceNode, EvaluationResult, TraceResult } from '../engine/types.ts';

export interface QuickPingBarProps {
  readonly open: boolean;
  readonly nodes: readonly DeviceNode[];
  readonly evaluation: EvaluationResult;
  readonly selectedNodeId: string | null;
  readonly lastTrace: TraceResult | null;
  readonly onRunPing: (fromNodeId: string, destinationIp: string) => void;
  readonly onClearTrace: () => void;
  readonly onClose: () => void;
}

export const QuickPingBar = memo(function QuickPingBar({
  open,
  nodes,
  evaluation,
  selectedNodeId,
  lastTrace,
  onRunPing,
  onClearTrace,
  onClose,
}: QuickPingBarProps) {
  const [chosenSourceId, setChosenSourceId] = useState<string>('');
  const [destIp, setDestIp] = useState<string>('');

  const configuredTargets = useMemo(() => {
    const targets: Array<{ readonly ip: string; readonly label: string; readonly nodeId: string }> = [];
    for (const node of nodes) {
      const evalNode = evaluation.nodes[node.id];
      if (!evalNode) continue;
      for (const iface of Object.values(evalNode.interfaces)) {
        for (const cidr of [...iface.ipv4Addresses, ...iface.ipv6Addresses]) {
          const ip = cidr.split('/')[0];
          if (ip) {
            targets.push({
              ip,
              nodeId: node.id,
              label: `${ip} — ${evalNode.hostname} (${iface.name})`,
            });
          }
        }
      }
    }
    return targets;
  }, [nodes, evaluation]);

  if (!open && !lastTrace) {
    return null;
  }

  // Compact trace result badge when ping was triggered from CLI while Quick Ping input is closed
  if (!open && lastTrace) {
    return (
      <div className="quick-ping-float compact" data-testid="quick-ping-bar" role="status">
        <span
          className={`quick-ping-result mono ${lastTrace.reachable ? 'pass' : 'fail'}`}
          data-testid="quick-ping-status"
          title={lastTrace.failureReason ?? `Reachable in ${lastTrace.rttMs} ms`}
        >
          {lastTrace.reachable
            ? `OK: ${lastTrace.sourceIp} → ${lastTrace.destinationIp} (${lastTrace.rttMs} ms)`
            : `FAIL: ${lastTrace.failureReason ?? 'unreachable'}`}
        </span>
        <button
          type="button"
          className="btn btn-compact"
          data-testid="quick-ping-clear"
          onClick={onClearTrace}
        >
          Clear
        </button>
      </div>
    );
  }

  if (nodes.length < 2) {
    return (
      <div className="quick-ping-float" data-testid="quick-ping-bar" role="status">
        <span className="muted">Add at least 2 devices to run Quick Ping.</span>
        <button
          type="button"
          className="terminal-tab-close"
          aria-label="Close Quick Ping"
          onClick={onClose}
        >
          ×
        </button>
      </div>
    );
  }

  const validSourceId = nodes.some((n) => n.id === chosenSourceId)
    ? chosenSourceId
    : selectedNodeId && nodes.some((n) => n.id === selectedNodeId)
      ? selectedNodeId
      : (nodes[0]?.id ?? '');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const ip = destIp.trim();
    if (!validSourceId || ip.length === 0) return;
    onRunPing(validSourceId, ip);
  };

  return (
    <form
      className="quick-ping-float"
      aria-label="Quick ping connectivity test"
      data-testid="quick-ping-bar"
      onSubmit={handleSubmit}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <span className="quick-ping-label">Ping</span>

      <label htmlFor="quick-ping-source" className="sr-only">
        Source device
      </label>
      <select
        id="quick-ping-source"
        data-testid="quick-ping-source"
        className="select-input quick-ping-select mono"
        value={validSourceId}
        onChange={(e) => setChosenSourceId(e.target.value)}
      >
        {nodes.map((n) => (
          <option key={n.id} value={n.id}>
            {evaluation.nodes[n.id]?.hostname ?? n.name}
          </option>
        ))}
      </select>

      <span className="muted" aria-hidden="true">→</span>

      <label htmlFor="quick-ping-target" className="sr-only">
        Destination IP address
      </label>
      <input
        id="quick-ping-target"
        data-testid="quick-ping-target"
        type="text"
        list="quick-ping-ip-options"
        className="quick-ping-input mono"
        placeholder="Destination IP"
        value={destIp}
        onChange={(e) => setDestIp(e.target.value)}
      />
      <datalist id="quick-ping-ip-options">
        {configuredTargets
          .filter((t) => t.nodeId !== validSourceId)
          .map((t) => (
            <option key={`${t.nodeId}-${t.ip}`} value={t.ip}>
              {t.label}
            </option>
          ))}
      </datalist>

      <button
        type="submit"
        className="btn btn-primary btn-compact"
        data-testid="quick-ping-btn"
        disabled={destIp.trim().length === 0}
      >
        Ping
      </button>

      {lastTrace && (
        <>
          <span
            className={`quick-ping-result mono ${lastTrace.reachable ? 'pass' : 'fail'}`}
            data-testid="quick-ping-status"
            title={lastTrace.failureReason ?? `Reachable in ${lastTrace.rttMs} ms`}
          >
            {lastTrace.reachable
              ? `OK: ${lastTrace.sourceIp} → ${lastTrace.destinationIp} (${lastTrace.rttMs} ms)`
              : `FAIL: ${lastTrace.failureReason ?? 'unreachable'}`}
          </span>
          <button
            type="button"
            className="btn btn-compact"
            data-testid="quick-ping-clear"
            onClick={onClearTrace}
          >
            Clear
          </button>
        </>
      )}

      <button
        type="button"
        className="terminal-tab-close"
        aria-label="Close Quick Ping"
        onClick={onClose}
      >
        ×
      </button>
    </form>
  );
});

export default QuickPingBar;
