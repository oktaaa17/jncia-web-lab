import { solveBgp } from './bgpSolver.ts';
import { getConfigNode, getOrderedKeys, resolveEffectiveConfig } from './configTree.ts';
import {
  applySwitchMacLimits,
  buildLldpNeighbors,
  collectInterfaceRangeConfigs,
  isPortBlockedByStp,
  resolveLacpBundles,
  resolveTaggedPeerInterfaces,
  solveRstp,
  switchPortAllowsPeerVlan,
  type MutableInterfaceState,
  type ParsedVlanDef,
} from './l2Solver.ts';
import {
  cidrContainsCidr,
  formatIpv4,
  formatIpv6,
  ipInCidr,
  ipv4Mask,
  longestPrefixMatch,
  parseIpv4,
  parseIpv4Cidr,
  parseIpv6,
  parseIpv6Cidr,
  prefixLengthOf,
} from './ipMath.ts';
import { solveOspf } from './ospfSolver.ts';
import type {
  ArpEntry,
  ConfigNode,
  DeviceNode,
  DeviceRole,
  EvaluationResult,
  FirewallCounter,
  InterfaceState,
  LabDocument,
  MacTableEntry,
  NodeEvaluation,
  RouteEntry,
  RoutingInstanceEval,
  RoutingTableName,
  VlanEntry,
} from './types.ts';

export type RouteFilterFn = (node: DeviceNode, route: RouteEntry) => boolean;

export interface EvaluateTopologyOptions {
  readonly now?: number;
  readonly previousCounters?: Readonly<Record<string, readonly FirewallCounter[]>>;
  readonly routePolicyFilter?: RouteFilterFn;
}

const MAC_CACHE = new Map<string, string>();

export function generateDeterministicMac(nodeId: string, ifName: string): string {
  const input = `${nodeId}:${ifName}`;
  const cached = MAC_CACHE.get(input);
  if (cached !== undefined) return cached;
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  const b1 = ((hash >>> 24) & 0xff).toString(16).padStart(2, '0');
  const b2 = ((hash >>> 16) & 0xff).toString(16).padStart(2, '0');
  const b3 = ((hash >>> 8) & 0xff).toString(16).padStart(2, '0');
  const b4 = (hash & 0xff).toString(16).padStart(2, '0');
  const b5 = ((input.length * 37) & 0xff).toString(16).padStart(2, '0');
  const mac = `02:${b1}:${b2}:${b3}:${b4}:${b5}`;
  MAC_CACHE.set(input, mac);
  return mac;
}

function firstChildKey(node: ConfigNode | undefined): string | undefined {
  return node ? getOrderedKeys(node)[0] : undefined;
}

function getHostnameFromNode(node: DeviceNode): string {
  if (node.role === 'host') return node.name;
  const hostNode = node.config.active.children['system']?.children['host-name'];
  const configured = firstChildKey(hostNode);
  return configured ?? node.name;
}

function parseVlanDefinitions(tree: ConfigNode): ParsedVlanDef[] {
  const vlansNode = tree.children['vlans'];
  if (!vlansNode) return [];

  const defs: ParsedVlanDef[] = [];
  for (const vlanName of getOrderedKeys(vlansNode)) {
    const vNode = vlansNode.children[vlanName]!;
    const idStr = firstChildKey(vNode.children['vlan-id']);
    const vlanId = idStr ? Number(idStr) : Number.NaN;
    if (!Number.isInteger(vlanId) || vlanId < 1 || vlanId > 4094) continue;
    const l3 = firstChildKey(vNode.children['l3-interface']);
    defs.push({
      name: vlanName,
      vlanId,
      ...(l3 ? { l3Interface: l3 } : {}),
    });
  }
  return defs;
}

