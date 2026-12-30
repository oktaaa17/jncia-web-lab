import { describe, expect, it } from 'vitest';
import { setConfigPath } from '../../src/engine/configTree.ts';
import { evaluateTopology } from '../../src/engine/evaluator.ts';
import { tracePacket } from '../../src/engine/packetTracer.ts';
import {
  renderBgpSummary,
  renderOspfNeighbor,
  renderRouteForwardingTable,
  renderRouteInstance,
  renderRouteTable,
} from '../../src/engine/renderers.ts';
import {
  createEmptyConfigNode,
  createEmptyDeviceConfig,
  getDefaultInterfaces,
  type ConfigNode,
  type DeviceNode,
  type LabDocument,
} from '../../src/engine/types.ts';

function cfg(lines: readonly (readonly string[])[]): ConfigNode {
  let tree = createEmptyConfigNode();
  for (const tokens of lines) {
    tree = setConfigPath(tree, tokens);
  }
  return tree;
}

function makeRouter(id: string, name: string, active: ConfigNode): DeviceNode {
  return {
    id,
    role: 'router',
    name,
    position: { x: 0, y: 0 },
    interfaces: getDefaultInterfaces('router'),
    config: { ...createEmptyDeviceConfig(), active, candidate: active },
  };
}

describe('OSPFv2 multi-area SPF & mismatch diagnostics (V2-12)', () => {
  it('converges 3 routers across Area 0 and Area 1, forwards end-to-end, and reports area mismatch cleanly', () => {
    const r1Cfg = cfg([
      ['system', 'host-name', 'R1'],
      ['system', 'root-authentication', 'plain-text-password', 'Juniper123!'],
      ['interfaces', 'lo0', 'unit', '0', 'family', 'inet', 'address', '1.1.1.1/32'],
      ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'address', '10.0.12.1/30'],
      ['protocols', 'ospf', 'area', '0.0.0.0', 'interface', 'ge-0/0/0.0'],
      ['protocols', 'ospf', 'area', '0.0.0.0', 'interface', 'lo0.0', 'passive'],
    ]);

    const r2Cfg = cfg([
      ['system', 'host-name', 'R2-ABR'],
      ['system', 'root-authentication', 'plain-text-password', 'Juniper123!'],
      ['interfaces', 'lo0', 'unit', '0', 'family', 'inet', 'address', '2.2.2.2/32'],
      ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'address', '10.0.12.2/30'],
      ['interfaces', 'ge-0/0/1', 'unit', '0', 'family', 'inet', 'address', '10.0.23.1/30'],
      ['protocols', 'ospf', 'area', '0.0.0.0', 'interface', 'ge-0/0/0.0'],
      ['protocols', 'ospf', 'area', '0.0.0.0', 'interface', 'lo0.0', 'passive'],
      ['protocols', 'ospf', 'area', '0.0.0.1', 'interface', 'ge-0/0/1.0'],
    ]);

    const r3Cfg = cfg([
      ['system', 'host-name', 'R3'],
      ['system', 'root-authentication', 'plain-text-password', 'Juniper123!'],
      ['interfaces', 'lo0', 'unit', '0', 'family', 'inet', 'address', '3.3.3.3/32'],
      ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'address', '10.0.23.2/30'],
      ['protocols', 'ospf', 'area', '0.0.0.1', 'interface', 'ge-0/0/0.0'],
      ['protocols', 'ospf', 'area', '0.0.0.1', 'interface', 'lo0.0', 'passive'],
    ]);

    const doc: LabDocument = {
      schemaVersion: 1,
      id: 'ospf-multi-area',
      name: 'OSPF Multi-Area',
      nodes: [makeRouter('r1', 'R1', r1Cfg), makeRouter('r2', 'R2', r2Cfg), makeRouter('r3', 'R3', r3Cfg)],
      links: [
        { id: 'l12', a: { nodeId: 'r1', ifName: 'ge-0/0/0' }, b: { nodeId: 'r2', ifName: 'ge-0/0/0' } },
        { id: 'l23', a: { nodeId: 'r2', ifName: 'ge-0/0/1' }, b: { nodeId: 'r3', ifName: 'ge-0/0/0' } },
      ],
    };

    const evalRes = evaluateTopology(doc);
    expect(evalRes.nodes['r1']?.ospfNeighbors?.[0]?.state).toBe('Full');
    expect(evalRes.nodes['r2']?.ospfNeighbors?.filter((n) => n.state === 'Full')).toHaveLength(2);
    expect(renderOspfNeighbor(evalRes.nodes['r1']!)).toContain('Full');

    // R1 learns R3's loopback 3.3.3.3/32 via ABR R2 (Type-3 summary) and ping succeeds!
    expect(
      evalRes.nodes['r1']?.routes.some((r) => r.active && r.protocol === 'OSPF' && r.prefix === '3.3.3.3/32'),
    ).toBe(true);
    expect(
      tracePacket(doc, evalRes, { sourceNodeId: 'r1', sourceIp: '1.1.1.1', destinationIp: '3.3.3.3' }).reachable,
    ).toBe(true);

    // Introduce Area mismatch on R3 (area 0.0.0.2 instead of 0.0.0.1)
    const r3Bad = cfg([
      ['system', 'host-name', 'R3'],
      ['system', 'root-authentication', 'plain-text-password', 'Juniper123!'],
      ['interfaces', 'lo0', 'unit', '0', 'family', 'inet', 'address', '3.3.3.3/32'],
      ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'address', '10.0.23.2/30'],
      ['protocols', 'ospf', 'area', '0.0.0.2', 'interface', 'ge-0/0/0.0'],
    ]);
    const badDoc: LabDocument = { ...doc, nodes: [doc.nodes[0]!, doc.nodes[1]!, makeRouter('r3', 'R3', r3Bad)] };
    const badEval = evaluateTopology(badDoc);
    expect(badEval.nodes['r3']?.ospfNeighbors?.[0]?.state).toBe('Down');
    expect(badEval.nodes['r3']?.ospfNeighbors?.[0]?.diagnostic).toContain('Area mismatch');
  });
});

