import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { setConfigPath } from '../../src/engine/configTree.ts';
import { layoutTopologyLinks } from '../../src/engine/linkGeometry.ts';
import {
  createEmptyConfigNode,
  createEmptyDeviceConfig,
  getDefaultInterfaces,
  type ConfigNode,
  type DeviceNode,
  type LabDocument,
  type LinkEdge,
  type Position,
} from '../../src/engine/types.ts';
import { completeCommand, normalizeConfigPath } from '../../src/schema/junosSchema.ts';
import { LabStore } from '../../src/store/labStore.ts';
import type { StorageLike } from '../../src/store/persistence.ts';

function build50NodeTopology(): LabDocument {
  const nodes: DeviceNode[] = [];
  const links: LinkEdge[] = [];

  // 10 core routers in a ring/chain, each connected to 2 switches, each switch connected to 1 host (10 + 20 + 20 = 50 nodes)
  for (let r = 0; r < 10; r += 1) {
    let rCfg: ConfigNode = createEmptyConfigNode();
    rCfg = setConfigPath(rCfg, ['system', 'host-name', `R${r + 1}`]);
    rCfg = setConfigPath(rCfg, ['system', 'root-authentication', 'plain-text-password', 'Juniper123!']);
    rCfg = setConfigPath(rCfg, ['interfaces', 'lo0', 'unit', '0', 'family', 'inet', 'address', `10.255.0.${r + 1}/32`]);
    rCfg = setConfigPath(rCfg, ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'address', `10.${r + 1}.1.1/24`]);
    rCfg = setConfigPath(rCfg, ['interfaces', 'ge-0/0/1', 'unit', '0', 'family', 'inet', 'address', `10.${r + 1}.2.1/24`]);
    if (r < 9) {
      rCfg = setConfigPath(rCfg, ['interfaces', 'ge-0/0/2', 'unit', '0', 'family', 'inet', 'address', `172.16.${r}.1/30`]);
      rCfg = setConfigPath(rCfg, ['routing-options', 'static', 'route', `10.${r + 2}.1.0/24`, 'next-hop', `172.16.${r}.2`]);
    }
    if (r > 0) {
      rCfg = setConfigPath(rCfg, ['interfaces', 'ge-0/0/3', 'unit', '0', 'family', 'inet', 'address', `172.16.${r - 1}.2/30`]);
    }

    nodes.push({
      id: `r${r + 1}`,
      role: 'router',
      name: `R${r + 1}`,
      position: { x: 100 + r * 140, y: 100 },
      interfaces: getDefaultInterfaces('router'),
      config: { ...createEmptyDeviceConfig(), active: rCfg, candidate: rCfg },
    });

    if (r > 0) {
      links.push({
        id: `link-r${r}-r${r + 1}`,
        a: { nodeId: `r${r}`, ifName: 'ge-0/0/2' },
        b: { nodeId: `r${r + 1}`, ifName: 'ge-0/0/3' },
      });
    }

    for (let s = 0; s < 2; s += 1) {
      const swNum = r * 2 + s + 1;
      let swCfg: ConfigNode = createEmptyConfigNode();
      swCfg = setConfigPath(swCfg, ['system', 'host-name', `SW${swNum}`]);
      swCfg = setConfigPath(swCfg, ['system', 'root-authentication', 'plain-text-password', 'Juniper123!']);
      swCfg = setConfigPath(swCfg, ['vlans', 'LAN', 'vlan-id', '10']);
      swCfg = setConfigPath(swCfg, ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'ethernet-switching', 'interface-mode', 'access']);
      swCfg = setConfigPath(swCfg, ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'ethernet-switching', 'vlan', 'members', 'LAN']);
      swCfg = setConfigPath(swCfg, ['interfaces', 'ge-0/0/1', 'unit', '0', 'family', 'ethernet-switching', 'interface-mode', 'access']);
      swCfg = setConfigPath(swCfg, ['interfaces', 'ge-0/0/1', 'unit', '0', 'family', 'ethernet-switching', 'vlan', 'members', 'LAN']);

      nodes.push({
        id: `sw${swNum}`,
        role: 'switch',
        name: `SW${swNum}`,
        position: { x: 80 + swNum * 70, y: 260 },
        interfaces: getDefaultInterfaces('switch'),
        config: { ...createEmptyDeviceConfig(), active: swCfg, candidate: swCfg },
      });

      links.push({
        id: `link-r${r + 1}-sw${swNum}`,
        a: { nodeId: `r${r + 1}`, ifName: s === 0 ? 'ge-0/0/0' : 'ge-0/0/1' },
        b: { nodeId: `sw${swNum}`, ifName: 'ge-0/0/0' },
      });

      nodes.push({
        id: `pc${swNum}`,
        role: 'host',
        name: `PC${swNum}`,
        position: { x: 80 + swNum * 70, y: 400 },
        interfaces: getDefaultInterfaces('host'),
        config: createEmptyDeviceConfig(),
        hostState: {
          ipv4: `10.${r + 1}.${s + 1}.10/24`,
          gateway: `10.${r + 1}.${s + 1}.1`,
          adminUp: true,
        },
      });

      links.push({
        id: `link-sw${swNum}-pc${swNum}`,
        a: { nodeId: `sw${swNum}`, ifName: 'ge-0/0/1' },
        b: { nodeId: `pc${swNum}`, ifName: 'eth0' },
      });
    }
  }

  return {
    schemaVersion: 1,
    id: 'scale-50',
    name: '50-Node Scale Benchmark',
    nodes,
    links,
  };
}