function parseNodeInterfaces(
  node: DeviceNode,
  vlanDefs: readonly ParsedVlanDef[],
): Record<string, MutableInterfaceState> {
  const map: Record<string, MutableInterfaceState> = {};

  if (node.role === 'host') {
    const hs = node.hostState ?? {};
    const adminUp = hs.adminUp !== false;
    map['eth0'] = {
      name: 'eth0',
      adminUp,
      linkUp: false,
      mac: hs.mac ?? generateDeterministicMac(node.id, 'eth0'),
      ipv4Addresses: hs.ipv4 ? [hs.ipv4] : [],
      ipv6Addresses: hs.ipv6 ? [hs.ipv6] : [],
      vlanMembers: [],
      rxPackets: 0,
      txPackets: 0,
    };
    return map;
  }

  const interfacesRoot = node.config.active.children['interfaces'];
  const rangeMap = collectInterfaceRangeConfigs(interfacesRoot, node.interfaces);
  const vlanIdByName =
    vlanDefs.length > 0 ? new Map(vlanDefs.map((v) => [v.name, v.vlanId])) : undefined;
  const allDefinedVlanIds = vlanDefs.length > 0 ? vlanDefs.map((v) => v.vlanId) : [];

  for (const ifName of node.interfaces) {
    if (ifName === 'irb') continue;
    const directIfNode = interfacesRoot?.children[ifName];
    const rangeFallback = rangeMap.get(ifName)?.[0];
    const ifNode = directIfNode ?? rangeFallback;
    const adminUp = !(directIfNode?.children['disable'] ?? rangeFallback?.children['disable']);
    const vlanTagging = Boolean(
      ifNode?.children['vlan-tagging'] || ifNode?.children['flexible-vlan-tagging'],
    );
    const unit0 =
      directIfNode?.children['unit']?.children['0'] ??
      rangeFallback?.children['unit']?.children['0'];
    const desc =
      firstChildKey(directIfNode?.children['description']) ??
      firstChildKey(unit0?.children['description']) ??
      firstChildKey(rangeFallback?.children['description']);
    const physMtuStr = firstChildKey(ifNode?.children['mtu']);
    const physMtu = physMtuStr && /^\d+$/.test(physMtuStr) ? Number(physMtuStr) : undefined;

    const famNode = unit0?.children['family'];
    const inetNode = famNode?.children['inet'];
    const inet6Node = famNode?.children['inet6'];
    const ethNode = famNode?.children['ethernet-switching'];

    const inetAddrs = inetNode?.children['address'];
    const inet6Addrs = inet6Node?.children['address'];

    const ipv4Addresses = inetAddrs ? getOrderedKeys(inetAddrs) : [];
    const ipv6Addresses = inet6Addrs ? getOrderedKeys(inet6Addrs) : [];

    let switchMode: 'access' | 'trunk' | undefined;
    let vlanMembers: number[] = [];
    let nativeVlanId: number | undefined;

    if (node.role === 'switch' && ifName.startsWith('ge-')) {
      const nativeStr = firstChildKey(ifNode?.children['native-vlan-id']);
      if (nativeStr && /^\d+$/.test(nativeStr)) {
        nativeVlanId = Number(nativeStr);
      }

      if (ethNode) {
        const modeStr = firstChildKey(ethNode.children['interface-mode']);
        switchMode = modeStr === 'trunk' ? 'trunk' : 'access';
        const membersNode = ethNode.children['vlan']?.children['members'];
        const rawMembers = membersNode ? getOrderedKeys(membersNode) : [];
        if (rawMembers.length === 0) {
          vlanMembers = [1];
        } else {
          const resolved = new Set<number>();
          for (const m of rawMembers) {
            if (m === 'all') {
              for (const vid of allDefinedVlanIds) resolved.add(vid);
              if (resolved.size === 0) resolved.add(1);
            } else if (/^\d+$/.test(m)) {
              resolved.add(Number(m));
            } else if (vlanIdByName) {
              const id = vlanIdByName.get(m);
              if (id !== undefined) resolved.add(id);
            }
          }
          vlanMembers = [...resolved];
        }
      } else if (ipv4Addresses.length === 0 && ipv6Addresses.length === 0 && !vlanTagging) {
        switchMode = 'access';
        vlanMembers = [1];
      }
    }

    const filterV4 = inetNode?.children['filter'];
    const filterV6 = inet6Node?.children['filter'];
    const filterL2 = ethNode?.children['filter'];
    const inputFilterV4 = firstChildKey(filterV4?.children['input']);
    const outputFilterV4 = firstChildKey(filterV4?.children['output']);
    const inputFilterV6 = firstChildKey(filterV6?.children['input']);
    const outputFilterV6 = firstChildKey(filterV6?.children['output']);
    const l2InputFilter = firstChildKey(filterL2?.children['input']);
    const l2OutputFilter = firstChildKey(filterL2?.children['output']);
    const rpfNode = inetNode?.children['rpf-check'] ?? inet6Node?.children['rpf-check'];
    const rpfCheck: 'strict' | 'loose' | undefined = rpfNode
      ? firstChildKey(rpfNode.children['mode']) === 'loose'
        ? 'loose'
        : 'strict'
      : undefined;

    map[ifName] = {
      name: ifName,
      adminUp,
      linkUp: ifName === 'lo0' ? adminUp : false,
      ...(desc ? { description: desc } : {}),
      mac: generateDeterministicMac(node.id, ifName),
      ...(physMtu !== undefined ? { mtu: physMtu } : {}),
      ipv4Addresses,
      ipv6Addresses,
      ...(switchMode ? { switchMode } : {}),
      vlanMembers,
      ...(nativeVlanId !== undefined ? { nativeVlanId } : {}),
      ...(vlanTagging ? { vlanTagging: true } : {}),
      ...(rpfCheck ? { rpfCheck } : {}),
      ...(inputFilterV4 ? { inputFilterV4 } : {}),
      ...(outputFilterV4 ? { outputFilterV4 } : {}),
      ...(inputFilterV6 ? { inputFilterV6 } : {}),
      ...(outputFilterV6 ? { outputFilterV6 } : {}),
      ...(l2InputFilter ? { l2InputFilter } : {}),
      ...(l2OutputFilter ? { l2OutputFilter } : {}),
      rxPackets: 0,
      txPackets: 0,
    };

    // Router-on-a-Stick (802.1Q vlan-tagging multi-unit sub-interfaces)
    if (vlanTagging && ifNode?.children['unit']) {
      for (const unitKey of getOrderedKeys(ifNode.children['unit']!)) {
        const uNode = ifNode.children['unit']!.children[unitKey]!;
        const vidStr = firstChildKey(uNode.children['vlan-id']);
        const vlanId = vidStr && /^\d+$/.test(vidStr) ? Number(vidStr) : undefined;
        if (vlanId === undefined) continue;
        const subName = `${ifName}.${unitKey}`;
        const uFam = uNode.children['family'];
        const uInet = uFam?.children['inet'];
        const uInet6 = uFam?.children['inet6'];
        const uDesc = firstChildKey(uNode.children['description']);
        const uMtuStr = firstChildKey(uInet?.children['mtu']);
        const uMtu = uMtuStr && /^\d+$/.test(uMtuStr) ? Number(uMtuStr) : physMtu;
        const uInV4 = firstChildKey(uInet?.children['filter']?.children['input']);
        const uOutV4 = firstChildKey(uInet?.children['filter']?.children['output']);
        const uInV6 = firstChildKey(uInet6?.children['filter']?.children['input']);
        const uOutV6 = firstChildKey(uInet6?.children['filter']?.children['output']);
        const uRpfNode = uInet?.children['rpf-check'] ?? uInet6?.children['rpf-check'];
        const uRpf: 'strict' | 'loose' | undefined = uRpfNode
          ? firstChildKey(uRpfNode.children['mode']) === 'loose'
            ? 'loose'
            : 'strict'
          : undefined;

        map[subName] = {
          name: subName,
          adminUp: adminUp && !uNode.children['disable'],
          linkUp: false,
          ...(uDesc ? { description: uDesc } : {}),
          mac: generateDeterministicMac(node.id, subName),
          ...(uMtu !== undefined ? { mtu: uMtu } : {}),
          ipv4Addresses: uInet?.children['address'] ? getOrderedKeys(uInet.children['address']!) : [],
          ipv6Addresses: uInet6?.children['address'] ? getOrderedKeys(uInet6.children['address']!) : [],
          vlanMembers: [],
          vlanTagging: true,
          vlanId,
          parentIf: ifName,
          ...(uRpf ? { rpfCheck: uRpf } : {}),
          ...(uInV4 ? { inputFilterV4: uInV4 } : {}),
          ...(uOutV4 ? { outputFilterV4: uOutV4 } : {}),
          ...(uInV6 ? { inputFilterV6: uInV6 } : {}),
          ...(uOutV6 ? { outputFilterV6: uOutV6 } : {}),
          rxPackets: 0,
          txPackets: 0,
        };
      }
    }
  }

  // Logical IRB units on switches (e.g. irb.10, irb.20)
  if (node.role === 'switch') {
    const irbNode = interfacesRoot?.children['irb'];
    const irbDisabled = Boolean(irbNode?.children['disable']);
    const unitContainer = irbNode?.children['unit'];
    if (unitContainer) {
      for (const unitKey of getOrderedKeys(unitContainer)) {
        const uNode = unitContainer.children[unitKey]!;
        const irbIfName = `irb.${unitKey}`;
        const uFam = uNode.children['family'];
        const uInet = uFam?.children['inet'];
        const uInet6 = uFam?.children['inet6'];
        const inetAddrs = uInet?.children['address'];
        const inet6Addrs = uInet6?.children['address'];
        const desc = firstChildKey(uNode.children['description']);
        const inputFilterV4 = firstChildKey(uInet?.children['filter']?.children['input']);
        const outputFilterV4 = firstChildKey(uInet?.children['filter']?.children['output']);
        const inputFilterV6 = firstChildKey(uInet6?.children['filter']?.children['input']);
        const outputFilterV6 = firstChildKey(uInet6?.children['filter']?.children['output']);

        map[irbIfName] = {
          name: irbIfName,
          adminUp: !irbDisabled,
          linkUp: false,
          ...(desc ? { description: desc } : {}),
          mac: generateDeterministicMac(node.id, irbIfName),
          ipv4Addresses: inetAddrs ? getOrderedKeys(inetAddrs) : [],
          ipv6Addresses: inet6Addrs ? getOrderedKeys(inet6Addrs) : [],
          vlanMembers: [],
          ...(inputFilterV4 ? { inputFilterV4 } : {}),
          ...(outputFilterV4 ? { outputFilterV4 } : {}),
          ...(inputFilterV6 ? { inputFilterV6 } : {}),
          ...(outputFilterV6 ? { outputFilterV6 } : {}),
          rxPackets: 0,
          txPackets: 0,
        };
      }
    }
  }

  return map;
}

