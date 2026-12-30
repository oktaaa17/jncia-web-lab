import { describe, expect, it } from 'vitest';
import {
  createEmptyConfigNode,
  createEmptyDeviceConfig,
  getDefaultInterfaces,
  type ConfigNode,
  type LabDocument,
} from '../../src/engine/types.ts';
import { setConfigPath } from '../../src/engine/configTree.ts';
import { evaluateTopology } from '../../src/engine/evaluator.ts';
import { CLISession } from '../../src/engine/cliSession.ts';
import { getPresetById } from '../../src/labs/presets.ts';
import {
  renderArp,
  renderEthernetSwitchingTable,
  renderFirewall,
  renderInterfacesDetailed,
  renderInterfacesTerse,
  renderMonitorInterfaceTraffic,
  renderRouteTable,
  renderVlans,
} from '../../src/engine/renderers.ts';

function cfg(lines: readonly (readonly string[])[]): ConfigNode {
  let tree = createEmptyConfigNode();
  for (const tokens of lines) {
    tree = setConfigPath(tree, tokens);
  }
  return tree;
}

function makeRichLab(): LabDocument {
  const swCfg = cfg([
    ['system', 'host-name', 'SW1'],
    ['system', 'root-authentication', 'plain-text-password', 'Juniper123!'],
    ['vlans', 'CORP', 'vlan-id', '10'],
    ['vlans', 'CORP', 'l3-interface', 'irb.10'],
    ['interfaces', 'ge-0/0/0', 'description', 'To-PC1'],
    ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'ethernet-switching', 'interface-mode', 'access'],
    ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'ethernet-switching', 'vlan', 'members', 'CORP'],
    ['interfaces', 'irb', 'unit', '10', 'family', 'inet', 'address', '10.10.10.1/24'],
    ['firewall', 'family', 'inet', 'filter', 'EDGE', 'term', 'T1', 'then', 'count', 'edge-hits'],
    ['firewall', 'family', 'inet', 'filter', 'EDGE', 'term', 'T1', 'then', 'accept'],
    ['interfaces', 'irb', 'unit', '10', 'family', 'inet', 'filter', 'input', 'EDGE'],
    ['routing-options', 'static', 'route', '0.0.0.0/0', 'next-hop', '10.10.10.10'],
  ]);

  return {
    schemaVersion: 1,
    id: 'render-lab',
    name: 'Render Test',
    nodes: [
      {
        id: 'pc1',
        role: 'host',
        name: 'PC1',
        position: { x: 0, y: 0 },
        interfaces: getDefaultInterfaces('host'),
        config: createEmptyDeviceConfig(),
        hostState: { ipv4: '10.10.10.10/24', gateway: '10.10.10.1', adminUp: true },
      },
      {
        id: 'sw1',
        role: 'switch',
        name: 'SW1',
        position: { x: 200, y: 0 },
        interfaces: getDefaultInterfaces('switch'),
        config: { ...createEmptyDeviceConfig(), active: swCfg, candidate: swCfg },
      },
    ],
    links: [
      { id: 'l1', a: { nodeId: 'pc1', ifName: 'eth0' }, b: { nodeId: 'sw1', ifName: 'ge-0/0/0' } },
    ],
  };
}