describe('50-node topology scale benchmark', () => {
  it('initializes 50 nodes in < 1000ms and recomputes commit in < 50ms', () => {
    const doc = build50NodeTopology();
    expect(doc.nodes).toHaveLength(50);

    const t0 = performance.now();
    const store = new LabStore({ initialDocument: doc, skipStorageLoad: true });
    const initMs = performance.now() - t0;

    expect(initMs).toBeLessThan(1000);
    expect(Object.keys(store.getSnapshot().evaluation.nodes)).toHaveLength(50);

    const r1Session = store.getSession('r1')!;
    r1Session.execute('configure');
    // Warm one commit if JIT needs it, then time the commit + full TopologyEvaluator pass
    r1Session.execute('set routing-options static route 192.168.49.0/24 next-hop 172.16.0.2');
    r1Session.execute('commit');

    r1Session.execute('set routing-options static route 192.168.50.0/24 next-hop 172.16.0.2');
    const cStart = performance.now();
    const commitRes = r1Session.execute('commit');
    const commitMs = performance.now() - cStart;

    expect(commitRes.didCommit).toBe(true);
    expect(commitMs).toBeLessThan(50);

    store.dispose();
  });

  it('handles 100 drag frames on a 50-node topology with 0 mid-drag storage writes and 1 write on drop', () => {
    const doc = build50NodeTopology();
    const setItem = vi.fn();
    const storage: StorageLike = {
      getItem: () => null,
      setItem,
      removeItem: () => {},
    };
    const store = new LabStore({ initialDocument: doc, storage, skipStorageLoad: true });

    const positions = new Map<string, Position>(doc.nodes.map((n) => [n.id, n.position]));
    const dragStart = performance.now();

    // Simulate 100 RAF drag frames updating local link geometry without touching storage
    for (let frame = 0; frame < 100; frame += 1) {
      positions.set('r1', { x: 100 + frame * 2, y: 100 + frame });
      layoutTopologyLinks(doc.links, positions, 152, 78);
    }
    expect(setItem).toHaveBeenCalledTimes(0);

    // Single commit on pointerup drop
    store.moveNode('r1', { x: 300, y: 200 });
    const dragTotalMs = performance.now() - dragStart;

    expect(setItem).toHaveBeenCalledTimes(1);
    expect(dragTotalMs).toBeLessThan(50);
    store.dispose();
  });
});