function parseNodeRoutingInstances(
  node: DeviceNode,
  interfaces: Record<string, MutableInterfaceState>,
): RoutingInstanceEval[] {
  if (node.role === 'host') return [];
  const riRoot = node.config.active.children['routing-instances'];
  if (!riRoot) return [];

  const instances: RoutingInstanceEval[] = [];
  for (const riName of getOrderedKeys(riRoot)) {
    const riNode = riRoot.children[riName]!;
    const rawType = firstChildKey(riNode.children['instance-type']);
    const instanceType: 'virtual-router' | 'vrf' = rawType === 'vrf' ? 'vrf' : 'virtual-router';
    const rd = firstChildKey(riNode.children['route-distinguisher']);
    const boundIfs: string[] = [];

    const ifNode = riNode.children['interface'];
    if (ifNode) {
      for (const rawIf of getOrderedKeys(ifNode)) {
        const canonical =
          interfaces[rawIf] !== undefined
            ? rawIf
            : rawIf.endsWith('.0') && interfaces[rawIf.slice(0, -2)] !== undefined
              ? rawIf.slice(0, -2)
              : rawIf;
        const targetIf = interfaces[canonical];
        if (targetIf) {
          targetIf.routingInstance = riName;
          boundIfs.push(canonical);
        }
      }
    }

    instances.push({
      name: riName,
      instanceType,
      interfaces: boundIfs,
      tables: [`${riName}.inet.0`, `${riName}.inet6.0`],
      ...(rd ? { routeDistinguisher: rd } : {}),
    });
  }
  return instances;
}

function selectActiveAndSortRoutes(
  candidates: readonly RouteEntry[],
  node: DeviceNode,
  routePolicyFilter?: RouteFilterFn,
): RouteEntry[] {
  const filtered = routePolicyFilter
    ? candidates.filter((route) => routePolicyFilter(node, route))
    : candidates;

  const grouped = new Map<string, RouteEntry[]>();
  for (const r of filtered) {
    const key = `${r.table}|${r.prefix}`;
    const list = grouped.get(key) ?? [];
    list.push(r);
    grouped.set(key, list);
  }

  const finalRoutes: RouteEntry[] = [];
  for (const list of grouped.values()) {
    list.sort((a, b) => {
      if (a.preference !== b.preference) return a.preference - b.preference;
      return (a.metric ?? 0) - (b.metric ?? 0);
    });
    list.forEach((entry, idx) => {
      finalRoutes.push({ ...entry, active: idx === 0 });
    });
  }

  finalRoutes.sort((a, b) => {
    if (a.table !== b.table) return a.table.localeCompare(b.table);
    return a.prefix.localeCompare(b.prefix);
  });

  return finalRoutes;
}

