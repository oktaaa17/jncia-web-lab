import { describe, expect, it, vi } from 'vitest';
import {
  createEmptyConfigNode,
  createEmptyDeviceConfig,
  getDefaultInterfaces,
  type DeviceNode,
  type LabDocument,
} from '../../src/engine/types.ts';
import { setConfigPath } from '../../src/engine/configTree.ts';
import {
  annotateConfigPath,
  deleteConfigPath,
  diffConfigs,
  formatCurlyConfig,
  formatDisplaySet,
  renameConfigNode,
} from '../../src/engine/configCliOps.ts';
import { validateConfigTree } from '../../src/engine/configValidators.ts';
import { CommitManager } from '../../src/engine/commitManager.ts';
import { LineEditor } from '../../src/engine/lineEditor.ts';
import { applyOutputPipes, splitPipeSegments } from '../../src/engine/pipes.ts';
import { CLISession } from '../../src/engine/cliSession.ts';
import {
  detectIpFamily,
  formatIpv6,
  ipInCidr,
  parseIpv4,
  parseIpv4Cidr,
  parseIpv6,
  parseIpv6Cidr,
  prefixLengthOf,
} from '../../src/engine/ipMath.ts';
import { evaluateTopology } from '../../src/engine/evaluator.ts';
import {
  evaluateFirewallFilter,
  evaluateRoutingPolicy,
  incrementFirewallCounter,
  resolvePortNumber,
} from '../../src/engine/policyEngine.ts';
import {
  formatPingOutput,
  formatTracerouteOutput,
  tracePacket,
} from '../../src/engine/packetTracer.ts';
import {
  renderArp,
  renderEthernetSwitchingTable,
  renderFirewall,
  renderInterfacesDetailed,
  renderInterfacesTerse,
  renderOperationalShowCommand,
  renderRouteTable,
  renderVlans,
} from '../../src/engine/renderers.ts';
import { validateLabDocument } from '../../src/engine/topologyValidation.ts';

function makeSwitch(id = 'sw1', name = 'SW1'): DeviceNode {
  return {
    id,
    role: 'switch',
    name,
    position: { x: 0, y: 0 },
    interfaces: getDefaultInterfaces('switch'),
    config: createEmptyDeviceConfig(),
  };
}

function makeRouter(id = 'r1', name = 'R1'): DeviceNode {
  return {
    id,
    role: 'router',
    name,
    position: { x: 0, y: 0 },
    interfaces: getDefaultInterfaces('router'),
    config: createEmptyDeviceConfig(),
  };
}

function makeHost(id = 'pc1', name = 'PC1'): DeviceNode {
  return {
    id,
    role: 'host',
    name,
    position: { x: 0, y: 0 },
    interfaces: getDefaultInterfaces('host'),
    config: createEmptyDeviceConfig(),
    hostState: { ipv4: '10.0.1.10/24', gateway: '10.0.1.1', adminUp: true },
  };
}

describe('LineEditor full key-sequence coverage', () => {
  it('supports Delete, Home, End, Ctrl+A, Ctrl+E, Ctrl+U, Ctrl+L, Right arrow, history next/draft, and quoted ?', () => {
    const ed = new LineEditor();
    ed.feed('hello world');
    ed.feed('\x1b[H'); // Home
    expect(ed.getCursor()).toBe(0);
    ed.feed('\x1b[3~'); // Delete 'h'
    expect(ed.getBuffer()).toBe('ello world');
    ed.feed('\x1b[F'); // End
    expect(ed.getCursor()).toBe(10);
    ed.feed('\x01'); // Ctrl+A
    expect(ed.getCursor()).toBe(0);
    ed.feed('\x1b[C'); // Right
    expect(ed.getCursor()).toBe(1);
    ed.feed('\x05'); // Ctrl+E
    expect(ed.getCursor()).toBe(10);
    ed.feed('\x1b[D\x1b[D\x1b[D\x1b[D\x1b[D');
    ed.feed('\x15'); // Ctrl+U clears left of cursor
    expect(ed.getBuffer()).toBe('world');
    expect(ed.feed('\x0c')).toEqual([{ type: 'clear' }]);

    // Quoted '?' is treated as literal char rather than help event
    ed.clearBuffer();
    expect(ed.feed('set interfaces ge-0/0/0 description "why?"')).toEqual([]);
    expect(ed.getBuffer()).toContain('"why?"');

    // History navigation forward and back to draft
    ed.feed('\r\n');
    ed.feed('cmd2\r');
    ed.feed('draft');
    ed.feed('\x1b[A');
    expect(ed.getBuffer()).toBe('cmd2');
    ed.feed('\x1b[A');
    expect(ed.getBuffer()).toContain('why?');
    ed.feed('\x1b[B');
    expect(ed.getBuffer()).toBe('cmd2');
    ed.feed('\x1b[B');
    expect(ed.getBuffer()).toBe('draft');
    expect(ed.getHistory()).toHaveLength(2);
  });
});