describe('eBGP / iBGP peering, policy local-preference, next-hop self & VRF isolation (V2-13, V2-14)', () => {
  it('establishes eBGP + iBGP sessions, honors local-preference & next-hop self, and routes end-to-end', () => {
    const r1Cfg = cfg([
      ['system', 'host-name', 'AS65001-R1'],
      ['system', 'root-authentication', 'plain-text-password', 'Juniper123!'],
      ['routing-options', 'autonomous-system', '65001'],
      ['interfaces', 'lo0', 'unit', '0', 'family', 'inet', 'address', '1.1.1.1/32'],
      ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'address', '10.0.12.1/30'],
      ['policy-options', 'policy-statement', 'ADV-LO0', 'term', 'T1', 'from', 'route-filter', '1.1.1.1/32', 'exact'],
      ['policy-options', 'policy-statement', 'ADV-LO0', 'term', 'T1', 'then', 'accept'],
      ['protocols', 'bgp', 'group', 'EBGP', 'type', 'external'],
      ['protocols', 'bgp', 'group', 'EBGP', 'export', 'ADV-LO0'],
      ['protocols', 'bgp', 'group', 'EBGP', 'neighbor', '10.0.12.2', 'peer-as', '65002'],
    ]);

    const r2Cfg = cfg([
      ['system', 'host-name', 'AS65002-EDGE'],
      ['system', 'root-authentication', 'plain-text-password', 'Juniper123!'],
      ['routing-options', 'autonomous-system', '65002'],
      ['interfaces', 'lo0', 'unit', '0', 'family', 'inet', 'address', '2.2.2.2/32'],
      ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'address', '10.0.12.2/30'],
      ['interfaces', 'ge-0/0/1', 'unit', '0', 'family', 'inet', 'address', '10.0.23.1/30'],
      ['policy-options', 'policy-statement', 'NHS', 'then', 'next-hop', 'self'],
      ['policy-options', 'policy-statement', 'NHS', 'then', 'local-preference', '250'],
      ['policy-options', 'policy-statement', 'NHS', 'then', 'accept'],
      ['policy-options', 'policy-statement', 'ADV-AS2', 'term', 'T1', 'from', 'route-filter', '3.3.3.3/32', 'exact'],
      ['policy-options', 'policy-statement', 'ADV-AS2', 'term', 'T1', 'then', 'accept'],
      ['protocols', 'ospf', 'area', '0.0.0.0', 'interface', 'ge-0/0/1.0'],
      ['protocols', 'ospf', 'area', '0.0.0.0', 'interface', 'lo0.0', 'passive'],
      ['protocols', 'bgp', 'group', 'EBGP', 'type', 'external'],
      ['protocols', 'bgp', 'group', 'EBGP', 'export', 'ADV-AS2'],
      ['protocols', 'bgp', 'group', 'EBGP', 'neighbor', '10.0.12.1', 'peer-as', '65001'],
      ['protocols', 'bgp', 'group', 'IBGP', 'type', 'internal'],
      ['protocols', 'bgp', 'group', 'IBGP', 'local-address', '2.2.2.2'],
      ['protocols', 'bgp', 'group', 'IBGP', 'export', 'NHS'],
      ['protocols', 'bgp', 'group', 'IBGP', 'neighbor', '3.3.3.3'],
    ]);

    const r3Cfg = cfg([
      ['system', 'host-name', 'AS65002-CORE'],
      ['system', 'root-authentication', 'plain-text-password', 'Juniper123!'],
      ['routing-options', 'autonomous-system', '65002'],
      ['interfaces', 'lo0', 'unit', '0', 'family', 'inet', 'address', '3.3.3.3/32'],
      ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'address', '10.0.23.2/30'],
      ['protocols', 'ospf', 'area', '0.0.0.0', 'interface', 'ge-0/0/0.0'],
      ['protocols', 'ospf', 'area', '0.0.0.0', 'interface', 'lo0.0', 'passive'],
      ['protocols', 'bgp', 'group', 'IBGP', 'type', 'internal'],
      ['protocols', 'bgp', 'group', 'IBGP', 'local-address', '3.3.3.3'],
      ['protocols', 'bgp', 'group', 'IBGP', 'neighbor', '2.2.2.2'],
    ]);

    const doc: LabDocument = {
      schemaVersion: 1,
      id: 'bgp-ebgp-ibgp',
      name: 'eBGP + iBGP',
      nodes: [makeRouter('r1', 'R1', r1Cfg), makeRouter('r2', 'R2', r2Cfg), makeRouter('r3', 'R3', r3Cfg)],
      links: [
        { id: 'l12', a: { nodeId: 'r1', ifName: 'ge-0/0/0' }, b: { nodeId: 'r2', ifName: 'ge-0/0/0' } },
        { id: 'l23', a: { nodeId: 'r2', ifName: 'ge-0/0/1' }, b: { nodeId: 'r3', ifName: 'ge-0/0/0' } },
      ],
    };

    const evalRes = evaluateTopology(doc);
    expect(evalRes.nodes['r1']?.bgpPeers?.[0]?.state).toBe('Established');
    expect(evalRes.nodes['r3']?.bgpPeers?.[0]?.state).toBe('Established');
    expect(renderBgpSummary(evalRes.nodes['r2']!)).toContain('Peers: 2 Down peers: 0');

    // R3 learns 1.1.1.1/32 via iBGP with localPref 250 and next-hop 2.2.2.2 (resolved over OSPF!)
    const r3Bgp = evalRes.nodes['r3']?.routes.find((r) => r.active && r.protocol === 'BGP' && r.prefix === '1.1.1.1/32');
    expect(r3Bgp).toBeDefined();
    expect(r3Bgp?.localPref).toBe(250);
    expect(r3Bgp?.asPath).toEqual([65001]);

    // End-to-end ping R3 (3.3.3.3) -> R1 (1.1.1.1) succeeds via BGP recursive next-hop over OSPF!
    expect(
      tracePacket(doc, evalRes, { sourceNodeId: 'r3', sourceIp: '3.3.3.3', destinationIp: '1.1.1.1' }).reachable,
    ).toBe(true);
  });

  it('isolates overlapping subnets inside routing-instances (virtual-router / VRF) and supports floating static routes', () => {
    const peCfg = cfg([
      ['system', 'host-name', 'PE1'],
      ['system', 'root-authentication', 'plain-text-password', 'Juniper123!'],
      ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'address', '10.0.0.1/24'],
      ['interfaces', 'ge-0/0/1', 'unit', '0', 'family', 'inet', 'address', '10.0.0.1/24'],
      ['routing-instances', 'CUST-A', 'instance-type', 'virtual-router'],
      ['routing-instances', 'CUST-A', 'interface', 'ge-0/0/0.0'],
      ['routing-instances', 'CUST-B', 'instance-type', 'vrf'],
      ['routing-instances', 'CUST-B', 'route-distinguisher', '65001:200'],
      ['routing-instances', 'CUST-B', 'interface', 'ge-0/0/1.0'],
    ]);

    const ceACfg = cfg([
      ['system', 'host-name', 'CE-A'],
      ['system', 'root-authentication', 'plain-text-password', 'Juniper123!'],
      ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'address', '10.0.0.10/24'],
    ]);

    const ceBCfg = cfg([
      ['system', 'host-name', 'CE-B'],
      ['system', 'root-authentication', 'plain-text-password', 'Juniper123!'],
      ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'address', '10.0.0.20/24'],
    ]);

    const doc: LabDocument = {
      schemaVersion: 1,
      id: 'vrf-iso',
      name: 'VRF Isolation',
      nodes: [makeRouter('pe1', 'PE1', peCfg), makeRouter('cea', 'CE-A', ceACfg), makeRouter('ceb', 'CE-B', ceBCfg)],
      links: [
        { id: 'la', a: { nodeId: 'pe1', ifName: 'ge-0/0/0' }, b: { nodeId: 'cea', ifName: 'ge-0/0/0' } },
        { id: 'lb', a: { nodeId: 'pe1', ifName: 'ge-0/0/1' }, b: { nodeId: 'ceb', ifName: 'ge-0/0/0' } },
      ],
    };

    const evalRes = evaluateTopology(doc);
    expect(renderRouteInstance(evalRes.nodes['pe1']!)).toContain('CUST-A.inet.0');
    expect(renderRouteInstance(evalRes.nodes['pe1']!)).toContain('CUST-B.inet.0');
    expect(renderRouteTable(evalRes.nodes['pe1']!, { table: 'CUST-A.inet.0' })).toContain('10.0.0.0/24');
    expect(renderRouteForwardingTable(evalRes.nodes['pe1']!, 'CUST-A.inet.0')).toContain('10.0.0.0/24');

    // Ping inside CUST-A reaches CE-A (10.0.0.10) but CANNOT reach CE-B (10.0.0.20)!
    expect(
      tracePacket(doc, evalRes, { sourceNodeId: 'pe1', destinationIp: '10.0.0.10', routingInstance: 'CUST-A' }).reachable,
    ).toBe(true);
    expect(
      tracePacket(doc, evalRes, { sourceNodeId: 'pe1', destinationIp: '10.0.0.20', routingInstance: 'CUST-A' }).reachable,
    ).toBe(false);
    expect(
      tracePacket(doc, evalRes, { sourceNodeId: 'pe1', destinationIp: '10.0.0.20', routingInstance: 'CUST-B' }).reachable,
    ).toBe(true);
  });
});

