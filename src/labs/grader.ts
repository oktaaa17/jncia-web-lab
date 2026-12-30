import { hasConfigPath } from '../engine/configTree.ts';
import { tracePacket } from '../engine/packetTracer.ts';
import type {
  AssertionResult,
  EvaluationResult,
  GradeReport,
  LabAssertion,
  LabDocument,
  LabPreset,
} from '../engine/types.ts';

function evaluateAssertion(
  assertion: LabAssertion,
  doc: LabDocument,
  evaluation: EvaluationResult,
): AssertionResult {
  switch (assertion.type) {
    case 'config-exists': {
      const node = doc.nodes.find((n) => n.id === assertion.nodeId);
      const passed = Boolean(node && hasConfigPath(node.config.active, assertion.path));
      const inCandidate =
        !passed && Boolean(node && hasConfigPath(node.config.candidate, assertion.path));
      return {
        id: assertion.id,
        description: assertion.description,
        passed,
        ...(inCandidate ? { pendingCommit: true } : {}),
        ...(passed ? {} : { hint: assertion.hint }),
        detail: passed
          ? `Active on ${assertion.nodeId}: '${assertion.path.join(' ')}'`
          : inCandidate
            ? "Configured in candidate — run 'commit' to activate"
            : `Missing active statement '${assertion.path.join(' ')}' on ${assertion.nodeId}`,
      };
    }

    case 'config-absent': {
      const node = doc.nodes.find((n) => n.id === assertion.nodeId);
      const passed = Boolean(node && !hasConfigPath(node.config.active, assertion.path));
      const clearedInCandidate =
        !passed && Boolean(node && !hasConfigPath(node.config.candidate, assertion.path));
      return {
        id: assertion.id,
        description: assertion.description,
        passed,
        ...(clearedInCandidate ? { pendingCommit: true } : {}),
        ...(passed ? {} : { hint: assertion.hint }),
        detail: passed
          ? `Statement '${assertion.path.join(' ')}' is absent on ${assertion.nodeId}`
          : clearedInCandidate
            ? "Removed in candidate — run 'commit' to apply"
            : `Statement '${assertion.path.join(' ')}' is still active on ${assertion.nodeId}`,
      };
    }

    case 'has-rescue': {
      const node = doc.nodes.find((n) => n.id === assertion.nodeId);
      const passed = Boolean(node?.config.rescue);
      return {
        id: assertion.id,
        description: assertion.description,
        passed,
        ...(passed ? {} : { hint: assertion.hint }),
        detail: passed
          ? `Rescue configuration saved on ${assertion.nodeId}`
          : `No rescue configuration found on ${assertion.nodeId}`,
      };
    }

    case 'has-rollback': {
      const node = doc.nodes.find((n) => n.id === assertion.nodeId);
      const count = node?.config.rollbacks.length ?? 0;
      const passed = count >= assertion.minCount;
      return {
        id: assertion.id,
        description: assertion.description,
        passed,
        ...(passed ? {} : { hint: assertion.hint }),
        detail: `Rollback count on ${assertion.nodeId}: ${count} (required >= ${assertion.minCount})`,
      };
    }

    case 'route-exists': {
      const evalNode = evaluation.nodes[assertion.nodeId];
      const match = evalNode?.routes.find(
        (r) =>
          r.active &&
          r.table === assertion.table &&
          r.prefix === assertion.prefix &&
          (!assertion.protocol || r.protocol === assertion.protocol) &&
          (!assertion.nextHop || r.nextHop === assertion.nextHop),
      );
      const passed = Boolean(match);
      return {
        id: assertion.id,
        description: assertion.description,
        passed,
        ...(passed ? {} : { hint: assertion.hint }),
        detail: passed
          ? `Active route ${assertion.prefix} found in ${assertion.nodeId} ${assertion.table}`
          : `Active route ${assertion.prefix} not found in ${assertion.nodeId} ${assertion.table}`,
      };
    }

    case 'route-absent': {
      const evalNode = evaluation.nodes[assertion.nodeId];
      const match = evalNode?.routes.find(
        (r) => r.active && r.table === assertion.table && r.prefix === assertion.prefix,
      );
      const passed = Boolean(evalNode && !match);
      return {
        id: assertion.id,
        description: assertion.description,
        passed,
        ...(passed ? {} : { hint: assertion.hint }),
        detail: passed
          ? `Route ${assertion.prefix} is filtered out of ${assertion.nodeId} ${assertion.table}`
          : `Route ${assertion.prefix} is still active in ${assertion.nodeId} ${assertion.table}`,
      };
    }

    case 'vlan-member': {
      const evalNode = evaluation.nodes[assertion.nodeId];
      const iface = evalNode?.interfaces[assertion.interfaceName];
      const passed = Boolean(iface && iface.vlanMembers.includes(assertion.vlanId));
      return {
        id: assertion.id,
        description: assertion.description,
        passed,
        ...(passed ? {} : { hint: assertion.hint }),
        detail: passed
          ? `${assertion.nodeId} ${assertion.interfaceName} includes VLAN ${assertion.vlanId}`
          : `${assertion.nodeId} ${assertion.interfaceName} VLAN members: [${iface?.vlanMembers.join(', ') ?? 'none'}]`,
      };
    }

    case 'ospf-neighbor': {
      const evalNode = evaluation.nodes[assertion.nodeId];
      const fullNbrs = (evalNode?.ospfNeighbors ?? []).filter(
        (n) => n.state === 'Full' && (!assertion.neighborIp || n.address === assertion.neighborIp),
      );
      const passed = fullNbrs.length >= assertion.expectedFullCount;
      return {
        id: assertion.id,
        description: assertion.description,
        passed,
        ...(passed ? {} : { hint: assertion.hint }),
        detail: `${assertion.nodeId} Full OSPF neighbors: ${fullNbrs.length} (expected >= ${assertion.expectedFullCount})`,
      };
    }

    case 'bgp-peer': {
      const evalNode = evaluation.nodes[assertion.nodeId];
      const peer = (evalNode?.bgpPeers ?? []).find((p) => p.peerIp === assertion.peerIp);
      const passed = peer?.state === assertion.expectedState;
      return {
        id: assertion.id,
        description: assertion.description,
        passed,
        ...(passed ? {} : { hint: assertion.hint }),
        detail: peer
          ? `BGP peer ${assertion.peerIp} state on ${assertion.nodeId}: ${peer.state}${peer.diagnostic ? ` (${peer.diagnostic})` : ''}`
          : `BGP peer ${assertion.peerIp} not configured on ${assertion.nodeId}`,
      };
    }

    case 'stp-role': {
      const evalNode = evaluation.nodes[assertion.nodeId];
      const rootOk =
        assertion.isRoot === undefined || evalNode?.stpBridge?.isRoot === assertion.isRoot;
      const iface = assertion.interfaceName
        ? evalNode?.interfaces[assertion.interfaceName]
        : undefined;
      const roleOk =
        assertion.expectedRole === undefined || iface?.stpRole === assertion.expectedRole;
      const stateOk =
        assertion.expectedState === undefined || iface?.stpState === assertion.expectedState;
      const passed = Boolean(evalNode && rootOk && roleOk && stateOk);
      return {
        id: assertion.id,
        description: assertion.description,
        passed,
        ...(passed ? {} : { hint: assertion.hint }),
        detail: assertion.interfaceName
          ? `${assertion.nodeId} ${assertion.interfaceName} STP: ${iface?.stpRole ?? 'none'}/${iface?.stpState ?? 'none'}`
          : `${assertion.nodeId} RSTP Root: ${evalNode?.stpBridge?.isRoot ? 'yes' : 'no'} (prio ${evalNode?.stpBridge?.bridgePriority ?? '?'})`,
      };
    }

    case 'lacp-up': {
      const evalNode = evaluation.nodes[assertion.nodeId];
      const bundle = (evalNode?.lacpBundles ?? []).find((b) => b.bundleName === assertion.bundleName);
      const minLinks = assertion.minActiveLinks ?? 1;
      const passed = Boolean(bundle?.up && bundle.activeLinks >= minLinks);
      return {
        id: assertion.id,
        description: assertion.description,
        passed,
        ...(passed ? {} : { hint: assertion.hint }),
        detail: bundle
          ? `${assertion.nodeId} ${bundle.bundleName}: ${bundle.up ? 'Up' : 'Down'} (${bundle.activeLinks} active links)`
          : `${assertion.nodeId} ${assertion.bundleName}: not configured`,
      };
    }

    case 'lldp-neighbor': {
      const evalNode = evaluation.nodes[assertion.nodeId];
      const match = (evalNode?.lldpNeighbors ?? []).find(
        (n) =>
          n.localInterface === assertion.localInterface &&
          n.remoteSystemName === assertion.remoteSystemName,
      );
      const passed = Boolean(match);
      return {
        id: assertion.id,
        description: assertion.description,
        passed,
        ...(passed ? {} : { hint: assertion.hint }),
        detail: passed
          ? `LLDP on ${assertion.nodeId} ${assertion.localInterface} sees ${assertion.remoteSystemName}`
          : `Expected LLDP neighbor ${assertion.remoteSystemName} on ${assertion.nodeId} ${assertion.localInterface}`,
      };
    }

    case 'ping': {
      const trace = tracePacket(doc, evaluation, {
        sourceNodeId: assertion.fromNodeId,
        ...(assertion.sourceIp ? { sourceIp: assertion.sourceIp } : {}),
        destinationIp: assertion.destinationIp,
        ...(assertion.routingInstance ? { routingInstance: assertion.routingInstance } : {}),
        protocol: assertion.protocol ?? 'icmp',
        ...(assertion.dstPort !== undefined ? { dstPort: assertion.dstPort } : {}),
        checkReturnPath: true,
      });
      const passed = trace.reachable === assertion.expectReachable;
      return {
        id: assertion.id,
        description: assertion.description,
        passed,
        ...(passed ? {} : { hint: assertion.hint }),
        detail: trace.reachable
          ? `Probe ${assertion.fromNodeId} -> ${assertion.destinationIp} succeeded (${trace.rttMs} ms)`
          : `Probe ${assertion.fromNodeId} -> ${assertion.destinationIp} blocked/failed (${trace.failureReason ?? 'unreachable'})`,
      };
    }
  }
}