describe('pipes error and edge cases', () => {
  it('reports invalid pipe syntax and handles compare rollback, no-more, and regex fallback', () => {
    expect(splitPipeSegments('show |').error).toContain('empty pipe');
    expect(splitPipeSegments('show | display xml').displayFormat).toBe('xml');
    expect(splitPipeSegments('show | display yaml').error).toContain('unsupported display');
    expect(splitPipeSegments('show | compare rollback 999').error).toContain('invalid rollback');
    expect(splitPipeSegments('show | match').error).toContain('requires a pattern');
    expect(splitPipeSegments('show | except').error).toContain('requires a pattern');
    expect(splitPipeSegments('show | last 0').error).toContain('invalid line count');
    expect(splitPipeSegments('show | bogus').error).toContain('unknown pipe');

    const cmp = splitPipeSegments('show | compare rollback 2 | no-more');
    expect(cmp.compare).toEqual({ rollbackIndex: 2 });
    expect(cmp.noMore).toBe(true);

    // Invalid regex falls back to literal substring match
    const badRegex = splitPipeSegments('show | match [unclosed');
    expect(applyOutputPipes('line [unclosed here\nother', badRegex.outputPipes)).toBe('line [unclosed here');
    expect(applyOutputPipes('', [{ type: 'count' }])).toBe('Count: 0 lines');
  });
});