function build50NodeFullProtocolTopology(): LabDocument {
  const nodes: DeviceNode[] = [];
  const links: LinkEdge[] = [];

  // 10 core routers (OSPFv2 backbone + eBGP/iBGP + VRF + LLDP),
  // 20 EX ELS switches (VLANs + RSTP + LACP ae0 on first pair + LLDP),
  // 20 hosts = 50 nodes total.
  for (let r = 0; r < 10; r += 1) {
    const asn = r < 5 ? '65001' : '65002';
    let rCfg: ConfigNode = createEmptyConfigNode();
    rCfg = setConfigPath(rCfg, ['system', 'host-name', `CORE-R${r + 1}`]);
    rCfg = setConfigPath(rCfg, ['system', 'root-authentication', 'plain-text-password', 'Juniper123!']);
    rCfg = setConfigPath(rCfg, ['routing-options', 'router-id', `10.255.0.${r + 1}`]);
    rCfg = setConfigPath(rCfg, ['routing-options', 'autonomous-system', asn]);
    rCfg = setConfigPath(rCfg, ['interfaces', 'lo0', 'unit', '0', 'family', 'inet', 'address', `10.255.0.${r + 1}/32`]);
    rCfg = setConfigPath(rCfg, ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'address', `10.${r + 1}.1.1/24`]);
    rCfg = setConfigPath(rCfg, ['interfaces', 'ge-0/0/1', 'unit', '0', 'family', 'inet', 'address', `10.${r + 1}.2.1/24`]);
    rCfg = setConfigPath(rCfg, ['protocols', 'lldp', 'interface', 'all']);
    rCfg = setConfigPath(rCfg, ['protocols', 'ospf', 'area', '0.0.0.0', 'interface', 'lo0.0', 'passive']);
    rCfg = setConfigPath(rCfg, ['protocols', 'ospf', 'area', '0.0.0.0', 'interface', 'ge-0/0/0.0', 'passive']);

    // VRF on routers 0 and 9
    if (r === 0 || r === 9) {
      rCfg = setConfigPath(rCfg, ['routing-instances', 'CUST-A', 'instance-type', 'virtual-router']);
      rCfg = setConfigPath(rCfg, ['routing-instances', 'CUST-A', 'interface', 'ge-0/0/1.0']);
      rCfg = setConfigPath(rCfg, ['routing-instances', 'CUST-A', 'routing-options', 'static', 'route', '198.51.100.0/24', 'discard']);
    }

    if (r < 9) {
      rCfg = setConfigPath(rCfg, ['interfaces', 'ge-0/0/2', 'unit', '0', 'family', 'inet', 'address', `172.16.${r}.1/30`]);
      if (r !== 4) {
        rCfg = setConfigPath(rCfg, ['protocols', 'ospf', 'area', '0.0.0.0', 'interface', 'ge-0/0/2.0']);
      } else {
        // AS border eBGP peering between CORE-R5 (AS 65001) and CORE-R6 (AS 65002)
        rCfg = setConfigPath(rCfg, ['policy-options', 'policy-statement', 'EXP-LO', 'term', '1', 'from', 'protocol', 'direct']);
        rCfg = setConfigPath(rCfg, ['policy-options', 'policy-statement', 'EXP-LO', 'term', '1', 'then', 'accept']);
        rCfg = setConfigPath(rCfg, ['protocols', 'bgp', 'group', 'EBGP', 'type', 'external']);
        rCfg = setConfigPath(rCfg, ['protocols', 'bgp', 'group', 'EBGP', 'export', 'EXP-LO']);
        rCfg = setConfigPath(rCfg, ['protocols', 'bgp', 'group', 'EBGP', 'peer-as', '65002']);
        rCfg = setConfigPath(rCfg, ['protocols', 'bgp', 'group', 'EBGP', 'neighbor', `172.16.${r}.2`]);
      }
    }
    if (r > 0) {
      rCfg = setConfigPath(rCfg, ['interfaces', 'ge-0/0/3', 'unit', '0', 'family', 'inet', 'address', `172.16.${r - 1}.2/30`]);
      if (r !== 5) {
        rCfg = setConfigPath(rCfg, ['protocols', 'ospf', 'area', '0.0.0.0', 'interface', 'ge-0/0/3.0']);
      } else {
        rCfg = setConfigPath(rCfg, ['policy-options', 'policy-statement', 'EXP-LO', 'term', '1', 'from', 'protocol', 'direct']);
        rCfg = setConfigPath(rCfg, ['policy-options', 'policy-statement', 'EXP-LO', 'term', '1', 'then', 'accept']);
        rCfg = setConfigPath(rCfg, ['protocols', 'bgp', 'group', 'EBGP', 'type', 'external']);
        rCfg = setConfigPath(rCfg, ['protocols', 'bgp', 'group', 'EBGP', 'export', 'EXP-LO']);
        rCfg = setConfigPath(rCfg, ['protocols', 'bgp', 'group', 'EBGP', 'peer-as', '65001']);
        rCfg = setConfigPath(rCfg, ['protocols', 'bgp', 'group', 'EBGP', 'neighbor', `172.16.${r - 1}.1`]);
      }
    }

    nodes.push({
      id: `r${r + 1}`,
      role: 'router',
      name: `CORE-R${r + 1}`,
      position: { x: 100 + r * 140, y: 100 },
      interfaces: getDefaultInterfaces('router'),
      config: { ...createEmptyDeviceConfig(), active: rCfg, candidate: rCfg },
    });

    if (r > 0) {
      links.push({
        id: `link-r${r}-r${r + 1}`,
        a: { nodeId: `r${r}`, ifName: 'ge-0/0/2' },
        b: { nodeId: `r${r + 1}`, ifName: 'ge-0/0/3' },
      });
    }

    for (let s = 0; s < 2; s += 1) {
      const swNum = r * 2 + s + 1;
      let swCfg: ConfigNode = createEmptyConfigNode();
      swCfg = setConfigPath(swCfg, ['system', 'host-name', `SW${swNum}`]);
      swCfg = setConfigPath(swCfg, ['system', 'root-authentication', 'plain-text-password', 'Juniper123!']);
      swCfg = setConfigPath(swCfg, ['vlans', 'LAN', 'vlan-id', '10']);
      swCfg = setConfigPath(swCfg, ['protocols', 'rstp', 'bridge-priority', s === 0 ? '8k' : '32k']);
      swCfg = setConfigPath(swCfg, ['protocols', 'lldp', 'interface', 'all']);
      swCfg = setConfigPath(swCfg, ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'ethernet-switching', 'interface-mode', 'access']);
      swCfg = setConfigPath(swCfg, ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'ethernet-switching', 'vlan', 'members', 'LAN']);
      swCfg = setConfigPath(swCfg, ['interfaces', 'ge-0/0/1', 'unit', '0', 'family', 'ethernet-switching', 'interface-mode', 'access']);
      swCfg = setConfigPath(swCfg, ['interfaces', 'ge-0/0/1', 'unit', '0', 'family', 'ethernet-switching', 'vlan', 'members', 'LAN']);

      // Pair switches 1 & 2 with a 2-link LACP ae0 trunk + redundant link for RSTP
      if (swNum === 1 || swNum === 2) {
        swCfg = setConfigPath(swCfg, ['chassis', 'aggregated-devices', 'ethernet', 'device-count', '1']);
        swCfg = setConfigPath(swCfg, ['interfaces', 'ge-0/0/2', 'ether-options', '802.3ad', 'ae0']);
        swCfg = setConfigPath(swCfg, ['interfaces', 'ge-0/0/3', 'ether-options', '802.3ad', 'ae0']);
        swCfg = setConfigPath(swCfg, ['interfaces', 'ae0', 'aggregated-ether-options', 'lacp', 'active']);
        swCfg = setConfigPath(swCfg, ['interfaces', 'ae0', 'unit', '0', 'family', 'ethernet-switching', 'interface-mode', 'trunk']);
        swCfg = setConfigPath(swCfg, ['interfaces', 'ae0', 'unit', '0', 'family', 'ethernet-switching', 'vlan', 'members', 'LAN']);
      }

      nodes.push({
        id: `sw${swNum}`,
        role: 'switch',
        name: `SW${swNum}`,
        position: { x: 80 + swNum * 70, y: 260 },
        interfaces: getDefaultInterfaces('switch'),
        config: { ...createEmptyDeviceConfig(), active: swCfg, candidate: swCfg },
      });

      links.push({
        id: `link-r${r + 1}-sw${swNum}`,
        a: { nodeId: `r${r + 1}`, ifName: s === 0 ? 'ge-0/0/0' : 'ge-0/0/1' },
        b: { nodeId: `sw${swNum}`, ifName: 'ge-0/0/0' },
      });

      nodes.push({
        id: `pc${swNum}`,
        role: 'host',
        name: `PC${swNum}`,
        position: { x: 80 + swNum * 70, y: 400 },
        interfaces: getDefaultInterfaces('host'),
        config: createEmptyDeviceConfig(),
        hostState: {
          ipv4: `10.${r + 1}.${s + 1}.10/24`,
          gateway: `10.${r + 1}.${s + 1}.1`,
          adminUp: true,
        },
      });

      links.push({
        id: `link-sw${swNum}-pc${swNum}`,
        a: { nodeId: `sw${swNum}`, ifName: 'ge-0/0/1' },
        b: { nodeId: `pc${swNum}`, ifName: 'eth0' },
      });
    }
  }

  links.push(
    { id: 'link-sw1-sw2-lag1', a: { nodeId: 'sw1', ifName: 'ge-0/0/2' }, b: { nodeId: 'sw2', ifName: 'ge-0/0/2' } },
    { id: 'link-sw1-sw2-lag2', a: { nodeId: 'sw1', ifName: 'ge-0/0/3' }, b: { nodeId: 'sw2', ifName: 'ge-0/0/3' } },
  );

  return {
    schemaVersion: 1,
    id: 'scale-50-full-v2',
    name: '50-Node Full-Protocol v2 Benchmark',
    nodes,
    links,
  };
}