function buildRoutesForNode(
  node: DeviceNode,
  interfaces: Readonly<Record<string, MutableInterfaceState>>,
  routingInstances: readonly RoutingInstanceEval[],
  routePolicyFilter?: RouteFilterFn,
): RouteEntry[] {
  const candidates: RouteEntry[] = [];
  const directV4ByInst = new Map<string, Array<{ network: number; mask: number; ifName: string }>>();
  const directV6ByInst = new Map<string, Array<{ cidr: string; ifName: string }>>();

  const addDirectV4 = (inst: string, item: { network: number; mask: number; ifName: string }) => {
    const list = directV4ByInst.get(inst) ?? [];
    list.push(item);
    directV4ByInst.set(inst, list);
  };
  const addDirectV6 = (inst: string, item: { cidr: string; ifName: string }) => {
    const list = directV6ByInst.get(inst) ?? [];
    list.push(item);
    directV6ByInst.set(inst, list);
  };

  for (const ifKey in interfaces) {
    const iface = interfaces[ifKey]!;
    if (!iface.linkUp) continue;
    const inst = iface.routingInstance ?? 'master';
    const v4Table: RoutingTableName = inst === 'master' ? 'inet.0' : `${inst}.inet.0`;
    const v6Table: RoutingTableName = inst === 'master' ? 'inet6.0' : `${inst}.inet6.0`;

    for (const cidr of iface.ipv4Addresses) {
      const parsed = parseIpv4Cidr(cidr);
      if (!parsed) continue;
      if (parsed.prefixLen < 32) {
        candidates.push({
          table: v4Table,
          ...(inst !== 'master' ? { instance: inst } : {}),
          prefix: parsed.canonicalNetwork,
          protocol: 'Direct',
          preference: 0,
          outInterface: iface.name,
          active: false,
        });
        addDirectV4(inst, {
          network: parsed.network,
          mask: ipv4Mask(parsed.prefixLen),
          ifName: iface.name,
        });
      }
      candidates.push({
        table: v4Table,
        ...(inst !== 'master' ? { instance: inst } : {}),
        prefix: `${parsed.ipStr}/32`,
        protocol: 'Local',
        preference: 0,
        outInterface: iface.name,
        active: false,
      });
    }

    for (const cidr of iface.ipv6Addresses) {
      const parsed = parseIpv6Cidr(cidr);
      if (!parsed) continue;
      if (parsed.prefixLen < 128) {
        candidates.push({
          table: v6Table,
          ...(inst !== 'master' ? { instance: inst } : {}),
          prefix: parsed.canonicalNetwork,
          protocol: 'Direct',
          preference: 0,
          outInterface: iface.name,
          active: false,
        });
        addDirectV6(inst, { cidr: parsed.canonicalNetwork, ifName: iface.name });
      }
      candidates.push({
        table: v6Table,
        ...(inst !== 'master' ? { instance: inst } : {}),
        prefix: `${parsed.ipStr}/128`,
        protocol: 'Local',
        preference: 0,
        outInterface: iface.name,
        active: false,
      });
    }
  }

  const findDirectV4 = (inst: string, ipNum: number): string | undefined => {
    const list = directV4ByInst.get(inst) ?? [];
    for (let i = 0; i < list.length; i += 1) {
      const d = list[i]!;
      if (((ipNum & d.mask) >>> 0) === d.network) return d.ifName;
    }
    return undefined;
  };

  if (node.role === 'host') {
    const hs = node.hostState ?? {};
    const eth0 = interfaces['eth0'];
    const directV6 = directV6ByInst.get('master') ?? [];
    if (eth0?.linkUp) {
      if (hs.gateway) {
        const gwIp = parseIpv4(hs.gateway);
        if (gwIp !== null && findDirectV4('master', gwIp) !== undefined) {
          candidates.push({
            table: 'inet.0',
            prefix: '0.0.0.0/0',
            protocol: 'Static',
            preference: 5,
            nextHop: hs.gateway,
            outInterface: 'eth0',
            active: false,
          });
        }
      }
      if (hs.ipv6Gateway && parseIpv6(hs.ipv6Gateway) !== null) {
        const directMatch = directV6.find((d) => ipInCidr(hs.ipv6Gateway!, d.cidr));
        if (directMatch) {
          candidates.push({
            table: 'inet6.0',
            prefix: '::/0',
            protocol: 'Static',
            preference: 5,
            nextHop: hs.ipv6Gateway,
            outInterface: 'eth0',
            active: false,
          });
        }
      }
      for (const r of hs.routes ?? []) {
        const p4 = parseIpv4Cidr(r.destination);
        const viaIp = p4 ? parseIpv4(r.via) : null;
        if (p4 && viaIp !== null && findDirectV4('master', viaIp) !== undefined) {
          candidates.push({
            table: 'inet.0',
            prefix: p4.canonicalNetwork,
            protocol: 'Static',
            preference: 5,
            nextHop: r.via,
            outInterface: 'eth0',
            active: false,
          });
        }
      }
    }
    return selectActiveAndSortRoutes(candidates, node, routePolicyFilter);
  }

  // Parse static, qualified-next-hop (floating), recursive (resolve), and aggregate/generate routes per scope
  const scopes: Array<{ instance: string; routingOpts: ConfigNode | undefined }> = [
    { instance: 'master', routingOpts: node.config.active.children['routing-options'] },
    ...routingInstances.map((ri) => ({
      instance: ri.name,
      routingOpts: getConfigNode(node.config.active, ['routing-instances', ri.name, 'routing-options']),
    })),
  ];

  const deferredRecursive: Array<{
    inst: string;
    table: RoutingTableName;
    prefix: string;
    preference: number;
    metric?: number;
    nextHop: string;
  }> = [];

  for (const scope of scopes) {
    const inst = scope.instance;
    const v4Table: RoutingTableName = inst === 'master' ? 'inet.0' : `${inst}.inet.0`;
    const v6Table: RoutingTableName = inst === 'master' ? 'inet6.0' : `${inst}.inet6.0`;
    const directV6 = directV6ByInst.get(inst) ?? [];
    const routingOpts = scope.routingOpts;
    if (!routingOpts) continue;

    const staticV4 = routingOpts.children['static']?.children['route'];
    if (staticV4) {
      for (const rawPrefix of getOrderedKeys(staticV4)) {
        const parsed = parseIpv4Cidr(rawPrefix);
        if (!parsed) continue;
        const rNode = staticV4.children[rawPrefix]!;
        const prefStr = firstChildKey(rNode.children['preference']);
        const preference = prefStr && /^\d+$/.test(prefStr) ? Number(prefStr) : 5;
        const metricStr = firstChildKey(rNode.children['metric']);
        const metric = metricStr && /^\d+$/.test(metricStr) ? Number(metricStr) : undefined;
        const isDiscard = Boolean(rNode.children['discard']);
        const isReject = Boolean(rNode.children['reject']);
        const allowResolve = Boolean(rNode.children['resolve']);

        if (isDiscard || isReject) {
          candidates.push({
            table: v4Table,
            ...(inst !== 'master' ? { instance: inst } : {}),
            prefix: parsed.canonicalNetwork,
            protocol: 'Static',
            preference,
            ...(metric !== undefined ? { metric } : {}),
            active: false,
            ...(isDiscard ? { discard: true } : {}),
            ...(isReject ? { reject: true } : {}),
          });
        }

        const nhNode = rNode.children['next-hop'];
        if (nhNode) {
          for (const nextHop of getOrderedKeys(nhNode)) {
            const nhIp = parseIpv4(nextHop);
            if (nhIp === null) continue;
            const outIf = findDirectV4(inst, nhIp);
            if (outIf !== undefined) {
              candidates.push({
                table: v4Table,
                ...(inst !== 'master' ? { instance: inst } : {}),
                prefix: parsed.canonicalNetwork,
                protocol: 'Static',
                preference,
                ...(metric !== undefined ? { metric } : {}),
                nextHop: formatIpv4(nhIp),
                outInterface: outIf,
                active: false,
              });
            } else if (allowResolve) {
              deferredRecursive.push({
                inst,
                table: v4Table,
                prefix: parsed.canonicalNetwork,
                preference,
                ...(metric !== undefined ? { metric } : {}),
                nextHop: formatIpv4(nhIp),
              });
            }
          }
        }

        // Floating static routes via qualified-next-hop
        const qnhNode = rNode.children['qualified-next-hop'];
        if (qnhNode) {
          for (const qNh of getOrderedKeys(qnhNode)) {
            const qIp = parseIpv4(qNh);
            if (qIp === null) continue;
            const qCfg = qnhNode.children[qNh]!;
            const qPrefStr = firstChildKey(qCfg.children['preference']);
            const qPref = qPrefStr && /^\d+$/.test(qPrefStr) ? Number(qPrefStr) : preference;
            const qMetStr = firstChildKey(qCfg.children['metric']);
            const qMet = qMetStr && /^\d+$/.test(qMetStr) ? Number(qMetStr) : metric;
            const outIf = findDirectV4(inst, qIp);
            if (outIf !== undefined) {
              candidates.push({
                table: v4Table,
                ...(inst !== 'master' ? { instance: inst } : {}),
                prefix: parsed.canonicalNetwork,
                protocol: 'Static',
                preference: qPref,
                ...(qMet !== undefined ? { metric: qMet } : {}),
                nextHop: formatIpv4(qIp),
                outInterface: outIf,
                active: false,
              });
            }
          }
        }
      }
    }

    const staticV6 = routingOpts.children['rib']?.children['inet6.0']?.children['static']?.children['route'];
    if (staticV6) {
      for (const rawPrefix of getOrderedKeys(staticV6)) {
        const parsed = parseIpv6Cidr(rawPrefix);
        if (!parsed) continue;
        const rNode = staticV6.children[rawPrefix]!;
        const prefStr = firstChildKey(rNode.children['preference']);
        const preference = prefStr && /^\d+$/.test(prefStr) ? Number(prefStr) : 5;
        const nextHop = firstChildKey(rNode.children['next-hop']);
        const isDiscard = Boolean(rNode.children['discard']);
        const isReject = Boolean(rNode.children['reject']);

        if (isDiscard || isReject) {
          candidates.push({
            table: v6Table,
            ...(inst !== 'master' ? { instance: inst } : {}),
            prefix: parsed.canonicalNetwork,
            protocol: 'Static',
            preference,
            active: false,
            ...(isDiscard ? { discard: true } : {}),
            ...(isReject ? { reject: true } : {}),
          });
        } else if (nextHop && parseIpv6(nextHop) !== null) {
          const directMatch = directV6.find((d) => ipInCidr(nextHop, d.cidr));
          if (directMatch) {
            candidates.push({
              table: v6Table,
              ...(inst !== 'master' ? { instance: inst } : {}),
              prefix: parsed.canonicalNetwork,
              protocol: 'Static',
              preference,
              nextHop: formatIpv6(parseIpv6(nextHop)!),
              outInterface: directMatch.ifName,
              active: false,
            });
          }
        }
      }
    }
  }

  // Iterative resolution pass for `resolve` recursive static routes
  if (deferredRecursive.length > 0) {
    const prelim = selectActiveAndSortRoutes(candidates, node);
    for (const rec of deferredRecursive) {
      const parent = longestPrefixMatch(rec.nextHop, prelim, rec.table);
      if (parent && parent.outInterface && !parent.discard && !parent.reject) {
        candidates.push({
          table: rec.table,
          ...(rec.inst !== 'master' ? { instance: rec.inst } : {}),
          prefix: rec.prefix,
          protocol: 'Static',
          preference: rec.preference,
          ...(rec.metric !== undefined ? { metric: rec.metric } : {}),
          nextHop: parent.nextHop ?? rec.nextHop,
          outInterface: parent.outInterface,
          resolvedVia: rec.nextHop,
          active: false,
        });
      }
    }
  }

  return selectActiveAndSortRoutes(candidates, node, routePolicyFilter);
}