describe('configTree & configValidators edge coverage', () => {
  it('handles rename, annotate clearing, mutually exclusive then actions, and validator errors', () => {
    let tree = createEmptyConfigNode();
    tree = setConfigPath(tree, ['firewall', 'family', 'inet', 'filter', 'F1', 'term', 'T1', 'then', 'accept']);
    tree = setConfigPath(tree, ['firewall', 'family', 'inet', 'filter', 'F1', 'term', 'T1', 'then', 'discard']);
    expect(formatDisplaySet(tree)).not.toContain('accept');
    expect(formatDisplaySet(tree)).toContain('discard');

    const ann = annotateConfigPath(tree, ['firewall'], 'Security policy');
    expect(ann.annotated).toBe(true);
    const cleared = annotateConfigPath(ann.tree, ['firewall'], '');
    expect(cleared.tree.children['firewall']?.annotation).toBeUndefined();
    expect(annotateConfigPath(tree, ['missing'], 'x').annotated).toBe(false);

    expect(renameConfigNode(tree, ['firewall'], 'family', 'family').renamed).toBe(false);
    expect(renameConfigNode(tree, ['missing'], 'a', 'b').renamed).toBe(false);
    expect(deleteConfigPath(tree, []).deleted).toBe(false);

    // Diff with deletions and annotation changes
    const diff = diffConfigs(ann.tree, cleared.tree);
    expect(diff).toContain('-   /* Security policy */');
    expect(formatCurlyConfig(tree, ['nonexistent'])).toBe('');

    // Validator edge cases: invalid l3-interface, router eth-switching, mixed families, unknown vlan, invalid static routes, unknown export policy
    let bad = setConfigPath(createEmptyConfigNode(), ['system', 'root-authentication', 'encrypted-password', '$hash$']);
    bad = setConfigPath(bad, ['vlans', 'V1', 'vlan-id', '10']);
    bad = setConfigPath(bad, ['vlans', 'V1', 'l3-interface', 'ge-0/0/0']);
    bad = setConfigPath(bad, ['interfaces', 'ge-0/0/0', 'unit', 'abc', 'family', 'inet', 'address', '10.0.0.1/24']);
    bad = setConfigPath(bad, ['interfaces', 'ge-0/0/1', 'unit', '0', 'family', 'ethernet-switching', 'interface-mode', 'hybrid']);
    bad = setConfigPath(bad, ['interfaces', 'ge-0/0/1', 'unit', '0', 'family', 'ethernet-switching', 'vlan', 'members', 'NO_SUCH_VLAN']);
    bad = setConfigPath(bad, ['interfaces', 'ge-0/0/1', 'unit', '0', 'family', 'ethernet-switching', 'vlan', 'members', '9999']);
    bad = setConfigPath(bad, ['interfaces', 'ge-0/0/1', 'unit', '0', 'family', 'inet', 'address', '10.0.0.1/24']);
    bad = setConfigPath(bad, ['routing-options', 'static', 'route', 'bad-cidr', 'next-hop', '999.1.1.1']);
    bad = setConfigPath(bad, ['routing-options', 'static', 'route', '10.0.0.0/24', 'preference', 'abc']);
    bad = setConfigPath(bad, ['routing-options', 'rib', 'inet6.0', 'static', 'route', 'bad-v6', 'next-hop', 'bad-nh']);
    bad = setConfigPath(bad, ['routing-options', 'forwarding-table', 'export', 'MISSING_POL']);

    const swErrors = validateConfigTree(bad, 'switch');
    expect(swErrors.some((e) => e.includes('invalid l3-interface'))).toBe(true);
    expect(swErrors.some((e) => e.includes('invalid unit'))).toBe(true);
    expect(swErrors.some((e) => e.includes('cannot mix'))).toBe(true);
    expect(swErrors.some((e) => e.includes('hybrid'))).toBe(true);
    expect(swErrors.some((e) => e.includes('NO_SUCH_VLAN'))).toBe(true);
    expect(swErrors.some((e) => e.includes('9999'))).toBe(true);
    expect(swErrors.some((e) => e.includes('bad-cidr'))).toBe(true);
    expect(swErrors.some((e) => e.includes('999.1.1.1'))).toBe(true);
    expect(swErrors.some((e) => e.includes('invalid preference'))).toBe(true);
    expect(swErrors.some((e) => e.includes('bad-v6'))).toBe(true);
    expect(swErrors.some((e) => e.includes('MISSING_POL'))).toBe(true);

    const routerErrors = validateConfigTree(bad, 'router');
    expect(routerErrors.some((e) => e.includes('not supported on router'))).toBe(true);
    expect(validateConfigTree(bad, 'host')).toEqual([]);
  });

  it('covers CommitManager invalid timeout, rollback out-of-range, and exclusive conflict', () => {
    const mgr = new CommitManager('router', createEmptyDeviceConfig());
    expect(mgr.commitConfirmed(0).ok).toBe(false);
    expect(mgr.rollback(-1).ok).toBe(false);
    expect(mgr.rollback(5).ok).toBe(false);
    expect(mgr.enterConfigMode('s1', 'shared').ok).toBe(true);
    expect(mgr.enterConfigMode('s2', 'exclusive').ok).toBe(false);
    mgr.exitConfigMode('s1');
    mgr.dispose();
  });
});