describe('v2 performance & bundle budget guards (V2-19)', () => {
  it('converges 50-node OSPF + BGP + RSTP + LACP + LLDP + VRF topology within < 500ms init and < 50ms commit', () => {
    const doc = build50NodeFullProtocolTopology();
    expect(doc.nodes).toHaveLength(50);

    const t0 = performance.now();
    const store = new LabStore({ initialDocument: doc, skipStorageLoad: true });
    const initMs = performance.now() - t0;

    const evalState = store.getSnapshot().evaluation;
    expect(initMs).toBeLessThan(500);
    expect(Object.keys(evalState.nodes)).toHaveLength(50);
    // Verify protocols actually converged
    expect(evalState.nodes['r1']?.ospfNeighbors?.some((n) => n.state === 'Full')).toBe(true);
    expect(evalState.nodes['r5']?.bgpPeers?.some((p) => p.state === 'Established')).toBe(true);
    expect(evalState.nodes['r1']?.routingInstances?.some((ri) => ri.name === 'CUST-A')).toBe(true);
    expect(evalState.nodes['sw1']?.stpBridge?.isRoot).toBe(true);
    expect(evalState.nodes['sw1']?.lacpBundles?.some((b) => b.bundleName === 'ae0' && b.up)).toBe(true);
    expect((evalState.nodes['sw1']?.lldpNeighbors?.length ?? 0)).toBeGreaterThan(0);

    // Measure live commit + full 8-stage convergence
    const r1Session = store.getSession('r1')!;
    r1Session.execute('configure');
    r1Session.execute('set routing-options static route 192.0.2.0/24 next-hop 172.16.0.2');

    const c0 = performance.now();
    const commitRes = r1Session.execute('commit');
    const commitMs = performance.now() - c0;

    expect(commitRes.didCommit).toBe(true);
    expect(commitMs).toBeLessThan(50);
    store.dispose();
  });

  it('completes 1,000 full v2 CLI Explorer lookups and normalizations with < 0.5ms avg latency', () => {
    const queries: ReadonlyArray<{ mode: 'operational' | 'configuration'; role: 'router' | 'switch'; line: string }> = [
      { mode: 'configuration', role: 'router', line: 'set protocols os' },
      { mode: 'configuration', role: 'router', line: 'set protocols bgp group EBGP ' },
      { mode: 'configuration', role: 'router', line: 'set routing-instances CUST-A ' },
      { mode: 'configuration', role: 'router', line: 'set policy-options policy-statement P1 term T1 from ' },
      { mode: 'configuration', role: 'router', line: 'set interfaces ge-0/0/0 unit 0 family inet ' },
      { mode: 'configuration', role: 'switch', line: 'set interfaces ae0 aggregated-ether-options lacp ' },
      { mode: 'configuration', role: 'switch', line: 'set protocols rstp ' },
      { mode: 'configuration', role: 'switch', line: 'set vlans DATA ' },
      { mode: 'operational', role: 'router', line: 'show route ' },
      { mode: 'operational', role: 'switch', line: 'show spanning-tree ' },
    ];

    // Warm schema compile cache
    for (const q of queries) {
      completeCommand(q.mode, q.role, q.line);
    }

    const samples: number[] = [];
    const t0 = performance.now();
    for (let i = 0; i < 1000; i += 1) {
      const q = queries[i % queries.length]!;
      const s0 = performance.now();
      const res = completeCommand(q.mode, q.role, q.line);
      samples.push(performance.now() - s0);
      expect(res.candidates.length).toBeGreaterThan(0);
    }
    const avgCompleteMs = (performance.now() - t0) / 1000;
    samples.sort((a, b) => a - b);
    const p95CompleteMs = samples[949]!;

    expect(avgCompleteMs).toBeLessThan(0.5);
    expect(p95CompleteMs).toBeLessThan(0.5);

    const normPaths: ReadonlyArray<{ role: 'router' | 'switch'; tokens: readonly string[] }> = [
      { role: 'router', tokens: ['prot', 'ospf', 'area', '0.0.0.0', 'int', 'ge-0/0/0.0'] },
      { role: 'router', tokens: ['prot', 'bgp', 'group', 'EBGP', 'peer-as', '65002'] },
      { role: 'switch', tokens: ['int', 'ge-0/0/0.0', 'fam', 'eth', 'interface-mode', 'trunk'] },
      { role: 'router', tokens: ['routing-o', 'stat', 'route', '10.0.0.0/8', 'qualified-next-hop', '10.0.12.2', 'pref', '25'] },
    ];
    const n0 = performance.now();
    for (let i = 0; i < 1000; i += 1) {
      const p = normPaths[i % normPaths.length]!;
      expect(normalizeConfigPath(p.tokens, p.role).ok).toBe(true);
    }
    const avgNormMs = (performance.now() - n0) / 1000;
    expect(avgNormMs).toBeLessThan(0.5);
  });

  it('executes a 100-line load set terminal paste in < 30ms with <= 1 storage write', () => {
    const doc = build50NodeTopology();
    const setItem = vi.fn();
    const storage: StorageLike = {
      getItem: () => null,
      setItem,
      removeItem: () => {},
    };
    const store = new LabStore({ initialDocument: doc, storage, skipStorageLoad: true });
    const session = store.getSession('r1')!;
    session.execute('configure');

    const lines: string[] = [];
    for (let i = 1; i <= 50; i += 1) {
      lines.push(`set routing-options static route 10.200.${i}.0/24 next-hop 172.16.0.2`);
      lines.push(`set policy-options prefix-list BULK-PFX 10.200.${i}.0/24`);
    }
    expect(lines).toHaveLength(100);

    // Warm code paths once before timing so V8 coverage JIT doesn't skew measurement
    session.execute('load set terminal');
    session.feedMultilineLoadLine('set system domain-name warm.local');
    session.finishMultilineLoad();
    setItem.mockClear();

    const t0 = performance.now();
    const startRes = session.execute('load set terminal');
    expect(startRes.error).toBeUndefined();
    expect(session.isAwaitingMultilineLoad()).toBe(true);
    for (const line of lines) {
      session.feedMultilineLoadLine(line);
    }
    const finishRes = session.finishMultilineLoad();
    const pasteMs = performance.now() - t0;

    expect(finishRes.error).toBeUndefined();
    expect(finishRes.output).toContain('load complete');
    expect(pasteMs).toBeLessThan(30);
    // Debounced candidate persistence performs 0 immediate sync writes; commit writes once
    expect(setItem).toHaveBeenCalledTimes(0);

    const commitRes = session.execute('commit');
    expect(commitRes.didCommit).toBe(true);
    expect(setItem).toHaveBeenCalledTimes(1);
    store.dispose();
  });

  it('keeps production build assets within strict v2 gzip & raw chunk budgets when dist/assets exists', () => {
    const assetsDir = join(process.cwd(), 'dist', 'assets');
    if (!existsSync(assetsDir)) {
      return;
    }

    const files = readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
    expect(files.length).toBeGreaterThan(0);

    const sizeOf = (prefix: string) => {
      const match = files.find((f) => f.startsWith(prefix));
      if (!match) return null;
      const buf = readFileSync(join(assetsDir, match));
      return { file: match, raw: buf.length, gzip: gzipSync(buf).length };
    };

    const indexChunk = sizeOf('index-');
    const cliChunk = sizeOf('chunk-junos-cli-');
    const reactChunk = sizeOf('vendor-react-');
    const runtimeChunk = sizeOf('rolldown-runtime-');

    expect(indexChunk).not.toBeNull();
    expect(cliChunk).not.toBeNull();
    expect(reactChunk).not.toBeNull();

    // SPEC-v2 hard budgets (decimal kB matching Vite output):
    // Entry JS <= 48.00 kB gzip; chunk-junos-cli <= 50.00 kB gzip; total initial JS < 125.00 kB gzip
    expect(indexChunk!.gzip).toBeLessThanOrEqual(48_000);
    expect(cliChunk!.gzip).toBeLessThanOrEqual(50_000);
    const totalInitialGzip =
      indexChunk!.gzip + reactChunk!.gzip + (runtimeChunk ? runtimeChunk.gzip : 0);
    expect(totalInitialGzip).toBeLessThan(125_000);

    // Zero Vite >500 kB raw JS chunks
    for (const f of files) {
      const raw = readFileSync(join(assetsDir, f)).length;
      expect(raw, `chunk ${f} raw size`).toBeLessThan(500 * 1024);
    }
  });
});
