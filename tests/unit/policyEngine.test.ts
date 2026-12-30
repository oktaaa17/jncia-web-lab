import { describe, expect, it } from 'vitest';
import { createEmptyConfigNode, type ConfigNode, type RouteEntry } from '../../src/engine/types.ts';
import { setConfigPath } from '../../src/engine/configTree.ts';
import {
  evaluateFirewallFilter,
  evaluatePolicyChain,
  evaluateRoutingPolicy,
  resolvePortNumber,
} from '../../src/engine/policyEngine.ts';

function buildConfig(lines: readonly (readonly string[])[]): ConfigNode {
  let tree = createEmptyConfigNode();
  for (const tokens of lines) {
    tree = setConfigPath(tree, tokens);
  }
  return tree;
}

describe('evaluateRoutingPolicy', () => {
  it('matches protocol and route-filter (exact / orlonger) in term order with default action', () => {
    const cfg = buildConfig([
      ['policy-options', 'policy-statement', 'FILTER-STATIC', 'term', 'BLOCK-LAB', 'from', 'protocol', 'static'],
      ['policy-options', 'policy-statement', 'FILTER-STATIC', 'term', 'BLOCK-LAB', 'from', 'route-filter', '10.99.0.0/16', 'orlonger'],
      ['policy-options', 'policy-statement', 'FILTER-STATIC', 'term', 'BLOCK-LAB', 'then', 'reject'],
      ['policy-options', 'policy-statement', 'FILTER-STATIC', 'term', 'ALLOW-EXACT', 'from', 'route-filter', '192.168.10.0/24', 'exact'],
      ['policy-options', 'policy-statement', 'FILTER-STATIC', 'term', 'ALLOW-EXACT', 'then', 'accept'],
      ['policy-options', 'policy-statement', 'FILTER-STATIC', 'then', 'accept'],
    ]);

    const blockedStatic: RouteEntry = {
      table: 'inet.0',
      prefix: '10.99.5.0/24',
      protocol: 'Static',
      preference: 5,
      nextHop: '10.0.0.2',
      active: true,
    };
    const directInSameRange: RouteEntry = {
      table: 'inet.0',
      prefix: '10.99.5.0/24',
      protocol: 'Direct',
      preference: 0,
      outInterface: 'ge-0/0/0',
      active: true,
    };
    const exactMatch: RouteEntry = {
      table: 'inet.0',
      prefix: '192.168.10.0/24',
      protocol: 'Static',
      preference: 5,
      nextHop: '10.0.0.2',
      active: true,
    };

    expect(evaluateRoutingPolicy(cfg, 'FILTER-STATIC', blockedStatic)).toEqual({
      action: 'reject',
      matchedTerm: 'BLOCK-LAB',
    });
    expect(evaluateRoutingPolicy(cfg, 'FILTER-STATIC', directInSameRange).action).toBe('accept');
    expect(evaluateRoutingPolicy(cfg, 'FILTER-STATIC', exactMatch)).toEqual({
      action: 'accept',
      matchedTerm: 'ALLOW-EXACT',
    });
  });
});

