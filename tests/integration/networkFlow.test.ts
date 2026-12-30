import { describe, expect, it } from 'vitest';
import {
  createEmptyConfigNode,
  createEmptyDeviceConfig,
  getDefaultInterfaces,
  type ConfigNode,
  type LabDocument,
} from '../../src/engine/types.ts';
import { setConfigPath } from '../../src/engine/configTree.ts';
import { deleteConfigPath } from '../../src/engine/configCliOps.ts';
import { evaluateTopology } from '../../src/engine/evaluator.ts';
import { createForwardingTableRouteFilter } from '../../src/engine/policyEngine.ts';
import { tracePacket } from '../../src/engine/packetTracer.ts';

function cfg(lines: readonly (readonly string[])[]): ConfigNode {
  let tree = createEmptyConfigNode();
  for (const tokens of lines) {
    tree = setConfigPath(tree, tokens);
  }
  return tree;
}

function makeEndToEndLab(): LabDocument {
  // Topology: HostA (10.1.10.10/24) <-> SW1 (VLAN 10) <-> R1 (10.1.10.1 & 10.0.12.1) <-> R2 (10.0.12.2 & 10.2.20.1) <-> HostB (10.2.20.20/24)
  const sw1Cfg = cfg([
    ['system', 'host-name', 'SW1'],
    ['system', 'root-authentication', 'plain-text-password', 'Juniper123!'],
    ['vlans', 'LAN10', 'vlan-id', '10'],
    ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'ethernet-switching', 'interface-mode', 'access'],
    ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'ethernet-switching', 'vlan', 'members', 'LAN10'],
    ['interfaces', 'ge-0/0/1', 'unit', '0', 'family', 'ethernet-switching', 'interface-mode', 'access'],
    ['interfaces', 'ge-0/0/1', 'unit', '0', 'family', 'ethernet-switching', 'vlan', 'members', 'LAN10'],
  ]);

  const r1Cfg = cfg([
    ['system', 'host-name', 'R1'],
    ['system', 'root-authentication', 'plain-text-password', 'Juniper123!'],
    ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'address', '10.1.10.1/24'],
    ['interfaces', 'ge-0/0/1', 'unit', '0', 'family', 'inet', 'address', '10.0.12.1/30'],
    ['routing-options', 'static', 'route', '10.2.20.0/24', 'next-hop', '10.0.12.2'],
  ]);

  const r2Cfg = cfg([
    ['system', 'host-name', 'R2'],
    ['system', 'root-authentication', 'plain-text-password', 'Juniper123!'],
    ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'address', '10.0.12.2/30'],
    ['interfaces', 'ge-0/0/1', 'unit', '0', 'family', 'inet', 'address', '10.2.20.1/24'],
    ['routing-options', 'static', 'route', '10.1.10.0/24', 'next-hop', '10.0.12.1'],
  ]);

  return {
    schemaVersion: 1,
    id: 'e2e-flow',
    name: 'HostA-SW1-R1-R2-HostB',
    nodes: [
      {
        id: 'hostA',
        role: 'host',
        name: 'HostA',
        position: { x: 0, y: 0 },
        interfaces: getDefaultInterfaces('host'),
        config: createEmptyDeviceConfig(),
        hostState: { ipv4: '10.1.10.10/24', gateway: '10.1.10.1', adminUp: true },
      },
      {
        id: 'sw1',
        role: 'switch',
        name: 'SW1',
        position: { x: 100, y: 0 },
        interfaces: getDefaultInterfaces('switch'),
        config: { ...createEmptyDeviceConfig(), active: sw1Cfg, candidate: sw1Cfg },
      },
      {
        id: 'r1',
        role: 'router',
        name: 'R1',
        position: { x: 200, y: 0 },
        interfaces: getDefaultInterfaces('router'),
        config: { ...createEmptyDeviceConfig(), active: r1Cfg, candidate: r1Cfg },
      },
      {
        id: 'r2',
        role: 'router',
        name: 'R2',
        position: { x: 300, y: 0 },
        interfaces: getDefaultInterfaces('router'),
        config: { ...createEmptyDeviceConfig(), active: r2Cfg, candidate: r2Cfg },
      },
      {
        id: 'hostB',
        role: 'host',
        name: 'HostB',
        position: { x: 400, y: 0 },
        interfaces: getDefaultInterfaces('host'),
        config: createEmptyDeviceConfig(),
        hostState: { ipv4: '10.2.20.20/24', gateway: '10.2.20.1', adminUp: true },
      },
    ],
    links: [
      { id: 'l1', a: { nodeId: 'hostA', ifName: 'eth0' }, b: { nodeId: 'sw1', ifName: 'ge-0/0/0' } },
      { id: 'l2', a: { nodeId: 'sw1', ifName: 'ge-0/0/1' }, b: { nodeId: 'r1', ifName: 'ge-0/0/0' } },
      { id: 'l3', a: { nodeId: 'r1', ifName: 'ge-0/0/1' }, b: { nodeId: 'r2', ifName: 'ge-0/0/0' } },
      { id: 'l4', a: { nodeId: 'r2', ifName: 'ge-0/0/1' }, b: { nodeId: 'hostB', ifName: 'eth0' } },
    ],
  };
}

