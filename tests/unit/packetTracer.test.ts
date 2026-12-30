import { describe, expect, it, vi } from 'vitest';
import {
  createEmptyConfigNode,
  createEmptyDeviceConfig,
  getDefaultInterfaces,
  type ConfigNode,
  type LabDocument,
} from '../../src/engine/types.ts';
import { setConfigPath } from '../../src/engine/configTree.ts';
import { evaluateTopology } from '../../src/engine/evaluator.ts';
import {
  formatPingOutput,
  formatTracerouteOutput,
  tracePacket,
} from '../../src/engine/packetTracer.ts';

function cfg(lines: readonly (readonly string[])[]): ConfigNode {
  let tree = createEmptyConfigNode();
  for (const tokens of lines) {
    tree = setConfigPath(tree, tokens);
  }
  return tree;
}

describe('PacketTracer unit tests', () => {
  it('traces direct router-to-router ping and traceroute including loopback reachability', () => {
    const r1Cfg = cfg([
      ['system', 'host-name', 'R1'],
      ['system', 'root-authentication', 'plain-text-password', 'Juniper123!'],
      ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'address', '10.0.0.1/30'],
      ['interfaces', 'lo0', 'unit', '0', 'family', 'inet', 'address', '1.1.1.1/32'],
      ['routing-options', 'static', 'route', '2.2.2.2/32', 'next-hop', '10.0.0.2'],
    ]);
    const r2Cfg = cfg([
      ['system', 'host-name', 'R2'],
      ['system', 'root-authentication', 'plain-text-password', 'Juniper123!'],
      ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'address', '10.0.0.2/30'],
      ['interfaces', 'lo0', 'unit', '0', 'family', 'inet', 'address', '2.2.2.2/32'],
      ['routing-options', 'static', 'route', '1.1.1.1/32', 'next-hop', '10.0.0.1'],
    ]);

    const doc: LabDocument = {
      schemaVersion: 1,
      id: 'r1-r2',
      name: 'R1-R2',
      nodes: [
        {
          id: 'r1',
          role: 'router',
          name: 'R1',
          position: { x: 0, y: 0 },
          interfaces: getDefaultInterfaces('router'),
          config: { ...createEmptyDeviceConfig(), active: r1Cfg, candidate: r1Cfg },
        },
        {
          id: 'r2',
          role: 'router',
          name: 'R2',
          position: { x: 200, y: 0 },
          interfaces: getDefaultInterfaces('router'),
          config: { ...createEmptyDeviceConfig(), active: r2Cfg, candidate: r2Cfg },
        },
      ],
      links: [
        { id: 'l1', a: { nodeId: 'r1', ifName: 'ge-0/0/0' }, b: { nodeId: 'r2', ifName: 'ge-0/0/0' } },
      ],
    };

    const evalRes = evaluateTopology(doc);
    const trace = tracePacket(doc, evalRes, {
      sourceNodeId: 'r1',
      destinationIp: '2.2.2.2',
      sourceIp: '1.1.1.1',
    });

    expect(trace.reachable).toBe(true);
    expect(trace.steps.some((s) => s.action === 'deliver' && s.nodeId === 'r2')).toBe(true);

    const pingOut = formatPingOutput(trace, 3, 'junos');
    expect(pingOut).toContain('PING 2.2.2.2');
    expect(pingOut).toContain('3 packets transmitted, 3 packets received, 0% packet loss');

    const trOut = formatTracerouteOutput(trace, 'junos');
    expect(trOut).toContain('traceroute to 2.2.2.2');
    expect(trOut).toContain('R2');
  });

  it('invokes firewall hit callback when a stateless filter matches traffic', () => {
    const onFirewallHit = vi.fn();
    const r1Cfg = cfg([
      ['system', 'host-name', 'R1'],
      ['system', 'root-authentication', 'plain-text-password', 'Juniper123!'],
      ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'address', '10.0.0.1/30'],
    ]);
    const r2Cfg = cfg([
      ['system', 'host-name', 'R2'],
      ['system', 'root-authentication', 'plain-text-password', 'Juniper123!'],
      ['firewall', 'family', 'inet', 'filter', 'DROP-ICMP', 'term', 'T1', 'from', 'protocol', 'icmp'],
      ['firewall', 'family', 'inet', 'filter', 'DROP-ICMP', 'term', 'T1', 'then', 'count', 'icmp-dropped'],
      ['firewall', 'family', 'inet', 'filter', 'DROP-ICMP', 'term', 'T1', 'then', 'log'],
      ['firewall', 'family', 'inet', 'filter', 'DROP-ICMP', 'term', 'T1', 'then', 'discard'],
      ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'address', '10.0.0.2/30'],
      ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'filter', 'input', 'DROP-ICMP'],
    ]);

    const doc: LabDocument = {
      schemaVersion: 1,
      id: 'fw-test',
      name: 'FW Test',
      nodes: [
        {
          id: 'r1',
          role: 'router',
          name: 'R1',
          position: { x: 0, y: 0 },
          interfaces: getDefaultInterfaces('router'),
          config: { ...createEmptyDeviceConfig(), active: r1Cfg, candidate: r1Cfg },
        },
        {
          id: 'r2',
          role: 'router',
          name: 'R2',
          position: { x: 200, y: 0 },
          interfaces: getDefaultInterfaces('router'),
          config: { ...createEmptyDeviceConfig(), active: r2Cfg, candidate: r2Cfg },
        },
      ],
      links: [
        { id: 'l1', a: { nodeId: 'r1', ifName: 'ge-0/0/0' }, b: { nodeId: 'r2', ifName: 'ge-0/0/0' } },
      ],
    };

    const evalRes = evaluateTopology(doc);
    const trace = tracePacket(
      doc,
      evalRes,
      { sourceNodeId: 'r1', destinationIp: '10.0.0.2', protocol: 'icmp' },
      { onFirewallHit },
    );

    expect(trace.reachable).toBe(false);
    expect(trace.steps.some((s) => s.action === 'firewall-discard' && s.filterName === 'DROP-ICMP')).toBe(true);
    expect(onFirewallHit).toHaveBeenCalledWith(
      expect.objectContaining({
        nodeId: 'r2',
        filterName: 'DROP-ICMP',
        counterName: 'icmp-dropped',
        logged: true,
        action: 'discard',
      }),
    );
  });
});