describe('CLISession comprehensive operational, configuration, and host command paths', () => {
  it('exercises all operational and configuration commands, errors, and modes', () => {
    const onMonitorStart = vi.fn();
    const clearFirewallCounters = vi.fn();
    const session = new CLISession(makeRouter('r1', 'R1'), {
      onMonitorStart,
      clearFirewallCounters,
    });

    expect(session.execute('').output).toBe('');
    expect(session.execute('unknowncmd').error).toBeTruthy();
    expect(session.execute('help').output).toContain('Possible completions');
    expect(session.execute('exit').output).toContain('Already at top');
    expect(session.execute('show version').output).toContain('vmx-virtual');
    expect(session.execute('show system uptime').output).toContain('System booted');
    expect(session.execute('show system commit').output).toContain('active');
    expect(session.execute('show system rollback 99').error).toBeTruthy();
    expect(session.execute('show system bad').error).toBeTruthy();
    expect(session.execute('show log messages').output).toContain('no log messages');
    expect(session.execute('show log bad').error).toBeTruthy();
    expect(session.execute('show vlans').error).toContain('only supported on switch');
    expect(session.execute('ping').error).toBeTruthy();
    expect(session.execute('ping 10.0.0.1 count 2 source 10.0.0.2').output).toContain('PING 10.0.0.1');
    expect(session.execute('traceroute').error).toBeTruthy();
    expect(session.execute('traceroute 10.0.0.1').output).toContain('traceroute to 10.0.0.1');
    expect(session.execute('monitor interface traffic').output).toContain('Interface traffic monitor');
    expect(onMonitorStart).toHaveBeenCalledTimes(1);
    expect(session.execute('monitor bad').error).toBeTruthy();
    expect(session.execute('clear firewall').output).toContain('Cleared');
    expect(session.execute('clear bad').error).toBeTruthy();
    expect(session.execute('request bad').error).toBeTruthy();
    expect(session.execute('configure bad').error).toBeTruthy();
    expect(session.execute('show | bogus').error).toBeTruthy();

    // Configure private mode discards uncommitted changes on exit
    expect(session.execute('configure private').output).toContain('private');
    session.execute('set system host-name TEMP');
    expect(session.execute('status').output).toContain('uncommitted changes');
    expect(session.execute('exit').output).toContain('discarded');

    // Configure exclusive + edit, up, rename, annotate, commit check, commit comment, commit confirmed, commit and-quit
    expect(session.execute('configure exclusive').output).toContain('Entering configuration mode');
    session.execute('set system root-authentication plain-text-password Juniper123!');
    session.execute('set system host-name R1-MAIN');
    session.execute('set system login user ops class operator');
    session.execute('edit interfaces ge-0/0/0');
    session.execute('set description "Uplink"');
    expect(session.execute('up 1').output).toBe('[edit interfaces]');
    expect(session.execute('rename ge-0/0/0 to ge-0/0/1').error).toBeUndefined();
    expect(session.execute('annotate ge-0/0/1 "Renamed port"').error).toBeUndefined();
    expect(session.execute('delete missing').error).toBeTruthy();
    expect(session.execute('set').error).toBeTruthy();
    expect(session.execute('edit').error).toBeTruthy();
    expect(session.execute('up 0').error).toBeTruthy();
    expect(session.execute('rename bad').error).toBeTruthy();
    expect(session.execute('annotate bad').error).toBeTruthy();
    expect(session.execute('run').error).toBeTruthy();
    expect(session.execute('top').output).toBe('[edit]');
    expect(session.execute('help').output).toContain('commit');
    expect(session.execute('commit check').output).toContain('succeeds');
    expect(session.execute('commit comment "initial baseline"').didCommit).toBe(true);
    expect(session.execute('commit confirmed 5').didCommit).toBe(true);
    expect(session.execute('commit and-quit').didCommit).toBe(true);
    expect(session.getMode()).toBe('operational');

    expect(session.execute('show system commit').output).toContain('initial baseline');
    expect(session.execute('show system rollback 1 | display set').output).toContain('R1-MAIN');
    expect(session.execute('show system users').output).toContain('ops');
    expect(session.execute('request system configuration rescue save').output).toContain('saved');
    expect(session.execute('request system configuration rescue delete').output).toContain('deleted');

    // Rollback rescue when deleted fails cleanly
    session.execute('configure');
    expect(session.execute('rollback rescue').error).toBeTruthy();
    expect(session.execute('show | compare rollback 99').error).toBeTruthy();
    expect(session.execute('commit bad').error).toBeTruthy();
    expect(session.execute('commit comment').error).toBeTruthy();
    session.dispose();
  });

  it('exercises Linux host CLI error paths, IPv6, routes, arp, clear, traceroute, and help', () => {
    const session = new CLISession(makeHost('pc1', 'PC1'));
    expect(session.execute('help').output).toContain('ip addr');
    expect(session.execute('clear').output).toBe('\x1bc');
    expect(session.execute('hostname').output).toBe('PC1');
    expect(session.execute('arp -n').output).toContain('no entries');
    expect(session.execute('ip addr add 2001:db8::10/64 dev eth0').error).toBeUndefined();
    expect(session.execute('ip addr del 2001:db8::10/64 dev eth0').error).toBeUndefined();
    expect(session.execute('ip addr del 10.0.1.10/24 dev eth0').error).toBeUndefined();
    expect(session.execute('ip addr add bad dev eth0').error).toBeTruthy();
    expect(session.execute('ip addr bogus').error).toBeTruthy();
    expect(session.execute('ip link set eth9 up').error).toBeTruthy();
    expect(session.execute('ip link bogus').error).toBeTruthy();
    expect(session.execute('ip route add 10.5.0.0/16 via 10.0.1.1').error).toBeUndefined();
    expect(session.execute('ip route add default via 2001:db8::1').error).toBeUndefined();
    expect(session.execute('ip route show').output).toContain('10.5.0.0/16');
    expect(session.execute('ip route del 10.5.0.0/16').error).toBeUndefined();
    expect(session.execute('ip route del default').error).toBeUndefined();
    expect(session.execute('ip route add bad via 10.0.1.1').error).toBeTruthy();
    expect(session.execute('ip route add default via bad').error).toBeTruthy();
    expect(session.execute('ip route bogus').error).toBeTruthy();
    expect(session.execute('ip bogus').error).toBeTruthy();
    expect(session.execute('ping').error).toBeTruthy();
    expect(session.execute('ping 10.0.1.1 -c 2').output).toContain('PING 10.0.1.1');
    expect(session.execute('traceroute').error).toBeTruthy();
    expect(session.execute('traceroute 10.0.1.1').output).toContain('traceroute to 10.0.1.1');
    expect(session.execute('nosuchcmd').error).toContain('command not found');
    session.dispose();
  });
});