describe('Multi-node network flow integration', () => {
  it('succeeds across HostA -> SW1 -> R1 -> R2 -> HostB and reacts immediately to broken VLAN, missing route, and firewall discard', () => {
    const base = makeEndToEndLab();
    const policyFilter = createForwardingTableRouteFilter();

    // 1. Working end-to-end path
    const okEval = evaluateTopology(base, { routePolicyFilter: policyFilter });
    const okTrace = tracePacket(base, okEval, { sourceNodeId: 'hostA', destinationIp: '10.2.20.20' });
    expect(okTrace.reachable).toBe(true);
    expect(okTrace.steps.some((s) => s.action === 'l2-forward' && s.nodeId === 'sw1' && s.vlanId === 10)).toBe(true);
    expect(okTrace.steps.some((s) => s.nodeId === 'r1')).toBe(true);
    expect(okTrace.steps.some((s) => s.nodeId === 'r2')).toBe(true);

    // 2. Break VLAN on SW1 ge-0/0/1 (move router port to VLAN 20 while HostA stays in VLAN 10)
    const brokenVlanDoc: LabDocument = {
      ...base,
      nodes: base.nodes.map((n) => {
        if (n.id !== 'sw1') return n;
        let next = setConfigPath(n.config.active, ['vlans', 'WRONG', 'vlan-id', '20']);
        next = deleteConfigPath(next, ['interfaces', 'ge-0/0/1', 'unit', '0', 'family', 'ethernet-switching', 'vlan', 'members', 'LAN10']).tree;
        next = setConfigPath(next, ['interfaces', 'ge-0/0/1', 'unit', '0', 'family', 'ethernet-switching', 'vlan', 'members', 'WRONG']);
        return { ...n, config: { ...n.config, active: next, candidate: next } };
      }),
    };
    const vlanEval = evaluateTopology(brokenVlanDoc, { routePolicyFilter: policyFilter });
    const vlanTrace = tracePacket(brokenVlanDoc, vlanEval, { sourceNodeId: 'hostA', destinationIp: '10.2.20.20' });
    expect(vlanTrace.reachable).toBe(false);
    expect(vlanTrace.failureReason).toMatch(/VLAN|ARP|L2/i);

    // 3. Remove static route on R1 -> no route to 10.2.20.20
    const noRouteDoc: LabDocument = {
      ...base,
      nodes: base.nodes.map((n) => {
        if (n.id !== 'r1') return n;
        const next = deleteConfigPath(n.config.active, ['routing-options', 'static', 'route', '10.2.20.0/24']).tree;
        return { ...n, config: { ...n.config, active: next, candidate: next } };
      }),
    };
    const noRouteEval = evaluateTopology(noRouteDoc, { routePolicyFilter: policyFilter });
    const noRouteTrace = tracePacket(noRouteDoc, noRouteEval, { sourceNodeId: 'hostA', destinationIp: '10.2.20.20' });
    expect(noRouteTrace.reachable).toBe(false);
    expect(noRouteTrace.failureReason).toMatch(/No route/i);

    // 4. Insert stateless firewall discard filter on R2 ge-0/0/0 input blocking ICMP from 10.1.10.0/24
    const fwDoc: LabDocument = {
      ...base,
      nodes: base.nodes.map((n) => {
        if (n.id !== 'r2') return n;
        let next = n.config.active;
        next = setConfigPath(next, ['firewall', 'family', 'inet', 'filter', 'BLOCK-A', 'term', 'DENY-ICMP', 'from', 'source-address', '10.1.10.0/24']);
        next = setConfigPath(next, ['firewall', 'family', 'inet', 'filter', 'BLOCK-A', 'term', 'DENY-ICMP', 'from', 'protocol', 'icmp']);
        next = setConfigPath(next, ['firewall', 'family', 'inet', 'filter', 'BLOCK-A', 'term', 'DENY-ICMP', 'then', 'discard']);
        next = setConfigPath(next, ['firewall', 'family', 'inet', 'filter', 'BLOCK-A', 'term', 'ALLOW-REST', 'then', 'accept']);
        next = setConfigPath(next, ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'filter', 'input', 'BLOCK-A']);
        return { ...n, config: { ...n.config, active: next, candidate: next } };
      }),
    };
    const fwEval = evaluateTopology(fwDoc, { routePolicyFilter: policyFilter });
    const fwIcmpTrace = tracePacket(fwDoc, fwEval, {
      sourceNodeId: 'hostA',
      destinationIp: '10.2.20.20',
      protocol: 'icmp',
    });
    expect(fwIcmpTrace.reachable).toBe(false);
    expect(fwIcmpTrace.steps.some((s) => s.action === 'firewall-discard' && s.termName === 'DENY-ICMP')).toBe(true);

    // TCP traffic is still accepted by ALLOW-REST term
    const fwTcpTrace = tracePacket(fwDoc, fwEval, {
      sourceNodeId: 'hostA',
      destinationIp: '10.2.20.20',
      protocol: 'tcp',
      dstPort: 443,
    });
    expect(fwTcpTrace.reachable).toBe(true);
  });
});
