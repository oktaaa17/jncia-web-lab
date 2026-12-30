import { describe, expect, it } from 'vitest';
import {
  createEmptyConfigNode,
  createEmptyDeviceConfig,
  getDefaultInterfaces,
  type ConfigNode,
  type LabDocument,
} from '../../src/engine/types.ts';
import { setConfigPath } from '../../src/engine/configTree.ts';
import {
  canonicalizeCidr,
  cidrContainsCidr,
  ipInCidr,
  longestPrefixMatch,
} from '../../src/engine/ipMath.ts';
import { evaluateTopology } from '../../src/engine/evaluator.ts';

function buildConfig(lines: readonly (readonly string[])[]): ConfigNode {
  let tree = createEmptyConfigNode();
  for (const tokens of lines) {
    tree = setConfigPath(tree, tokens);
  }
  return tree;
}

describe('ipMath', () => {
  it('canonicalizes IPv4 and IPv6 CIDRs and checks containment accurately', () => {
    expect(canonicalizeCidr('10.0.1.55/24')).toBe('10.0.1.0/24');
    expect(canonicalizeCidr('2001:0db8:0001::55/64')).toBe('2001:db8:1::/64');

    expect(ipInCidr('10.0.1.200', '10.0.1.0/24')).toBe(true);
    expect(ipInCidr('10.0.2.1', '10.0.1.0/24')).toBe(false);
    expect(ipInCidr('172.16.5.4', '0.0.0.0/0')).toBe(true);

    expect(ipInCidr('2001:db8:1::abcd', '2001:db8:1::/64')).toBe(true);
    expect(ipInCidr('2001:db8:2::1', '2001:db8:1::/64')).toBe(false);

    expect(cidrContainsCidr('10.0.0.0/16', '10.0.5.0/24')).toBe(true);
    expect(cidrContainsCidr('10.0.5.0/24', '10.0.0.0/16')).toBe(false);
  });

  it('performs longest-prefix match with administrative preference tie-breaking', () => {
    const routes = [
      { table: 'inet.0' as const, prefix: '0.0.0.0/0', protocol: 'Static' as const, preference: 5, nextHop: '10.0.0.2', active: true },
      { table: 'inet.0' as const, prefix: '10.10.0.0/16', protocol: 'Static' as const, preference: 5, nextHop: '10.0.0.3', active: true },
      { table: 'inet.0' as const, prefix: '10.10.1.0/24', protocol: 'Static' as const, preference: 20, nextHop: '10.0.0.9', active: false },
      { table: 'inet.0' as const, prefix: '10.10.1.0/24', protocol: 'Static' as const, preference: 5, nextHop: '10.0.0.4', active: true },
    ];

    expect(longestPrefixMatch('10.10.1.50', routes, 'inet.0')?.nextHop).toBe('10.0.0.4');
    expect(longestPrefixMatch('10.10.9.50', routes, 'inet.0')?.nextHop).toBe('10.0.0.3');
    expect(longestPrefixMatch('8.8.8.8', routes, 'inet.0')?.nextHop).toBe('10.0.0.2');
  });
});