describe('Junos operational renderers', () => {
  it('renders interfaces terse, detailed interfaces, route table, vlans, switching table, arp, firewall, and monitor frame', () => {
    const doc = makeRichLab();
    const evalRes = evaluateTopology(doc);
    const sw = evalRes.nodes['sw1']!;

    const terse = renderInterfacesTerse(sw);
    expect(terse).toContain('Interface');
    expect(terse).toContain('ge-0/0/0');
    expect(terse).toContain('eth-switch');
    expect(terse).toContain('irb.10');
    expect(terse).toContain('10.10.10.1/24');

    const detailed = renderInterfacesDetailed(sw, 'ge-0/0/0');
    expect(detailed).toContain('Physical interface: ge-0/0/0');
    expect(detailed).toContain('Description: To-PC1');

    const routes = renderRouteTable(sw);
    expect(routes).toContain('inet.0:');
    expect(routes).toContain('10.10.10.0/24');
    expect(routes).toContain('*[Direct/0]');
    expect(routes).toContain('0.0.0.0/0');
    expect(routes).toContain('*[Static/5]');

    const vlans = renderVlans(sw);
    expect(vlans).toContain('CORP');
    expect(vlans).toContain('10');
    expect(vlans).toContain('ge-0/0/0.0*');

    const macTable = renderEthernetSwitchingTable(sw);
    expect(macTable).toContain('CORP');
    expect(macTable).toContain('ge-0/0/0.0');

    const arp = renderArp(sw);
    expect(arp).toContain('10.10.10.10');
    expect(arp).toContain('irb.10');

    const fw = renderFirewall(sw);
    expect(fw).toContain('Filter: EDGE');
    expect(fw).toContain('edge-hits');

    const monitorTick1 = renderMonitorInterfaceTraffic(sw, 1);
    const monitorTick2 = renderMonitorInterfaceTraffic(sw, 2);
    expect(monitorTick1).toContain('SW1');
    expect(monitorTick1).toContain('ge-0/0/0');
    expect(monitorTick2).not.toBe(monitorTick1);
  });

  it('connects CLISession operational show commands directly to EvaluationResult', () => {
    const doc = makeRichLab();
    const evalRes = evaluateTopology(doc);
    const swNode = doc.nodes[1]!;

    const session = new CLISession(swNode, {
      getEvaluation: () => evalRes,
    });

    expect(session.execute('show interfaces terse').output).toContain('irb.10');
    expect(session.execute('show route | match Static').output).toContain('Static/5');
    expect(session.execute('show vlans').output).toContain('CORP');
    expect(session.execute('show ethernet-switching table').output).toContain('ge-0/0/0.0');
    expect(session.execute('show arp no-resolve').output).toContain('10.10.10.10');
    expect(session.execute('show firewall').output).toContain('edge-hits');
    expect(session.execute('show ethernet-switching interface').output).toContain('ge-0/0/0.0');
    expect(session.execute('show interfaces brief').output).toContain('ge-0/0/0');
    expect(session.execute('show interfaces descriptions').output).toContain('To-PC1');
    expect(session.execute('show interfaces extensive ge-0/0/0').output).toContain('Physical interface: ge-0/0/0');
    expect(session.execute('show route summary').output).toContain('inet.0');
    expect(session.execute('show route extensive').output).toContain('10.10.10.0/24');
    expect(session.execute('show route hidden').output).toBeDefined();
    expect(session.execute('show ipv6 neighbors').output).toBeDefined();
    expect(session.execute('show chassis hardware').output).toContain('Chassis');
    expect(session.execute('show chassis fpc').output).toContain('Online');
    expect(session.execute('show chassis routing-engine').output).toContain('Routing Engine');
    expect(session.execute('show system storage').output).toContain('Filesystem');
    expect(session.execute('show system processes').output).toContain('rpd');
    expect(session.execute('show system connections').output).toContain('Active Internet');
    expect(session.execute('show system alarms').output).toContain('No alarms');
  });

  it('renders v2 OSPF, BGP, RSTP, LACP, LLDP, and VRF operational show commands', () => {
    // OSPF (Lab 8 R2)
    const lab8 = getPresetById('lab-8-ospf-multi-area')!.document;
    const eval8 = evaluateTopology(lab8);
    const r2Session = new CLISession(lab8.nodes[1]!, { getEvaluation: () => eval8 });
    expect(r2Session.execute('show ospf neighbor').output).toContain('Full');
    expect(r2Session.execute('show ospf interface').output).toContain('0.0.0.0');
    expect(r2Session.execute('show ospf database').output).toContain('OSPF database');
    expect(r2Session.execute('show ospf route').output).toContain('1.1.1.1/32');
    expect(r2Session.execute('show ospf overview').output).toContain('Instance: master');

    // BGP (Lab 9 R2)
    const lab9 = getPresetById('lab-9-bgp-peering-policy')!.document;
    const eval9 = evaluateTopology(lab9);
    const bgpSession = new CLISession(lab9.nodes[1]!, { getEvaluation: () => eval9 });
    expect(bgpSession.execute('show bgp summary').output).toContain('Groups:');
    expect(bgpSession.execute('show bgp neighbor').output).toContain('Peer:');
    expect(bgpSession.execute('show route advertising-protocol bgp 3.3.3.3').output).toBeDefined();
    expect(bgpSession.execute('show route receive-protocol bgp 3.3.3.3').output).toBeDefined();

    // RSTP (Lab 7 SW3)
    const lab7 = getPresetById('lab-7-rstp-redundancy')!.document;
    const eval7 = evaluateTopology(lab7);
    const stpSession = new CLISession(lab7.nodes[2]!, { getEvaluation: () => eval7 });
    expect(stpSession.execute('show spanning-tree bridge').output).toContain('STP bridge parameters');
    expect(stpSession.execute('show spanning-tree interface').output).toContain('ge-0/0/0');

    // LACP & LLDP (Lab 6 SW1)
    const lab6 = getPresetById('lab-6-roas-lacp-lldp')!.document;
    const eval6 = evaluateTopology(lab6);
    const lacpSession = new CLISession(lab6.nodes[1]!, { getEvaluation: () => eval6 });
    expect(lacpSession.execute('show lacp interfaces').output).toContain('ae0');
    expect(lacpSession.execute('show lldp neighbors').output).toContain('R1-ROAS');

    // VRF / Forwarding table (Lab 11 PE1)
    const lab11 = getPresetById('lab-11-vrf-routing-instances')!.document;
    const eval11 = evaluateTopology(lab11);
    const vrfSession = new CLISession(lab11.nodes[1]!, { getEvaluation: () => eval11 });
    expect(vrfSession.execute('show route instance').output).toContain('master');
    expect(vrfSession.execute('show route forwarding-table').output).toContain('Destination');
  });
});