function appendAggregateRoutes(
  node: DeviceNode,
  routingInstances: readonly RoutingInstanceEval[],
  activeRoutes: readonly RouteEntry[],
): RouteEntry[] {
  if (node.role === 'host') return [];
  const added: RouteEntry[] = [];
  const scopes: Array<{ instance: string; routingOpts: ConfigNode | undefined }> = [
    { instance: 'master', routingOpts: node.config.active.children['routing-options'] },
    ...routingInstances.map((ri) => ({
      instance: ri.name,
      routingOpts: getConfigNode(node.config.active, ['routing-instances', ri.name, 'routing-options']),
    })),
  ];

  for (const scope of scopes) {
    const v4Table: RoutingTableName = scope.instance === 'master' ? 'inet.0' : `${scope.instance}.inet.0`;
    for (const kind of ['aggregate', 'generate'] as const) {
      const aggRoot = scope.routingOpts?.children[kind]?.children['route'];
      if (!aggRoot) continue;
      for (const rawPrefix of getOrderedKeys(aggRoot)) {
        const parsed = parseIpv4Cidr(rawPrefix);
        if (!parsed) continue;
        const rNode = aggRoot.children[rawPrefix]!;
        // Contributing route must be strictly more specific and active in same table
        const contributor = activeRoutes.find(
          (r) =>
            r.active &&
            r.table === v4Table &&
            r.protocol !== 'Aggregate' &&
            r.protocol !== 'Generate' &&
            prefixLengthOf(r.prefix) > parsed.prefixLen &&
            cidrContainsCidr(parsed.canonicalNetwork, r.prefix),
        );
        if (!contributor) continue;
        if (kind === 'aggregate') {
          added.push({
            table: v4Table,
            ...(scope.instance !== 'master' ? { instance: scope.instance } : {}),
            prefix: parsed.canonicalNetwork,
            protocol: 'Aggregate',
            preference: 130,
            active: false,
            ...(rNode.children['reject'] ? { reject: true } : { discard: true }),
          });
        } else {
          added.push({
            table: v4Table,
            ...(scope.instance !== 'master' ? { instance: scope.instance } : {}),
            prefix: parsed.canonicalNetwork,
            protocol: 'Generate',
            preference: 130,
            ...(contributor.nextHop ? { nextHop: contributor.nextHop } : {}),
            ...(contributor.outInterface ? { outInterface: contributor.outInterface } : {}),
            active: false,
          });
        }
      }
    }
  }
  return added;
}