export interface LabPopulationStatus {
  readonly ok: boolean;
  readonly nodeCount: number;
  readonly expectedNodeCount: number;
  readonly linkCount: number;
  readonly expectedLinkCount: number;
  readonly rollbackCount: number;
  readonly deviceSummaries: readonly string[];
  readonly issues: readonly string[];
}

export function verifyLabPopulated(
  preset: LabPreset,
  doc: LabDocument,
  evaluation: EvaluationResult,
): LabPopulationStatus {
  const issues: string[] = [];
  const actualById = new Map(doc.nodes.map((n) => [n.id, n]));
  const deviceSummaries: string[] = [];
  let rollbackCount = 0;

  for (const expectedNode of preset.document.nodes) {
    const actualNode = actualById.get(expectedNode.id);
    const evalNode = evaluation.nodes[expectedNode.id];
    if (!actualNode || !evalNode) {
      issues.push(`Missing device "${expectedNode.name}" (${expectedNode.id})`);
      continue;
    }

    const rbs = actualNode.config.rollbacks.length;
    rollbackCount += rbs;
    if (rbs < expectedNode.config.rollbacks.length) {
      issues.push(
        `Device "${evalNode.hostname}" expected ${expectedNode.config.rollbacks.length} rollback(s), found ${rbs}`,
      );
    }

    const details: string[] = [];
    for (const iface of Object.values(evalNode.interfaces)) {
      if (iface.ipv4Addresses[0]) {
        details.push(iface.ipv4Addresses[0]);
        break;
      }
    }
    if (rbs > 0) details.push(`${rbs} rollback${rbs === 1 ? '' : 's'}`);
    if (evalNode.vlans.length > 0) details.push(`${evalNode.vlans.length} VLAN(s)`);
    if (details.length === 0) details.push('blank baseline');

    deviceSummaries.push(`${evalNode.hostname} (${details.join(', ')})`);
  }

  for (const expectedLink of preset.document.links) {
    const found = doc.links.some(
      (l) =>
        (l.a.nodeId === expectedLink.a.nodeId &&
          l.a.ifName === expectedLink.a.ifName &&
          l.b.nodeId === expectedLink.b.nodeId &&
          l.b.ifName === expectedLink.b.ifName) ||
        (l.b.nodeId === expectedLink.a.nodeId &&
          l.b.ifName === expectedLink.a.ifName &&
          l.a.nodeId === expectedLink.b.nodeId &&
          l.a.ifName === expectedLink.b.ifName),
    );
    if (!found) {
      issues.push(
        `Missing cable ${expectedLink.a.nodeId}:${expectedLink.a.ifName} ↔ ${expectedLink.b.nodeId}:${expectedLink.b.ifName}`,
      );
    }
  }

  return {
    ok: issues.length === 0,
    nodeCount: doc.nodes.length,
    expectedNodeCount: preset.document.nodes.length,
    linkCount: doc.links.length,
    expectedLinkCount: preset.document.links.length,
    rollbackCount,
    deviceSummaries,
    issues,
  };
}

export function gradeLab(
  preset: LabPreset,
  doc: LabDocument,
  evaluation: EvaluationResult,
): GradeReport {
  const results = preset.assertions.map((assertion) =>
    evaluateAssertion(assertion, doc, evaluation),
  );
  const score = results.filter((r) => r.passed).length;
  return {
    labId: preset.id,
    passed: score === results.length,
    score,
    total: results.length,
    results,
  };
}