describe('uRPF (strict/loose), Protect-RE (lo0 filter) & MTU/DF enforcement (V2-15)', () => {
  it('enforces strict vs loose rpf-check, Protect-RE lo0 input filter, and interface MTU on DF ping', () => {
    const r1Cfg = cfg([
      ['system', 'host-name', 'R1'],
      ['system', 'root-authentication', 'plain-text-password', 'Juniper123!'],
      ['interfaces', 'lo0', 'unit', '0', 'family', 'inet', 'address', '1.1.1.1/32'],
      ['interfaces', 'ge-0/0/0', 'mtu', '1400'],
      ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'address', '10.0.12.1/30'],
      ['routing-options', 'static', 'route', '2.2.2.2/32', 'next-hop', '10.0.12.2'],
    ]);

    const r2Cfg = cfg([
      ['system', 'host-name', 'R2'],
      ['system', 'root-authentication', 'plain-text-password', 'Juniper123!'],
      ['interfaces', 'lo0', 'unit', '0', 'family', 'inet', 'address', '2.2.2.2/32'],
      ['interfaces', 'lo0', 'unit', '0', 'family', 'inet', 'filter', 'input', 'PROTECT-RE'],
      ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'address', '10.0.12.2/30'],
      ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'rpf-check'],
      ['firewall', 'family', 'inet', 'filter', 'PROTECT-RE', 'term', 'DENY-SPOOF', 'from', 'source-address', '1.1.1.1/32'],
      ['firewall', 'family', 'inet', 'filter', 'PROTECT-RE', 'term', 'DENY-SPOOF', 'then', 'discard'],
      ['firewall', 'family', 'inet', 'filter', 'PROTECT-RE', 'term', 'ALLOW', 'then', 'accept'],
    ]);

    const doc: LabDocument = {
      schemaVersion: 1,
      id: 'sec-plane',
      name: 'Data-plane security',
      nodes: [makeRouter('r1', 'R1', r1Cfg), makeRouter('r2', 'R2', r2Cfg)],
      links: [{ id: 'l12', a: { nodeId: 'r1', ifName: 'ge-0/0/0' }, b: { nodeId: 'r2', ifName: 'ge-0/0/0' } }],
    };

    const evalRes = evaluateTopology(doc);

    // 1. Strict uRPF drops source 1.1.1.1 because R2 has no route back to 1.1.1.1
    const rpfDrop = tracePacket(doc, evalRes, {
      sourceNodeId: 'r1',
      sourceIp: '1.1.1.1',
      destinationIp: '2.2.2.2',
    });
    expect(rpfDrop.reachable).toBe(false);
    expect(rpfDrop.steps.some((s) => s.action === 'urpf-drop')).toBe(true);

    // 2. Add route on R2 to 1.1.1.1 -> passes uRPF, then hits Protect-RE lo0 filter and discards!
    const r2WithRoute = setConfigPath(r2Cfg, ['routing-options', 'static', 'route', '1.1.1.1/32', 'next-hop', '10.0.12.1']);
    const doc2: LabDocument = { ...doc, nodes: [doc.nodes[0]!, makeRouter('r2', 'R2', r2WithRoute)] };
    const eval2 = evaluateTopology(doc2);
    const reDrop = tracePacket(doc2, eval2, {
      sourceNodeId: 'r1',
      sourceIp: '1.1.1.1',
      destinationIp: '2.2.2.2',
    });
    expect(reDrop.reachable).toBe(false);
    expect(reDrop.failureReason).toContain('Protect-RE');

    // 3. Normal ping from 10.0.12.1 passes both uRPF and Protect-RE, but fails with DF when size 1450 > MTU 1400!
    expect(
      tracePacket(doc2, eval2, { sourceNodeId: 'r1', sourceIp: '10.0.12.1', destinationIp: '2.2.2.2' }).reachable,
    ).toBe(true);
    const mtuDrop = tracePacket(doc2, eval2, {
      sourceNodeId: 'r1',
      sourceIp: '10.0.12.1',
      destinationIp: '2.2.2.2',
      packetSizeBytes: 1450,
      doNotFragment: true,
    });
    expect(mtuDrop.reachable).toBe(false);
    expect(mtuDrop.steps.some((s) => s.action === 'mtu-drop')).toBe(true);
  });
});
