import { describe, expect, it } from 'vitest';
import {
  completeCommand,
  getCommandHelp,
  normalizeConfigPath,
  validateArgToken,
} from '../../src/schema/junosSchema.ts';

describe('validateArgToken', () => {
  it('validates CIDR, IP, interface, VLAN ID, port, and protocol tokens', () => {
    expect(validateArgToken('ipv4-cidr', '10.0.1.1/24')).toBe(true);
    expect(validateArgToken('ipv4-cidr', '300.0.1.1/24')).toBe(false);
    expect(validateArgToken('ipv6-cidr', '2001:db8::1/64')).toBe(true);
    expect(validateArgToken('ip-address', '192.168.10.1')).toBe(true);
    expect(validateArgToken('ip-address', '2001:db8::2')).toBe(true);
    expect(validateArgToken('interface', 'ge-0/0/0')).toBe(true);
    expect(validateArgToken('interface', 'irb.10')).toBe(true);
    expect(validateArgToken('interface', 'eth0')).toBe(true);
    expect(validateArgToken('vlan-id', '100')).toBe(true);
    expect(validateArgToken('vlan-id', '4095')).toBe(false);
    expect(validateArgToken('port', '443')).toBe(true);
    expect(validateArgToken('port', '70000')).toBe(false);
    expect(validateArgToken('protocol', 'icmp')).toBe(true);
    expect(validateArgToken('protocol', 'bogus')).toBe(false);
  });
});

describe('getCommandHelp and role filtering', () => {
  it('filters switch-only operational commands like vlans and ethernet-switching', () => {
    const routerHelp = getCommandHelp('operational', 'router', ['show', '']);
    const switchHelp = getCommandHelp('operational', 'switch', ['show', '']);

    expect(routerHelp.some((h) => h.keyword === 'interfaces')).toBe(true);
    expect(routerHelp.some((h) => h.keyword === 'vlans')).toBe(false);
    expect(routerHelp.some((h) => h.keyword === 'ethernet-switching')).toBe(false);

    expect(switchHelp.some((h) => h.keyword === 'vlans')).toBe(true);
    expect(switchHelp.some((h) => h.keyword === 'ethernet-switching')).toBe(true);
  });

  it('provides config-mode help relative to active editPath', () => {
    const help = getCommandHelp('configuration', 'router', ['set', ''], {
      editPath: ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet'],
    });
    const keywords = help.map((h) => h.keyword);
    expect(keywords).toContain('address');
    expect(keywords).toContain('filter');
  });

  it('provides pipe filter help after a | token', () => {
    const help = getCommandHelp('configuration', 'router', ['show', '|', '']);
    const keywords = help.map((h) => h.keyword);
    expect(keywords).toContain('compare');
    expect(keywords).toContain('display');
    expect(keywords).toContain('match');
    expect(keywords).toContain('count');
  });

  it('exposes Linux-style commands for host role', () => {
    const topHelp = getCommandHelp('host', 'host', ['']);
    const keywords = topHelp.map((h) => h.keyword);
    expect(keywords).toContain('ip');
    expect(keywords).toContain('ping');
    expect(keywords).toContain('traceroute');
    expect(keywords).toContain('arp');

    const ipHelp = getCommandHelp('host', 'host', ['ip', '']);
    expect(ipHelp.map((h) => h.keyword)).toEqual(expect.arrayContaining(['addr', 'link', 'route']));
  });
});

describe('completeCommand (Tab completion)', () => {
  it('expands unambiguous prefixes automatically', () => {
    const res = completeCommand('operational', 'router', 'sh int ter');
    expect(res.completedLine).toBe('show interfaces terse ');
    expect(res.candidates).toHaveLength(1);
  });

  it('lists ambiguous candidates without guessing a single branch', () => {
    const res = completeCommand('configuration', 'router', 'commit c');
    expect(res.candidates.map((c) => c.text)).toEqual(
      expect.arrayContaining(['check', 'confirmed', 'comment']),
    );
  });

  it('completes dynamic interface names from node context', () => {
    const res = completeCommand('configuration', 'router', 'set interfaces ge-0/0/1', {
      interfaces: ['ge-0/0/0', 'ge-0/0/1', 'lo0'],
    });
    expect(res.completedLine).toBe('set interfaces ge-0/0/1 ');
  });

  it('normalizes official v2 CLI Explorer MX router & EX ELS switch hierarchies and emits friendly ELS hints (V2-07)', () => {
    // MX router hierarchies: OSPF, BGP, ROAS vlan-tagging, uRPF, routing-instances, LACP, LLDP
    expect(
      normalizeConfigPath(['protocols', 'ospf', 'area', '0.0.0.0', 'interface', 'ge-0/0/0.0', 'passive'], 'router').ok,
    ).toBe(true);
    expect(
      normalizeConfigPath(['protocols', 'bgp', 'group', 'EBGP', 'neighbor', '10.0.0.2', 'peer-as', '65002'], 'router').ok,
    ).toBe(true);
    expect(
      normalizeConfigPath(['interfaces', 'ge-0/0/0', 'vlan-tagging'], 'router').ok,
    ).toBe(true);
    expect(
      normalizeConfigPath(['interfaces', 'ge-0/0/0.10', 'vlan-id', '10'], 'router').ok,
    ).toBe(true);
    expect(
      normalizeConfigPath(['interfaces', 'ge-0/0/0.0', 'family', 'inet', 'rpf-check', 'mode', 'loose'], 'router').ok,
    ).toBe(true);
    expect(
      normalizeConfigPath(['routing-instances', 'CUST-A', 'instance-type', 'virtual-router'], 'router').ok,
    ).toBe(true);
    expect(
      normalizeConfigPath(['chassis', 'aggregated-devices', 'ethernet', 'device-count', '4'], 'switch').ok,
    ).toBe(true);

    // EX ELS switch hierarchies: RSTP, LACP, switch-options, LLDP, interface-range
    expect(
      normalizeConfigPath(['protocols', 'rstp', 'bridge-priority', '4k'], 'switch').ok,
    ).toBe(true);
    expect(
      normalizeConfigPath(['switch-options', 'interface', 'ge-0/0/0.0', 'interface-mac-limit', '10', 'packet-action', 'drop'], 'switch').ok,
    ).toBe(true);
    expect(
      normalizeConfigPath(['protocols', 'lldp', 'interface', 'all'], 'switch').ok,
    ).toBe(true);

    // Strict ELS rejects legacy EX syntax with friendly official ELS hint
    const legacyRes = normalizeConfigPath(
      ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'ethernet-switching', 'port-mode', 'trunk'],
      'switch',
    );
    expect(legacyRes.ok).toBe(false);
    if (!legacyRes.ok) {
      expect(legacyRes.error).toContain('ELS hint');
      expect(legacyRes.error).toContain('interface-mode');
    }

    // Dynamic VLAN completion from context
    const vlanComp = completeCommand(
      'configuration',
      'switch',
      'set interfaces ge-0/0/0 unit 0 family ethernet-switching vlan members CO',
      { vlans: ['CORP', 'VOICE'] },
    );
    expect(vlanComp.completedLine).toContain('CORP');
  });
});