describe('evaluateTopology', () => {
  it('computes link up/down matching, VLAN membership, IRB gateway, MAC/ARP tables, and IPv4/IPv6 routes', () => {
    const swCfg = buildConfig([
      ['system', 'host-name', 'SW1'],
      ['system', 'root-authentication', 'plain-text-password', 'Juniper123!'],
      ['vlans', 'SALES', 'vlan-id', '10'],
      ['vlans', 'SALES', 'l3-interface', 'irb.10'],
      ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'ethernet-switching', 'interface-mode', 'access'],
      ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'ethernet-switching', 'vlan', 'members', 'SALES'],
      ['interfaces', 'ge-0/0/1', 'unit', '0', 'family', 'ethernet-switching', 'interface-mode', 'trunk'],
      ['interfaces', 'ge-0/0/1', 'unit', '0', 'family', 'ethernet-switching', 'vlan', 'members', 'SALES'],
      ['interfaces', 'irb', 'unit', '10', 'family', 'inet', 'address', '10.10.10.1/24'],
      ['interfaces', 'irb', 'unit', '10', 'family', 'inet6', 'address', '2001:db8:10::1/64'],
      ['routing-options', 'static', 'route', '0.0.0.0/0', 'next-hop', '10.10.10.254'],
    ]);

    const r1Cfg = buildConfig([
      ['system', 'host-name', 'R1'],
      ['system', 'root-authentication', 'plain-text-password', 'Juniper123!'],
      ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'address', '10.10.10.254/24'],
      ['interfaces', 'ge-0/0/1', 'disable'],
      ['interfaces', 'ge-0/0/1', 'unit', '0', 'family', 'inet', 'address', '192.168.99.1/24'],
      ['routing-options', 'static', 'route', '10.20.0.0/16', 'next-hop', '10.10.10.1'],
      ['routing-options', 'static', 'route', '10.20.0.0/16', 'preference', '10'],
      ['routing-options', 'rib', 'inet6.0', 'static', 'route', '2001:db8:20::/64', 'next-hop', '2001:db8:10::1'],
      ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet6', 'address', '2001:db8:10::254/64'],
    ]);

    const doc: LabDocument = {
      schemaVersion: 1,
      id: 'eval-lab',
      name: 'Eval Test',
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
          position: { x: 100, y: 0 },
          interfaces: getDefaultInterfaces('switch'),
          config: { ...createEmptyDeviceConfig(), active: swCfg, candidate: swCfg },
        },
        {
          id: 'r1',
          role: 'router',
          name: 'R1',
          position: { x: 200, y: 0 },
          interfaces: getDefaultInterfaces('router'),
          config: { ...createEmptyDeviceConfig(), active: r1Cfg, candidate: r1Cfg },
        },
      ],
      links: [
        { id: 'l1', a: { nodeId: 'pc1', ifName: 'eth0' }, b: { nodeId: 'sw1', ifName: 'ge-0/0/0' } },
        { id: 'l2', a: { nodeId: 'sw1', ifName: 'ge-0/0/1' }, b: { nodeId: 'r1', ifName: 'ge-0/0/0' } },
      ],
    };

    const res = evaluateTopology(doc);

    expect(res.linkUpById['l1']).toBe(true);
    expect(res.linkUpById['l2']).toBe(true);

    const sw = res.nodes['sw1']!;
    expect(sw.vlans.find((v) => v.name === 'SALES')?.vlanId).toBe(10);
    expect(sw.vlans.find((v) => v.name === 'SALES')?.memberInterfaces).toEqual(
      expect.arrayContaining(['ge-0/0/0', 'ge-0/0/1']),
    );
    expect(sw.interfaces['irb.10']?.linkUp).toBe(true);
    expect(sw.macTable.some((m) => m.vlanId === 10 && m.interfaceName === 'ge-0/0/0')).toBe(true);
    expect(sw.routes.some((r) => r.table === 'inet.0' && r.prefix === '0.0.0.0/0' && r.active)).toBe(true);

    const r1 = res.nodes['r1']!;
    expect(r1.interfaces['ge-0/0/1']?.adminUp).toBe(false);
    expect(r1.interfaces['ge-0/0/1']?.linkUp).toBe(false);
    // Disabled interface should not install Direct route
    expect(r1.routes.some((r) => r.prefix === '192.168.99.0/24')).toBe(false);
    // Static IPv4 route with custom preference 10 and IPv6 static route installed
    expect(r1.routes.find((r) => r.prefix === '10.20.0.0/16')?.preference).toBe(10);
    expect(r1.routes.some((r) => r.table === 'inet6.0' && r.prefix === '2001:db8:20::/64' && r.active)).toBe(true);
    // ARP sees PC1 and SW1 IRB across VLAN 10
    expect(r1.arpTable.some((a) => a.ip === '10.10.10.10')).toBe(true);
  });
});