describe('evaluateFirewallFilter', () => {
  it('evaluates ordered stateless terms, named ports, count/log actions, and Junos implicit discard', () => {
    expect(resolvePortNumber('http')).toBe(80);
    expect(resolvePortNumber('443')).toBe(443);

    const cfg = buildConfig([
      ['firewall', 'family', 'inet', 'filter', 'EDGE-IN', 'term', 'BLOCK-HTTP', 'from', 'protocol', 'tcp'],
      ['firewall', 'family', 'inet', 'filter', 'EDGE-IN', 'term', 'BLOCK-HTTP', 'from', 'destination-port', 'http'],
      ['firewall', 'family', 'inet', 'filter', 'EDGE-IN', 'term', 'BLOCK-HTTP', 'then', 'count', 'dropped-http'],
      ['firewall', 'family', 'inet', 'filter', 'EDGE-IN', 'term', 'BLOCK-HTTP', 'then', 'log'],
      ['firewall', 'family', 'inet', 'filter', 'EDGE-IN', 'term', 'BLOCK-HTTP', 'then', 'discard'],
      ['firewall', 'family', 'inet', 'filter', 'EDGE-IN', 'term', 'ALLOW-ICMP', 'from', 'source-address', '10.0.1.0/24'],
      ['firewall', 'family', 'inet', 'filter', 'EDGE-IN', 'term', 'ALLOW-ICMP', 'from', 'protocol', 'icmp'],
      ['firewall', 'family', 'inet', 'filter', 'EDGE-IN', 'term', 'ALLOW-ICMP', 'then', 'count', 'ok-icmp'],
      ['firewall', 'family', 'inet', 'filter', 'EDGE-IN', 'term', 'ALLOW-ICMP', 'then', 'accept'],
    ]);

    const httpRes = evaluateFirewallFilter(cfg, 'inet', 'EDGE-IN', {
      sourceIp: '10.0.1.10',
      destinationIp: '10.0.2.20',
      protocol: 'tcp',
      dstPort: 80,
    });
    expect(httpRes).toEqual({
      action: 'discard',
      matchedTerm: 'BLOCK-HTTP',
      counterName: 'dropped-http',
      logged: true,
      implicitDiscard: false,
    });

    const icmpRes = evaluateFirewallFilter(cfg, 'inet', 'EDGE-IN', {
      sourceIp: '10.0.1.10',
      destinationIp: '10.0.2.20',
      protocol: 'icmp',
    });
    expect(icmpRes).toEqual({
      action: 'accept',
      matchedTerm: 'ALLOW-ICMP',
      counterName: 'ok-icmp',
      logged: false,
      implicitDiscard: false,
    });

    // Unmatched traffic hits Junos implicit discard at end of firewall filter
    const unmatched = evaluateFirewallFilter(cfg, 'inet', 'EDGE-IN', {
      sourceIp: '192.168.50.5',
      destinationIp: '10.0.2.20',
      protocol: 'udp',
      dstPort: 53,
    });
    expect(unmatched).toEqual({
      action: 'discard',
      logged: false,
      implicitDiscard: true,
    });
  });

  it('supports IPv6 firewall filters and catch-all accept terms', () => {
    const cfg = buildConfig([
      ['firewall', 'family', 'inet6', 'filter', 'V6-IN', 'term', 'REJECT-SSH', 'from', 'protocol', 'tcp'],
      ['firewall', 'family', 'inet6', 'filter', 'V6-IN', 'term', 'REJECT-SSH', 'from', 'destination-port', 'ssh'],
      ['firewall', 'family', 'inet6', 'filter', 'V6-IN', 'term', 'REJECT-SSH', 'then', 'reject'],
      ['firewall', 'family', 'inet6', 'filter', 'V6-IN', 'term', 'ALLOW-REST', 'then', 'accept'],
    ]);

    expect(
      evaluateFirewallFilter(cfg, 'inet6', 'V6-IN', {
        sourceIp: '2001:db8:1::10',
        destinationIp: '2001:db8:2::20',
        protocol: 'tcp',
        dstPort: 22,
      }).action,
    ).toBe('reject');

    expect(
      evaluateFirewallFilter(cfg, 'inet6', 'V6-IN', {
        sourceIp: '2001:db8:1::10',
        destinationIp: '2001:db8:2::20',
        protocol: 'icmp',
      }).action,
    ).toBe('accept');
  });

  it('supports prefix-list, as-path, community, next term, route attribute mutations, and firewall prefix-lists (V2-11 & V2-16)', () => {
    const cfg = buildConfig([
      ['policy-options', 'prefix-list', 'CUST-NETS', '10.50.0.0/16'],
      ['policy-options', 'as-path', 'FROM-65002', '65002'],
      ['policy-options', 'community', 'GOLD', 'members', '65001:100'],
      ['policy-options', 'policy-statement', 'BGP-IN', 'term', 'TAG', 'from', 'prefix-list-filter', 'CUST-NETS', 'orlonger'],
      ['policy-options', 'policy-statement', 'BGP-IN', 'term', 'TAG', 'from', 'as-path', 'FROM-65002'],
      ['policy-options', 'policy-statement', 'BGP-IN', 'term', 'TAG', 'then', 'local-preference', '200'],
      ['policy-options', 'policy-statement', 'BGP-IN', 'term', 'TAG', 'then', 'community', 'add', 'GOLD'],
      ['policy-options', 'policy-statement', 'BGP-IN', 'term', 'TAG', 'then', 'next', 'term'],
      ['policy-options', 'policy-statement', 'BGP-IN', 'term', 'FINAL', 'then', 'as-path-prepend', '65001 65001'],
      ['policy-options', 'policy-statement', 'BGP-IN', 'term', 'FINAL', 'then', 'accept'],
      ['firewall', 'family', 'inet', 'filter', 'PL-FW', 'term', 'ALLOW-MGMT', 'from', 'source-prefix-list', 'CUST-NETS'],
      ['firewall', 'family', 'inet', 'filter', 'PL-FW', 'term', 'ALLOW-MGMT', 'from', 'port', 'ssh'],
      ['firewall', 'family', 'inet', 'filter', 'PL-FW', 'term', 'ALLOW-MGMT', 'then', 'accept'],
    ]);

    const bgpRoute: RouteEntry = {
      table: 'inet.0',
      prefix: '10.50.1.0/24',
      protocol: 'BGP',
      preference: 170,
      asPath: [65002],
      active: true,
    };

    const res = evaluatePolicyChain(cfg, ['BGP-IN'], bgpRoute, 'reject');
    expect(res.action).toBe('accept');
    expect(res.mutations?.localPref).toBe(200);
    expect(res.mutations?.communitiesAdd).toContain('65001:100');
    expect(res.mutations?.asPathPrepend).toEqual([65001, 65001]);

    expect(
      evaluateFirewallFilter(cfg, 'inet', 'PL-FW', {
        sourceIp: '10.50.9.9',
        destinationIp: '1.1.1.1',
        protocol: 'tcp',
        dstPort: 22,
      }).action,
    ).toBe('accept');
  });
});