describe('ipMath, policyEngine, packetTracer, renderers, and topologyValidation edge cases', () => {
  it('covers IPv4/IPv6 parsing edges and invalid inputs', () => {
    expect(parseIpv4('01.0.0.1')).toBeNull();
    expect(parseIpv4('1.2.3')).toBeNull();
    expect(parseIpv4Cidr('10.0.0.1/33')).toBeNull();
    expect(parseIpv6('::1')).toBe(1n);
    expect(formatIpv6(1n)).toBe('::1');
    expect(formatIpv6(0x20010db8000100020003000400050006n)).toBe('2001:db8:1:2:3:4:5:6');
    expect(parseIpv6('2001:::1')).toBeNull();
    expect(parseIpv6('1:2:3:4:5:6:7:8:9')).toBeNull();
    expect(parseIpv6Cidr('2001:db8::1/129')).toBeNull();
    expect(detectIpFamily('not-an-ip')).toBeNull();
    expect(prefixLengthOf('no-slash')).toBe(-1);
    expect(ipInCidr('bad', '10.0.0.0/24')).toBe(false);
    expect(resolvePortNumber('bad-port')).toBeUndefined();
  });

  it('covers policy defaults, firewall counter increments, self-ping, discard/reject routes, and empty renderers', () => {
    expect(evaluateRoutingPolicy(createEmptyConfigNode(), 'MISSING', {
      table: 'inet.0',
      prefix: '10.0.0.0/24',
      protocol: 'Static',
      preference: 5,
      active: true,
    }).action).toBe('accept');

    expect(evaluateFirewallFilter(createEmptyConfigNode(), 'inet', 'MISSING', {
      sourceIp: '10.0.0.1',
      destinationIp: '10.0.0.2',
      protocol: 'icmp',
    }).action).toBe('accept');

    const counters = incrementFirewallCounter([], 'inet', 'F1', 'c1', 2, 100);
    expect(counters[0]?.packets).toBe(2);
    const counters2 = incrementFirewallCounter(counters, 'inet', 'F1', 'c1', 3, 100);
    expect(counters2[0]?.packets).toBe(5);

    // Self-ping, discard route, reject route, and invalid IP in PacketTracer
    let rCfg = setConfigPath(createEmptyConfigNode(), ['system', 'root-authentication', 'plain-text-password', 'p']);
    rCfg = setConfigPath(rCfg, ['interfaces', 'lo0', 'unit', '0', 'family', 'inet', 'address', '1.1.1.1/32']);
    rCfg = setConfigPath(rCfg, ['routing-options', 'static', 'route', '198.51.100.0/24', 'discard']);
    rCfg = setConfigPath(rCfg, ['routing-options', 'static', 'route', '203.0.113.0/24', 'reject']);

    const doc: LabDocument = {
      schemaVersion: 1,
      id: 'edge-trace',
      name: 'Edge Trace',
      nodes: [
        { ...makeRouter('r1', 'R1'), config: { ...createEmptyDeviceConfig(), active: rCfg, candidate: rCfg } },
        makeSwitch('sw1', 'SW1'),
      ],
      links: [],
    };
    const ev = evaluateTopology(doc);

    const selfPing = tracePacket(doc, ev, { sourceNodeId: 'r1', destinationIp: '1.1.1.1' });
    expect(selfPing.reachable).toBe(true);
    expect(formatPingOutput(selfPing, 2, 'linux')).toContain('0% packet loss');

    const discTrace = tracePacket(doc, ev, { sourceNodeId: 'r1', destinationIp: '198.51.100.5' });
    expect(discTrace.reachable).toBe(false);
    expect(formatPingOutput(discTrace, 2, 'junos')).toContain('100% packet loss');
    expect(formatTracerouteOutput(discTrace, 'linux')).toContain('* * *');

    const rejTrace = tracePacket(doc, ev, { sourceNodeId: 'r1', destinationIp: '203.0.113.5' });
    expect(rejTrace.reachable).toBe(false);
    expect(rejTrace.failureReason).toContain('reject');

    expect(tracePacket(doc, ev, { sourceNodeId: 'r1', destinationIp: 'not-ip' }).reachable).toBe(false);
    expect(tracePacket(doc, ev, { sourceNodeId: 'ghost', destinationIp: '1.1.1.1' }).reachable).toBe(false);
    expect(tracePacket(doc, ev, { sourceNodeId: 'sw1', destinationIp: '1.1.1.1' }).reachable).toBe(false);

    // Renderer edge outputs
    const r1Eval = ev.nodes['r1']!;
    const sw1Eval = ev.nodes['sw1']!;
    expect(renderInterfacesTerse(r1Eval)).toContain('lo0');
    expect(renderInterfacesDetailed(r1Eval)).toContain('Physical interface');
    expect(renderInterfacesDetailed(r1Eval, 'ge-9/9/9')).toContain('not found');
    expect(renderRouteTable(r1Eval, { table: 'inet.0', protocol: 'static' })).toContain('Discard');
    expect(renderRouteTable(r1Eval, { lookupTarget: '198.51.100.5' })).toContain('198.51.100.0/24');
    expect(renderRouteTable(sw1Eval)).toContain('empty');
    expect(renderVlans(r1Eval)).toContain('No VLANs');
    expect(renderEthernetSwitchingTable(sw1Eval)).toContain('no MAC entries');
    expect(renderArp(r1Eval)).toContain('no ARP entries');
    expect(renderFirewall(r1Eval)).toContain('no firewall');
    expect(renderFirewall(r1Eval, 'NO_FILTER')).toContain('no counters matched');
    expect(renderOperationalShowCommand(ev, 'r1', ['route', 'table', 'inet.0', 'protocol', 'local'])).toContain('Local');
    expect(renderOperationalShowCommand(ev, 'r1', ['unknown'])).toBeUndefined();

    // Validation errors on non-array nodes/links and duplicate link ids
    expect(validateLabDocument({ schemaVersion: 1, id: '', name: '', nodes: 'x', links: 'y' }).valid).toBe(false);
    expect(validateLabDocument({
      schemaVersion: 1,
      id: 'd1',
      name: 'd1',
      nodes: [makeRouter('r1', 'R1'), makeRouter('r2', 'R2')],
      links: [
        { id: 'dup', a: { nodeId: 'r1', ifName: 'ge-0/0/0' }, b: { nodeId: 'r2', ifName: 'ge-0/0/0' } },
        { id: 'dup', a: { nodeId: 'r1', ifName: 'ge-0/0/1' }, b: { nodeId: 'r2', ifName: 'ge-0/0/1' } },
      ],
    }).valid).toBe(false);
  });
});
