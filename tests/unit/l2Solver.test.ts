import { describe, expect, it } from 'vitest';
import { setConfigPath } from '../../src/engine/configTree.ts';
import { evaluateTopology } from '../../src/engine/evaluator.ts';
import { tracePacket } from '../../src/engine/packetTracer.ts';
import {
  renderEthernetSwitchingInterface,
  renderLacpInterfaces,
  renderLldpNeighbors,
  renderSpanningTreeBridge,
  renderSpanningTreeInterface,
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

function makeNode(
  id: string,
  role: 'router' | 'switch' | 'host',
  name: string,
  active: ConfigNode = createEmptyConfigNode(),
  hostState?: DeviceNode['hostState'],
): DeviceNode {
  return {
    id,
    role,
    name,
    position: { x: 0, y: 0 },
    interfaces: getDefaultInterfaces(role),
    config: { ...createEmptyDeviceConfig(), active, candidate: active },
    ...(hostState ? { hostState } : {}),
  };
}

describe('EX/QFX ELS L2 Engine (V2-08, V2-09, V2-10)', () => {
  it('negotiates LACP ae0 bundles, survives single-link failure, and fails on passive+passive or minimum-links violation (V2-08)', () => {
    const sw1Cfg = cfg([
      ['system', 'host-name', 'SW1'],
      ['system', 'root-authentication', 'plain-text-password', 'Juniper123!'],
      ['chassis', 'aggregated-devices', 'ethernet', 'device-count', '2'],
      ['vlans', 'DATA', 'vlan-id', '10'],
      ['interfaces', 'ge-0/0/0', 'ether-options', '802.3ad', 'ae0'],
      ['interfaces', 'ge-0/0/1', 'ether-options', '802.3ad', 'ae0'],
      ['interfaces', 'ae0', 'aggregated-ether-options', 'lacp', 'active'],
      ['interfaces', 'ae0', 'aggregated-ether-options', 'minimum-links', '1'],
      ['interfaces', 'ae0', 'unit', '0', 'family', 'ethernet-switching', 'interface-mode', 'trunk'],
      ['interfaces', 'ae0', 'unit', '0', 'family', 'ethernet-switching', 'vlan', 'members', 'DATA'],
      ['interfaces', 'ge-0/0/2', 'unit', '0', 'family', 'ethernet-switching', 'interface-mode', 'access'],
      ['interfaces', 'ge-0/0/2', 'unit', '0', 'family', 'ethernet-switching', 'vlan', 'members', 'DATA'],
    ]);

    const sw2Cfg = cfg([
      ['system', 'host-name', 'SW2'],
      ['system', 'root-authentication', 'plain-text-password', 'Juniper123!'],
      ['chassis', 'aggregated-devices', 'ethernet', 'device-count', '2'],
      ['vlans', 'DATA', 'vlan-id', '10'],
      ['interfaces', 'ge-0/0/0', 'ether-options', '802.3ad', 'ae0'],
      ['interfaces', 'ge-0/0/1', 'ether-options', '802.3ad', 'ae0'],
      ['interfaces', 'ae0', 'aggregated-ether-options', 'lacp', 'passive'],
      ['interfaces', 'ae0', 'unit', '0', 'family', 'ethernet-switching', 'interface-mode', 'trunk'],
      ['interfaces', 'ae0', 'unit', '0', 'family', 'ethernet-switching', 'vlan', 'members', 'DATA'],
      ['interfaces', 'ge-0/0/2', 'unit', '0', 'family', 'ethernet-switching', 'interface-mode', 'access'],
      ['interfaces', 'ge-0/0/2', 'unit', '0', 'family', 'ethernet-switching', 'vlan', 'members', 'DATA'],
    ]);

    const doc: LabDocument = {
      schemaVersion: 1,
      id: 'lacp-test',
      name: 'LACP Test',
      nodes: [
        makeNode('pc1', 'host', 'PC1', createEmptyConfigNode(), { ipv4: '10.10.0.10/24', adminUp: true }),
        makeNode('sw1', 'switch', 'SW1', sw1Cfg),
        makeNode('sw2', 'switch', 'SW2', sw2Cfg),
        makeNode('pc2', 'host', 'PC2', createEmptyConfigNode(), { ipv4: '10.10.0.20/24', adminUp: true }),
      ],
      links: [
        { id: 'l-p1', a: { nodeId: 'pc1', ifName: 'eth0' }, b: { nodeId: 'sw1', ifName: 'ge-0/0/2' } },
        { id: 'l-ae-1', a: { nodeId: 'sw1', ifName: 'ge-0/0/0' }, b: { nodeId: 'sw2', ifName: 'ge-0/0/0' } },
        { id: 'l-ae-2', a: { nodeId: 'sw1', ifName: 'ge-0/0/1' }, b: { nodeId: 'sw2', ifName: 'ge-0/0/1' } },
        { id: 'l-p2', a: { nodeId: 'sw2', ifName: 'ge-0/0/2' }, b: { nodeId: 'pc2', ifName: 'eth0' } },
      ],
    };

    const evalUp = evaluateTopology(doc);
    expect(evalUp.nodes['sw1']?.interfaces['ae0']?.linkUp).toBe(true);
    expect(evalUp.nodes['sw1']?.lacpBundles?.[0]?.activeLinks).toBe(2);
    expect(renderLacpInterfaces(evalUp.nodes['sw1']!)).toContain('Collecting/Distributing');
    expect(tracePacket(doc, evalUp, { sourceNodeId: 'pc1', destinationIp: '10.10.0.20' }).reachable).toBe(true);

    // Disable one member link — bundle stays up because minimum-links is 1
    const sw1OneDown = setConfigPath(sw1Cfg, ['interfaces', 'ge-0/0/0', 'disable']);
    const docOneDown: LabDocument = {
      ...doc,
      nodes: doc.nodes.map((n) =>
        n.id === 'sw1' ? { ...n, config: { ...n.config, active: sw1OneDown, candidate: sw1OneDown } } : n,
      ),
    };
    const evalOneDown = evaluateTopology(docOneDown);
    expect(evalOneDown.nodes['sw1']?.interfaces['ae0']?.linkUp).toBe(true);
    expect(evalOneDown.nodes['sw1']?.lacpBundles?.[0]?.activeLinks).toBe(1);
    expect(tracePacket(docOneDown, evalOneDown, { sourceNodeId: 'pc1', destinationIp: '10.10.0.20' }).reachable).toBe(true);

    // Raise minimum-links to 2 while 1 member is down -> bundle goes down
    const sw1Min2 = setConfigPath(sw1OneDown, ['interfaces', 'ae0', 'aggregated-ether-options', 'minimum-links', '2']);
    const docMin2: LabDocument = {
      ...doc,
      nodes: doc.nodes.map((n) =>
        n.id === 'sw1' ? { ...n, config: { ...n.config, active: sw1Min2, candidate: sw1Min2 } } : n,
      ),
    };
    const evalMin2 = evaluateTopology(docMin2);
    expect(evalMin2.nodes['sw1']?.interfaces['ae0']?.linkUp).toBe(false);
    expect(tracePacket(docMin2, evalMin2, { sourceNodeId: 'pc1', destinationIp: '10.10.0.20' }).reachable).toBe(false);

    // Both sides passive -> LACP fails to negotiate
    const sw1Passive = setConfigPath(sw1Cfg, ['interfaces', 'ae0', 'aggregated-ether-options', 'lacp', 'passive']);
    const docPassive: LabDocument = {
      ...doc,
      nodes: doc.nodes.map((n) =>
        n.id === 'sw1'
          ? {
              ...n,
              config: {
                ...n.config,
                active: {
                  ...sw1Passive,
                  children: {
                    ...sw1Passive.children,
                    interfaces: {
                      ...sw1Passive.children['interfaces']!,
                      children: {
                        ...sw1Passive.children['interfaces']!.children,
                        ae0: {
                          ...sw1Passive.children['interfaces']!.children['ae0']!,
                          children: {
                            ...sw1Passive.children['interfaces']!.children['ae0']!.children,
                            'aggregated-ether-options': setConfigPath(createEmptyConfigNode(), ['lacp', 'passive']),
                          },
                        },
                      },
                    },
                  },
                },
              },
            }
          : n,
      ),
    };
    const evalPassive = evaluateTopology(docPassive);
    expect(evalPassive.nodes['sw1']?.interfaces['ae0']?.linkUp).toBe(false);
  });

  it('elects RSTP Root Bridge in a 3-switch triangle, blocks alternate loop port, and fails over when primary link breaks (V2-09)', () => {
    const makeSwCfg = (name: string, priority: string) =>
      cfg([
        ['system', 'host-name', name],
        ['system', 'root-authentication', 'plain-text-password', 'Juniper123!'],
        ['vlans', 'CORP', 'vlan-id', '10'],
        ['protocols', 'rstp', 'bridge-priority', priority],
        ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'ethernet-switching', 'interface-mode', 'trunk'],
        ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'ethernet-switching', 'vlan', 'members', 'CORP'],
        ['interfaces', 'ge-0/0/1', 'unit', '0', 'family', 'ethernet-switching', 'interface-mode', 'trunk'],
        ['interfaces', 'ge-0/0/1', 'unit', '0', 'family', 'ethernet-switching', 'vlan', 'members', 'CORP'],
        ['interfaces', 'ge-0/0/2', 'unit', '0', 'family', 'ethernet-switching', 'interface-mode', 'access'],
        ['interfaces', 'ge-0/0/2', 'unit', '0', 'family', 'ethernet-switching', 'vlan', 'members', 'CORP'],
      ]);

    const doc: LabDocument = {
      schemaVersion: 1,
      id: 'rstp-triangle',
      name: 'RSTP Triangle',
      nodes: [
        makeNode('sw1', 'switch', 'SW1', makeSwCfg('SW1', '4k')),
        makeNode('sw2', 'switch', 'SW2', makeSwCfg('SW2', '8k')),
        makeNode('sw3', 'switch', 'SW3', makeSwCfg('SW3', '16k')),
        makeNode('pc1', 'host', 'PC1', createEmptyConfigNode(), { ipv4: '10.1.0.10/24', adminUp: true }),
        makeNode('pc2', 'host', 'PC2', createEmptyConfigNode(), { ipv4: '10.1.0.20/24', adminUp: true }),
      ],
      links: [
        { id: 'l-12', a: { nodeId: 'sw1', ifName: 'ge-0/0/0' }, b: { nodeId: 'sw2', ifName: 'ge-0/0/0' } },
        { id: 'l-13', a: { nodeId: 'sw1', ifName: 'ge-0/0/1' }, b: { nodeId: 'sw3', ifName: 'ge-0/0/0' } },
        { id: 'l-23', a: { nodeId: 'sw2', ifName: 'ge-0/0/1' }, b: { nodeId: 'sw3', ifName: 'ge-0/0/1' } },
        { id: 'l-p1', a: { nodeId: 'pc1', ifName: 'eth0' }, b: { nodeId: 'sw2', ifName: 'ge-0/0/2' } },
        { id: 'l-p2', a: { nodeId: 'pc2', ifName: 'eth0' }, b: { nodeId: 'sw3', ifName: 'ge-0/0/2' } },
      ],
    };

    const evalTriangle = evaluateTopology(doc);
    // SW1 has lowest priority (4096) -> Root Bridge
    expect(evalTriangle.nodes['sw1']?.stpBridge?.isRoot).toBe(true);
    expect(evalTriangle.nodes['sw2']?.stpBridge?.isRoot).toBe(false);
    expect(evalTriangle.nodes['sw3']?.stpBridge?.isRoot).toBe(false);

    // SW3 has higher priority than SW2, so SW3's ge-0/0/1 facing SW2 must be ALT / BLK!
    expect(evalTriangle.nodes['sw3']?.interfaces['ge-0/0/1']?.stpRole).toBe('ALT');
    expect(evalTriangle.nodes['sw3']?.interfaces['ge-0/0/1']?.stpState).toBe('BLK');
    expect(evalTriangle.nodes['sw3']?.interfaces['ge-0/0/0']?.stpRole).toBe('ROOT');
    expect(evalTriangle.nodes['sw3']?.interfaces['ge-0/0/0']?.stpState).toBe('FWD');

    expect(renderSpanningTreeBridge(evalTriangle.nodes['sw1']!)).toContain('4096');
    expect(renderSpanningTreeInterface(evalTriangle.nodes['sw3']!)).toContain('BLK');
    expect(renderEthernetSwitchingInterface(evalTriangle.nodes['sw3']!)).toContain('trunk');

    // End-to-end ping succeeds without loop (PC1 -> SW2 -> SW1 -> SW3 -> PC2)
    expect(tracePacket(doc, evalTriangle, { sourceNodeId: 'pc1', destinationIp: '10.1.0.20' }).reachable).toBe(true);

    // Cut SW1-SW3 primary link -> SW3 ge-0/0/1 reconverges to ROOT/FWD and ping still succeeds!
    const docFailover: LabDocument = {
      ...doc,
      links: doc.links.filter((l) => l.id !== 'l-13'),
    };
    const evalFailover = evaluateTopology(docFailover);
    expect(evalFailover.nodes['sw3']?.interfaces['ge-0/0/1']?.stpRole).toBe('ROOT');
    expect(evalFailover.nodes['sw3']?.interfaces['ge-0/0/1']?.stpState).toBe('FWD');
    expect(tracePacket(docFailover, evalFailover, { sourceNodeId: 'pc1', destinationIp: '10.1.0.20' }).reachable).toBe(true);
  });

  it('routes inter-VLAN traffic via Router-on-a-Stick (vlan-tagging) and populates LLDP neighbors (V2-10)', () => {
    const r1Cfg = cfg([
      ['system', 'host-name', 'R1-ROAS'],
      ['system', 'root-authentication', 'plain-text-password', 'Juniper123!'],
      ['protocols', 'lldp', 'interface', 'all'],
      ['interfaces', 'ge-0/0/0', 'description', 'ROAS-Trunk'],
      ['interfaces', 'ge-0/0/0', 'vlan-tagging'],
      ['interfaces', 'ge-0/0/0', 'unit', '10', 'vlan-id', '10'],
      ['interfaces', 'ge-0/0/0', 'unit', '10', 'family', 'inet', 'address', '10.10.10.1/24'],
      ['interfaces', 'ge-0/0/0', 'unit', '20', 'vlan-id', '20'],
      ['interfaces', 'ge-0/0/0', 'unit', '20', 'family', 'inet', 'address', '10.20.20.1/24'],
    ]);

    const sw1Cfg = cfg([
      ['system', 'host-name', 'SW1-EDGE'],
      ['system', 'root-authentication', 'plain-text-password', 'Juniper123!'],
      ['protocols', 'lldp', 'interface', 'all'],
      ['vlans', 'USERS', 'vlan-id', '10'],
      ['vlans', 'SERVERS', 'vlan-id', '20'],
      ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'ethernet-switching', 'interface-mode', 'trunk'],
      ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'ethernet-switching', 'vlan', 'members', 'USERS'],
      ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'ethernet-switching', 'vlan', 'members', 'SERVERS'],
      ['interfaces', 'ge-0/0/1', 'unit', '0', 'family', 'ethernet-switching', 'interface-mode', 'access'],
      ['interfaces', 'ge-0/0/1', 'unit', '0', 'family', 'ethernet-switching', 'vlan', 'members', 'USERS'],
      ['interfaces', 'ge-0/0/2', 'unit', '0', 'family', 'ethernet-switching', 'interface-mode', 'access'],
      ['interfaces', 'ge-0/0/2', 'unit', '0', 'family', 'ethernet-switching', 'vlan', 'members', 'SERVERS'],
    ]);

    const doc: LabDocument = {
      schemaVersion: 1,
      id: 'roas-lldp',
      name: 'ROAS + LLDP',
      nodes: [
        makeNode('r1', 'router', 'R1', r1Cfg),
        makeNode('sw1', 'switch', 'SW1', sw1Cfg),
        makeNode('pc1', 'host', 'PC1', createEmptyConfigNode(), {
          ipv4: '10.10.10.10/24',
          gateway: '10.10.10.1',
          adminUp: true,
        }),
        makeNode('pc2', 'host', 'PC2', createEmptyConfigNode(), {
          ipv4: '10.20.20.20/24',
          gateway: '10.20.20.1',
          adminUp: true,
        }),
      ],
      links: [
        { id: 'l-rs', a: { nodeId: 'r1', ifName: 'ge-0/0/0' }, b: { nodeId: 'sw1', ifName: 'ge-0/0/0' } },
        { id: 'l-p1', a: { nodeId: 'sw1', ifName: 'ge-0/0/1' }, b: { nodeId: 'pc1', ifName: 'eth0' } },
        { id: 'l-p2', a: { nodeId: 'sw1', ifName: 'ge-0/0/2' }, b: { nodeId: 'pc2', ifName: 'eth0' } },
      ],
    };

    const evalRes = evaluateTopology(doc);
    expect(evalRes.nodes['r1']?.interfaces['ge-0/0/0.10']?.linkUp).toBe(true);
    expect(evalRes.nodes['r1']?.interfaces['ge-0/0/0.20']?.linkUp).toBe(true);

    // Inter-VLAN ping PC1 (VLAN 10) -> SW1 trunk -> R1 ge-0/0/0.10 -> R1 ge-0/0/0.20 -> SW1 trunk -> PC2 (VLAN 20)
    const trace = tracePacket(doc, evalRes, { sourceNodeId: 'pc1', destinationIp: '10.20.20.20' });
    expect(trace.reachable).toBe(true);
    expect(trace.steps.some((s) => s.nodeId === 'r1' && s.action === 'l3-route')).toBe(true);

    // LLDP neighbors populated on both R1 and SW1
    expect(evalRes.nodes['r1']?.lldpNeighbors?.[0]?.remoteSystemName).toBe('SW1-EDGE');
    expect(evalRes.nodes['sw1']?.lldpNeighbors?.[0]?.remoteSystemName).toBe('R1-ROAS');
    expect(renderLldpNeighbors(evalRes.nodes['r1']!)).toContain('SW1-EDGE');
  });
});