function collectFirewallCounters(
  node: DeviceNode,
  previous?: readonly FirewallCounter[],
): FirewallCounter[] {
  if (node.role === 'host') return [];
  const familyRoot = node.config.active.children['firewall']?.children['family'];
  if (!familyRoot) return [];
  const prevByKey = new Map(
    (previous ?? []).map((c) => [`${c.family}|${c.filterName}|${c.counterName}`, c]),
  );
  const counters: FirewallCounter[] = [];
  const seen = new Set<string>();

  for (const family of ['inet', 'inet6'] as const) {
    const filtersNode = familyRoot.children[family]?.children['filter'];
    if (!filtersNode) continue;
    for (const filterName of getOrderedKeys(filtersNode)) {
      const termContainer = filtersNode.children[filterName]?.children['term'];
      if (!termContainer) continue;
      for (const termName of getOrderedKeys(termContainer)) {
        const countNode = termContainer.children[termName]?.children['then']?.children['count'];
        if (!countNode) continue;
        for (const counterName of getOrderedKeys(countNode)) {
          const key = `${family}|${filterName}|${counterName}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const prev = prevByKey.get(key);
          counters.push({
            filterName,
            counterName,
            family,
            packets: prev?.packets ?? 0,
            bytes: prev?.bytes ?? 0,
          });
        }
      }
    }
  }
  return counters;
}

export function switchPortAllowsVlan(
  port: InterfaceState,
  peerRole: DeviceRole,
  vlanId: number,
): boolean {
  return switchPortAllowsPeerVlan(port, peerRole, vlanId);
}

export interface L2ReachablePeer {
  readonly nodeId: string;
  readonly hostname: string;
  readonly interfaceName: string;
  readonly mac: string;
  readonly ipv4Addresses: readonly string[];
  readonly ipv6Addresses: readonly string[];
  readonly firstSwitchIngressIf?: string;
}

/**
 * Walks an L2 broadcast domain starting from an L3 interface (router port, host eth0, or switch irb.X)
 * and discovers all L3 peers reachable in the same L2 VLAN segment.
 */
export function discoverL2DomainPeers(
  nodes: Readonly<Record<string, NodeEvaluation>>,
  startNodeId: string,
  startIfName: string,
): L2ReachablePeer[] {
  const startNode = nodes[startNodeId];
  const startIf = startNode?.interfaces[startIfName];
  if (!startNode || !startIf || !startIf.linkUp) return [];

  interface QueueItem {
    readonly nodeId: string;
    readonly ingressIf: string;
    readonly vlanId?: number;
  }

  const visited = new Set<string>();
  const queue: QueueItem[] = [];
  const results: L2ReachablePeer[] = [];

  if (startNode.role === 'switch' && startIfName.startsWith('irb.')) {
    const vlan = startNode.vlans.find((v) => v.l3Interface === startIfName);
    if (!vlan) return [];
    visited.add(`${startNodeId}:${startIfName}:${vlan.vlanId}`);
    for (const memberIf of vlan.memberInterfaces) {
      const mState = startNode.interfaces[memberIf];
      if (!mState?.linkUp || !mState.peer) continue;
      const peerNode = nodes[mState.peer.nodeId];
      if (!peerNode) continue;
      if (!switchPortAllowsVlan(mState, peerNode.role, vlan.vlanId)) continue;
      queue.push({ nodeId: peerNode.nodeId, ingressIf: mState.peer.ifName, vlanId: vlan.vlanId });
    }
  } else if (startIf.peer) {
    visited.add(`${startNodeId}:${startIfName}`);
    queue.push({
      nodeId: startIf.peer.nodeId,
      ingressIf: startIf.peer.ifName,
      ...(startIf.vlanId !== undefined ? { vlanId: startIf.vlanId } : {}),
    });
  }

  let head = 0;
  while (head < queue.length) {
    const item = queue[head]!;
    head += 1;
    const curNode = nodes[item.nodeId];
    const curIf = curNode?.interfaces[item.ingressIf];
    if (!curNode || !curIf || !curIf.linkUp) continue;

    if (curNode.role === 'switch' && curIf.switchMode) {
      if (isPortBlockedByStp(curIf)) continue;
      // Determine VLAN(s) on entering switch
      let activeVlans: number[];
      if (item.vlanId !== undefined) {
        const peerRole = curIf.peer ? (nodes[curIf.peer.nodeId]?.role ?? 'switch') : 'switch';
        activeVlans = switchPortAllowsVlan(curIf, peerRole, item.vlanId) ? [item.vlanId] : [];
      } else {
        const peerRole = curIf.peer ? (nodes[curIf.peer.nodeId]?.role ?? 'host') : 'host';
        if (curIf.switchMode === 'access') {
          activeVlans = curIf.vlanMembers.slice(0, 1);
        } else if (peerRole === 'host') {
          activeVlans =
            curIf.nativeVlanId !== undefined && curIf.vlanMembers.includes(curIf.nativeVlanId)
              ? [curIf.nativeVlanId]
              : [];
        } else {
          activeVlans = [...curIf.vlanMembers];
        }
      }

      for (const vid of activeVlans) {
        const visitKey = `${curNode.nodeId}:${curIf.name}:${vid}`;
        if (visited.has(visitKey)) continue;
        visited.add(visitKey);

        // Expose switch's own IRB if bound to this VLAN
        const vlanDef = curNode.vlans.find((v) => v.vlanId === vid);
        if (vlanDef?.l3Interface) {
          const irbIf = curNode.interfaces[vlanDef.l3Interface];
          if (irbIf?.linkUp && !(curNode.nodeId === startNodeId && irbIf.name === startIfName)) {
            results.push({
              nodeId: curNode.nodeId,
              hostname: curNode.hostname,
              interfaceName: irbIf.name,
              mac: irbIf.mac,
              ipv4Addresses: irbIf.ipv4Addresses,
              ipv6Addresses: irbIf.ipv6Addresses,
            });
          }
        }

        // Flood to all other link-up, non-STP-blocked ports in same VLAN
        for (const outKey in curNode.interfaces) {
          const outIf = curNode.interfaces[outKey]!;
          if (outIf.name === curIf.name || !outIf.linkUp || !outIf.peer) continue;
          const nextPeer = nodes[outIf.peer.nodeId];
          if (!nextPeer) continue;
          if (!switchPortAllowsVlan(outIf, nextPeer.role, vid)) continue;
          queue.push({
            nodeId: nextPeer.nodeId,
            ingressIf: outIf.peer.ifName,
            vlanId: vid,
          });
        }
      }
      continue;
    }

    // Reached an L3 interface on router or host (supporting 802.1Q ROAS tagged sub-interfaces)
    const matchedL3 = resolveTaggedPeerInterfaces(curNode, curIf.name, item.vlanId);
    for (const l3If of matchedL3) {
      const visitKey = `${curNode.nodeId}:${l3If.name}`;
      if (visited.has(visitKey)) continue;
      visited.add(visitKey);

      if (!(curNode.nodeId === startNodeId && l3If.name === startIfName)) {
        results.push({
          nodeId: curNode.nodeId,
          hostname: curNode.hostname,
          interfaceName: l3If.name,
          mac: l3If.mac,
          ipv4Addresses: l3If.ipv4Addresses,
          ipv6Addresses: l3If.ipv6Addresses,
        });
      }
    }
  }

  return results;
}

function buildSwitchMacTable(
  swNode: NodeEvaluation,
  allNodes: Readonly<Record<string, NodeEvaluation>>,
): MacTableEntry[] {
  const entries: MacTableEntry[] = [];
  const seen = new Set<string>();

  for (const vlan of swNode.vlans) {
    for (const memberIfName of vlan.memberInterfaces) {
      const port = swNode.interfaces[memberIfName];
      if (!port?.linkUp || !port.peer) continue;
      const peerNode = allNodes[port.peer.nodeId];
      if (!peerNode || !switchPortAllowsVlan(port, peerNode.role, vlan.vlanId)) continue;

      // BFS outward from this switch port to learn downstream L3 MACs
      const visited = new Set<string>([`${swNode.nodeId}:${memberIfName}`]);
      const queue: Array<{ nodeId: string; ifName: string }> = [
        { nodeId: peerNode.nodeId, ifName: port.peer.ifName },
      ];

      let qHead = 0;
      while (qHead < queue.length) {
        const cur = queue[qHead]!;
        qHead += 1;
        const key = `${cur.nodeId}:${cur.ifName}`;
        if (visited.has(key)) continue;
        visited.add(key);

        const cNode = allNodes[cur.nodeId];
        const cIf = cNode?.interfaces[cur.ifName];
        if (!cNode || !cIf || !cIf.linkUp) continue;

        if (cNode.role === 'switch' && cIf.switchMode) {
          const fromRole = cIf.peer ? (allNodes[cIf.peer.nodeId]?.role ?? 'switch') : 'switch';
          if (!switchPortAllowsVlan(cIf, fromRole, vlan.vlanId)) continue;
          const vDef = cNode.vlans.find((v) => v.vlanId === vlan.vlanId);
          if (vDef?.l3Interface) {
            const irbIf = cNode.interfaces[vDef.l3Interface];
            if (irbIf?.linkUp) {
              const macKey = `${vlan.vlanId}|${irbIf.mac}`;
              if (!seen.has(macKey)) {
                seen.add(macKey);
                entries.push({
                  vlanName: vlan.name,
                  vlanId: vlan.vlanId,
                  mac: irbIf.mac,
                  interfaceName: memberIfName,
                  age: 12,
                });
              }
            }
          }
          for (const outKey in cNode.interfaces) {
            const outIf = cNode.interfaces[outKey]!;
            if (outIf.name === cIf.name || !outIf.linkUp || !outIf.peer) continue;
            const nxt = allNodes[outIf.peer.nodeId];
            if (!nxt || !switchPortAllowsVlan(outIf, nxt.role, vlan.vlanId)) continue;
            queue.push({ nodeId: nxt.nodeId, ifName: outIf.peer.ifName });
          }
        } else {
          const matched = resolveTaggedPeerInterfaces(cNode, cIf.name, vlan.vlanId);
          for (const l3If of matched) {
            const macKey = `${vlan.vlanId}|${l3If.mac}`;
            if (!seen.has(macKey)) {
              seen.add(macKey);
              entries.push({
                vlanName: vlan.name,
                vlanId: vlan.vlanId,
                mac: l3If.mac,
                interfaceName: memberIfName,
                age: 8,
              });
            }
          }
        }
      }
    }
  }

  return entries;
}

function buildArpTable(
  nodeEval: NodeEvaluation,
  allNodes: Readonly<Record<string, NodeEvaluation>>,
  l2Cache: Map<string, L2ReachablePeer[]>,
): ArpEntry[] {
  const entries: ArpEntry[] = [];
  const seen = new Set<string>();

  for (const ifKey in nodeEval.interfaces) {
    const iface = nodeEval.interfaces[ifKey]!;
    if (!iface.linkUp || iface.ipv4Addresses.length === 0 || iface.name === 'lo0') continue;
    const cacheKey = `${nodeEval.nodeId}:${iface.name}`;
    let peers = l2Cache.get(cacheKey);
    if (!peers) {
      peers = discoverL2DomainPeers(allNodes, nodeEval.nodeId, iface.name);
      l2Cache.set(cacheKey, peers);
    }

    for (const myCidr of iface.ipv4Addresses) {
      const myNet = parseIpv4Cidr(myCidr);
      if (!myNet) continue;
      const myMask = ipv4Mask(myNet.prefixLen);

      for (const peer of peers) {
        for (const peerCidr of peer.ipv4Addresses) {
          const peerParsed = parseIpv4Cidr(peerCidr);
          if (!peerParsed) continue;
          if (((peerParsed.ip & myMask) >>> 0) !== myNet.network) continue;
          const key = `${peerParsed.ipStr}|${iface.name}`;
          if (seen.has(key)) continue;
          seen.add(key);
          entries.push({
            ip: peerParsed.ipStr,
            mac: peer.mac,
            interfaceName: iface.name,
            hostname: peer.hostname,
          });
        }
      }
    }
  }

  return entries;
}

export function evaluateTopology(
  doc: LabDocument,
  options: EvaluateTopologyOptions = {},
): EvaluationResult {
  const timestamp = options.now ?? Date.now();
  const nodeIfsById = new Map<string, Record<string, MutableInterfaceState>>();
  const vlanDefsById = new Map<string, ParsedVlanDef[]>();

  // Step 1: Resolve effective active configs (strips inactive:, expands apply-groups via WeakMap cache)
  const effectiveNodes: DeviceNode[] = doc.nodes.map((node) =>
    node.role === 'host'
      ? node
      : { ...node, config: { ...node.config, active: resolveEffectiveConfig(node.config.active) } },
  );

  for (const node of effectiveNodes) {
    const vlanDefs = node.role === 'switch' ? parseVlanDefinitions(node.config.active) : [];
    vlanDefsById.set(node.id, vlanDefs);
    nodeIfsById.set(node.id, parseNodeInterfaces(node, vlanDefs));
  }

  // Step 2: Evaluate physical links
  const linkUpById: Record<string, boolean> = {};
  for (const link of doc.links) {
    const ifA = nodeIfsById.get(link.a.nodeId)?.[link.a.ifName];
    const ifB = nodeIfsById.get(link.b.nodeId)?.[link.b.ifName];
    if (!ifA || !ifB) {
      linkUpById[link.id] = false;
      continue;
    }
    ifA.peer = link.b;
    ifB.peer = link.a;
    const isUp = ifA.adminUp && ifB.adminUp;
    linkUpById[link.id] = isUp;
    if (isUp) {
      ifA.linkUp = true;
      ifB.linkUp = true;
    }
  }

  // Step 2b: Resolve LACP aggregated-ethernet bundles (ae0..aeN) & propagate parent link/peer to tagged sub-interfaces
  const lacpBundlesByNode = resolveLacpBundles(
    effectiveNodes,
    nodeIfsById,
    generateDeterministicMac,
    vlanDefsById,
  );

  for (const node of effectiveNodes) {
    const ifMap = nodeIfsById.get(node.id)!;
    for (const iface of Object.values(ifMap)) {
      if (!iface.parentIf) continue;
      const parent = ifMap[iface.parentIf];
      if (!parent) continue;
      iface.linkUp = parent.linkUp && iface.adminUp;
      if (parent.peer) iface.peer = parent.peer;
    }
  }

  // Step 2c: Deterministic RSTP Root Bridge & port-role election (prevents L2 loops)
  const { bridgeByNode, portsByNode } = solveRstp(
    effectiveNodes,
    nodeIfsById,
    generateDeterministicMac,
  );

  // Step 3: Build switch VLAN tables and activate IRB interfaces
  const vlansByNodeId = new Map<string, VlanEntry[]>();
  for (const node of effectiveNodes) {
    if (node.role !== 'switch') {
      vlansByNodeId.set(node.id, []);
      continue;
    }
    const ifMap = nodeIfsById.get(node.id)!;
    const defs = [...(vlanDefsById.get(node.id) ?? [])];
    const usesVlan1 = Object.values(ifMap).some((i) => i.vlanMembers.includes(1));
    if (usesVlan1 && !defs.some((d) => d.vlanId === 1)) {
      defs.unshift({ name: 'default', vlanId: 1 });
    }

    const entries: VlanEntry[] = defs.map((def) => {
      const members = Object.values(ifMap)
        .filter((i) => i.switchMode && i.vlanMembers.includes(def.vlanId))
        .map((i) => i.name);

      if (def.l3Interface) {
        const irbIf = ifMap[def.l3Interface];
        if (irbIf && irbIf.adminUp) {
          const anyMemberUp = members.some((m) => ifMap[m]?.linkUp);
          irbIf.linkUp = anyMemberUp;
        }
      }

      return {
        name: def.name,
        vlanId: def.vlanId,
        ...(def.l3Interface ? { l3Interface: def.l3Interface } : {}),
        memberInterfaces: members,
      };
    });

    vlansByNodeId.set(node.id, entries);
  }

  // Step 4: Parse routing-instances (VRF / virtual-router) and build base Direct/Local/Static RIBs
  const routingInstancesByNode = new Map<string, RoutingInstanceEval[]>();
  const preliminaryNodes: Record<string, NodeEvaluation> = {};
  for (const node of effectiveNodes) {
    const ifMap = nodeIfsById.get(node.id)!;
    const routingInstances = parseNodeRoutingInstances(node, ifMap);
    routingInstancesByNode.set(node.id, routingInstances);
    const routes = buildRoutesForNode(node, ifMap, routingInstances, options.routePolicyFilter);
    const counters = collectFirewallCounters(node, options.previousCounters?.[node.id]);
    const lacpBundles = lacpBundlesByNode.get(node.id);
    const stpBridge = bridgeByNode.get(node.id);
    const stpPorts = portsByNode.get(node.id);

    preliminaryNodes[node.id] = {
      nodeId: node.id,
      hostname: getHostnameFromNode(node),
      role: node.role,
      interfaces: ifMap,
      routes,
      vlans: vlansByNodeId.get(node.id) ?? [],
      macTable: [],
      arpTable: [],
      firewallCounters: counters,
      ...(lacpBundles && lacpBundles.length > 0 ? { lacpBundles } : {}),
      ...(stpBridge ? { stpBridge } : {}),
      ...(stpPorts ? { stpPorts } : {}),
      ...(routingInstances.length > 0 ? { routingInstances } : {}),
    };
  }

  // Step 5: Compute shared L2 broadcast domain cache, LLDP, MAC tables, ARP tables
  const lldpByNode = buildLldpNeighbors(effectiveNodes, preliminaryNodes);
  const l2DomainCache = new Map<string, L2ReachablePeer[]>();
  const getCachedL2Peers = (nodeId: string, ifName: string): L2ReachablePeer[] => {
    const key = `${nodeId}:${ifName}`;
    let peers = l2DomainCache.get(key);
    if (!peers) {
      peers = discoverL2DomainPeers(preliminaryNodes, nodeId, ifName);
      l2DomainCache.set(key, peers);
    }
    return peers;
  };

  // Step 6: Deterministic OSPFv2 control plane & Dijkstra SPF (per instance)
  const ospfResult = solveOspf(effectiveNodes, preliminaryNodes, getCachedL2Peers);

  // Merge base + OSPF routes before BGP convergence so iBGP/multihop/next-hop resolution uses IGP
  const postOspfRoutesByNode = new Map<string, RouteEntry[]>();
  for (const node of effectiveNodes) {
    const base = preliminaryNodes[node.id]!;
    const ospfRoutes = ospfResult.routesByNode.get(node.id) ?? [];
    const merged = selectActiveAndSortRoutes(
      [...base.routes, ...ospfRoutes],
      node,
      options.routePolicyFilter,
    );
    postOspfRoutesByNode.set(node.id, merged);
  }

  // Step 7: Deterministic eBGP / iBGP control plane & Juniper best-path solver
  const bgpResult = solveBgp(effectiveNodes, preliminaryNodes, postOspfRoutesByNode);

  // Step 8: Final RIB merge (Direct + Local + Static + OSPF + BGP + Aggregate/Generate)
  const finalNodes: Record<string, NodeEvaluation> = {};
  for (const node of effectiveNodes) {
    const base = preliminaryNodes[node.id]!;
    const riList = routingInstancesByNode.get(node.id) ?? [];
    const postOspf = postOspfRoutesByNode.get(node.id) ?? base.routes;
    const bgpRoutes = bgpResult.routesByNode.get(node.id) ?? [];
    const mergedPreAgg = selectActiveAndSortRoutes(
      [...postOspf, ...bgpRoutes],
      node,
      options.routePolicyFilter,
    );
    const aggRoutes = appendAggregateRoutes(node, riList, mergedPreAgg);
    const finalRoutes =
      aggRoutes.length > 0
        ? selectActiveAndSortRoutes([...mergedPreAgg, ...aggRoutes], node, options.routePolicyFilter)
        : mergedPreAgg;

    const rawMacs = node.role === 'switch' ? buildSwitchMacTable(base, preliminaryNodes) : [];
    const macTable = node.role === 'switch' ? applySwitchMacLimits(node, rawMacs) : [];
    const arpTable = buildArpTable(base, preliminaryNodes, l2DomainCache);
    const lldpNeighbors = lldpByNode.get(node.id);
    const ospfNeighbors = ospfResult.neighborsByNode.get(node.id);
    const ospfInterfaces = ospfResult.interfacesByNode.get(node.id);
    const ospfLsdb = ospfResult.lsdbByNode.get(node.id);
    const bgpPeers = bgpResult.peersByNode.get(node.id);
    const bgpAdjRibIn = bgpResult.adjRibInByNode.get(node.id);
    const bgpAdjRibOut = bgpResult.adjRibOutByNode.get(node.id);

    finalNodes[node.id] = {
      ...base,
      routes: finalRoutes,
      macTable,
      arpTable,
      ...(lldpNeighbors && lldpNeighbors.length > 0 ? { lldpNeighbors } : {}),
      ...(ospfNeighbors && ospfNeighbors.length > 0 ? { ospfNeighbors } : {}),
      ...(ospfInterfaces && ospfInterfaces.length > 0 ? { ospfInterfaces } : {}),
      ...(ospfLsdb && ospfLsdb.length > 0 ? { ospfLsdb } : {}),
      ...(bgpPeers && bgpPeers.length > 0 ? { bgpPeers } : {}),
      ...(bgpAdjRibIn && bgpAdjRibIn.length > 0 ? { bgpAdjRibIn } : {}),
      ...(bgpAdjRibOut && bgpAdjRibOut.length > 0 ? { bgpAdjRibOut } : {}),
    };
  }

  return {
    timestamp,
    nodes: finalNodes,
    linkUpById,
  };
}
