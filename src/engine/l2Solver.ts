import { getConfigNode, getOrderedKeys } from './configTree.ts';
import type {
  ConfigNode,
  DeviceNode,
  DeviceRole,
  InterfaceState,
  LacpBundleState,
  LacpMemberStatus,
  LinkEndpoint,
  LldpNeighborEntry,
  MacTableEntry,
  NodeEvaluation,
  StpBridgeState,
  StpPortState,
} from './types.ts';

export interface MutableInterfaceState {
  name: string;
  adminUp: boolean;
  linkUp: boolean;
  description?: string;
  mac: string;
  mtu?: number;
  ipv4Addresses: string[];
  ipv6Addresses: string[];
  switchMode?: 'access' | 'trunk';
  vlanMembers: number[];
  nativeVlanId?: number;
  vlanTagging?: boolean;
  vlanId?: number;
  parentIf?: string;
  bundleName?: string;
  memberInterfaces?: string[];
  lacpMode?: 'active' | 'passive';
  lacpState?: 'Collecting/Distributing' | 'Detached' | 'Down';
  rpfCheck?: 'strict' | 'loose';
  routingInstance?: string;
  stpRole?: 'ROOT' | 'DESG' | 'ALT' | 'DIS';
  stpState?: 'FWD' | 'BLK' | 'DIS';
  inputFilterV4?: string;
  outputFilterV4?: string;
  inputFilterV6?: string;
  outputFilterV6?: string;
  l2InputFilter?: string;
  l2OutputFilter?: string;
  peer?: LinkEndpoint;
  rxPackets: number;
  txPackets: number;
}

export interface ParsedVlanDef {
  readonly name: string;
  readonly vlanId: number;
  readonly l3Interface?: string;
}

function firstChildKey(node: ConfigNode | undefined): string | undefined {
  return node ? getOrderedKeys(node)[0] : undefined;
}

/**
 * Expands [edit interfaces interface-range <name>] members into per-interface fallback config nodes.
 */
export function collectInterfaceRangeConfigs(
  interfacesRoot: ConfigNode | undefined,
  allIfNames: readonly string[],
): Map<string, ConfigNode[]> {
  const result = new Map<string, ConfigNode[]>();
  const rangeRoot = interfacesRoot?.children['interface-range'];
  if (!rangeRoot) return result;

  for (const rangeName of getOrderedKeys(rangeRoot)) {
    const rNode = rangeRoot.children[rangeName]!;
    const matched = new Set<string>();

    const membersNode = rNode.children['member'];
    if (membersNode) {
      for (const pat of getOrderedKeys(membersNode)) {
        const re = new RegExp(
          `^${pat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`,
        );
        for (const ifName of allIfNames) {
          if (re.test(ifName)) matched.add(ifName);
        }
      }
    }

    const memberRange = rNode.children['member-range'];
    if (memberRange) {
      for (const startIf of getOrderedKeys(memberRange)) {
        const toNode = memberRange.children[startIf]?.children['to'];
        const endIf = firstChildKey(toNode);
        const startM = /^([a-z]+-\d+\/\d+\/)(\d+)$/.exec(startIf);
        const endM = endIf ? /^([a-z]+-\d+\/\d+\/)(\d+)$/.exec(endIf) : null;
        if (startM && endM && startM[1] === endM[1]) {
          const lo = Number(startM[2]);
          const hi = Number(endM[2]);
          for (let i = lo; i <= hi; i += 1) {
            const candidate = `${startM[1]}${i}`;
            if (allIfNames.includes(candidate)) matched.add(candidate);
          }
        }
      }
    }

    for (const ifName of matched) {
      const list = result.get(ifName) ?? [];
      list.push(rNode);
      result.set(ifName, list);
    }
  }
  return result;
}

/**
 * Resolves 802.3ad / LACP Aggregated Ethernet bundles (ae0..aeN) across all nodes.
 */
export function resolveLacpBundles(
  nodes: readonly DeviceNode[],
  nodeIfsById: Map<string, Record<string, MutableInterfaceState>>,
  macGen: (nodeId: string, ifName: string) => string,
  vlanDefsById: Map<string, ParsedVlanDef[]>,
): Map<string, LacpBundleState[]> {
  const bundlesByNode = new Map<string, LacpBundleState[]>();

  // Step 1: Discover member -> aeX bindings & aeX config options per node
  interface PendingBundle {
    readonly nodeId: string;
    readonly bundleName: string;
    readonly mode: 'active' | 'passive';
    readonly hasExplicitLacp: boolean;
    readonly minimumLinks: number;
    readonly adminUp: boolean;
    readonly memberIfs: string[];
  }

  const pendingByNode = new Map<string, Map<string, PendingBundle>>();

  for (const node of nodes) {
    if (node.role === 'host') continue;
    const ifMap = nodeIfsById.get(node.id);
    if (!ifMap) continue;
    const interfacesRoot = node.config.active.children['interfaces'];
    if (!interfacesRoot) continue;

    const devCountStr = firstChildKey(
      getConfigNode(node.config.active, ['chassis', 'aggregated-devices', 'ethernet', 'device-count']),
    );
    const maxAe = devCountStr && /^\d+$/.test(devCountStr) ? Number(devCountStr) : 0;

    const membersByAe = new Map<string, string[]>();
    for (const ifName of Object.keys(ifMap)) {
      const ifCfg = interfacesRoot.children[ifName];
      if (!ifCfg) continue;
      const aeName =
        firstChildKey(ifCfg.children['ether-options']?.children['802.3ad']) ??
        firstChildKey(ifCfg.children['gigether-options']?.children['802.3ad']);
      if (!aeName || !/^ae(\d+)$/.test(aeName)) continue;
      const aeIdx = Number(/^ae(\d+)$/.exec(aeName)![1]);
      if (maxAe > 0 && aeIdx >= maxAe) continue;

      const list = membersByAe.get(aeName) ?? [];
      list.push(ifName);
      membersByAe.set(aeName, list);
      const memberState = ifMap[ifName]!;
      memberState.bundleName = aeName;
      // Physical member ports yield L2/L3 forwarding to the logical aeX bundle
      delete memberState.switchMode;
      memberState.vlanMembers = [];
    }

    if (membersByAe.size === 0) continue;

    const nodeBundles = new Map<string, PendingBundle>();
    const vlanDefs = vlanDefsById.get(node.id) ?? [];
    const vlanIdByName = new Map(vlanDefs.map((v) => [v.name, v.vlanId]));
    const allDefinedVlanIds = vlanDefs.map((v) => v.vlanId);

    for (const [aeName, members] of membersByAe.entries()) {
      const aeCfg = interfacesRoot.children[aeName];
      const aeAdminUp = !aeCfg?.children['disable'];
      const aggOpts = aeCfg?.children['aggregated-ether-options'];
      const lacpNode = aggOpts?.children['lacp'];
      const hasExplicitLacp = Boolean(lacpNode);
      const mode: 'active' | 'passive' = lacpNode?.children['active'] ? 'active' : 'passive';
      const minStr = firstChildKey(aggOpts?.children['minimum-links']);
      const minimumLinks = minStr && /^\d+$/.test(minStr) ? Math.max(1, Number(minStr)) : 1;

      nodeBundles.set(aeName, {
        nodeId: node.id,
        bundleName: aeName,
        mode,
        hasExplicitLacp,
        minimumLinks,
        adminUp: aeAdminUp,
        memberIfs: members,
      });

      // Parse aeX unit 0 (or tagged units) into ifMap[aeName]
      const unit0 = aeCfg?.children['unit']?.children['0'];
      const fam = unit0?.children['family'];
      const inetNode = fam?.children['inet'];
      const inet6Node = fam?.children['inet6'];
      const ethNode = fam?.children['ethernet-switching'];
      const ipv4Addresses = inetNode?.children['address'] ? getOrderedKeys(inetNode.children['address']) : [];
      const ipv6Addresses = inet6Node?.children['address'] ? getOrderedKeys(inet6Node.children['address']) : [];
      const desc = firstChildKey(aeCfg?.children['description']) ?? firstChildKey(unit0?.children['description']);
      const mtuStr = firstChildKey(aeCfg?.children['mtu']) ?? firstChildKey(inetNode?.children['mtu']);
      const mtu = mtuStr && /^\d+$/.test(mtuStr) ? Number(mtuStr) : undefined;
      const vlanTagging = Boolean(aeCfg?.children['vlan-tagging'] || aeCfg?.children['flexible-vlan-tagging']);

      let switchMode: 'access' | 'trunk' | undefined;
      let vlanMembers: number[] = [];
      let nativeVlanId: number | undefined;
      const nativeStr = firstChildKey(aeCfg?.children['native-vlan-id']);
      if (nativeStr && /^\d+$/.test(nativeStr)) nativeVlanId = Number(nativeStr);

      if (node.role === 'switch') {
        if (ethNode) {
          const modeStr = firstChildKey(ethNode.children['interface-mode']);
          switchMode = modeStr === 'trunk' ? 'trunk' : 'access';
          const rawMembers = ethNode.children['vlan']?.children['members']
            ? getOrderedKeys(ethNode.children['vlan']!.children['members']!)
            : [];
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
              } else {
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

      ifMap[aeName] = {
        name: aeName,
        adminUp: aeAdminUp,
        linkUp: false,
        ...(desc ? { description: desc } : {}),
        mac: macGen(node.id, aeName),
        ...(mtu !== undefined ? { mtu } : {}),
        ipv4Addresses,
        ipv6Addresses,
        ...(switchMode ? { switchMode } : {}),
        vlanMembers,
        ...(nativeVlanId !== undefined ? { nativeVlanId } : {}),
        ...(vlanTagging ? { vlanTagging: true } : {}),
        memberInterfaces: members,
        lacpMode: mode,
        lacpState: 'Down',
        rxPackets: 0,
        txPackets: 0,
      };

      // Sub-interfaces on aeX when vlan-tagging is enabled
      if (vlanTagging && aeCfg?.children['unit']) {
        for (const unitKey of getOrderedKeys(aeCfg.children['unit']!)) {
          const uNode = aeCfg.children['unit']!.children[unitKey]!;
          const vidStr = firstChildKey(uNode.children['vlan-id']);
          const vlanId = vidStr && /^\d+$/.test(vidStr) ? Number(vidStr) : undefined;
          if (vlanId === undefined) continue;
          const uFam = uNode.children['family'];
          const uInet = uFam?.children['inet'];
          const uInet6 = uFam?.children['inet6'];
          const subName = `${aeName}.${unitKey}`;
          ifMap[subName] = {
            name: subName,
            adminUp: aeAdminUp && !uNode.children['disable'],
            linkUp: false,
            mac: macGen(node.id, subName),
            ...(mtu !== undefined ? { mtu } : {}),
            ipv4Addresses: uInet?.children['address'] ? getOrderedKeys(uInet.children['address']!) : [],
            ipv6Addresses: uInet6?.children['address'] ? getOrderedKeys(uInet6.children['address']!) : [],
            vlanMembers: [],
            vlanTagging: true,
            vlanId,
            parentIf: aeName,
            rxPackets: 0,
            txPackets: 0,
          };
        }
      }
    }

    pendingByNode.set(node.id, nodeBundles);
  }

  // Step 2: Negotiate LACP state pairwise between matching aeX bundles
  for (const [nodeId, nodeBundles] of pendingByNode.entries()) {
    const ifMap = nodeIfsById.get(nodeId)!;
    const states: LacpBundleState[] = [];

    for (const bundle of nodeBundles.values()) {
      const memberStatuses: LacpMemberStatus[] = [];
      let activeLinks = 0;
      let peerEndpoint: LinkEndpoint | undefined;

      for (const mName of bundle.memberIfs) {
        const mIf = ifMap[mName];
        if (!mIf || !mIf.linkUp || !mIf.peer || !bundle.adminUp) {
          if (mIf) mIf.lacpState = 'Down';
          memberStatuses.push({
            interfaceName: mName,
            state: 'Down',
            role: 'Actor',
            mode: bundle.mode,
          });
          continue;
        }

        const peerIf = nodeIfsById.get(mIf.peer.nodeId)?.[mIf.peer.ifName];
        const peerBundleName = peerIf?.bundleName;
        const peerBundle = peerBundleName
          ? pendingByNode.get(mIf.peer.nodeId)?.get(peerBundleName)
          : undefined;

        if (!peerBundle || !peerBundle.adminUp) {
          mIf.lacpState = 'Detached';
          memberStatuses.push({
            interfaceName: mName,
            state: 'Detached',
            role: 'Actor',
            mode: bundle.mode,
          });
          continue;
        }

        // LACP negotiation rule: if either side enabled LACP, at least one side must be 'active'
        const lacpUsed = bundle.hasExplicitLacp || peerBundle.hasExplicitLacp;
        const lacpNegotiated = !lacpUsed || bundle.mode === 'active' || peerBundle.mode === 'active';

        if (!lacpNegotiated) {
          mIf.lacpState = 'Detached';
          memberStatuses.push({
            interfaceName: mName,
            state: 'Detached',
            role: 'Actor',
            mode: bundle.mode,
          });
          continue;
        }

        mIf.lacpState = 'Collecting/Distributing';
        activeLinks += 1;
        peerEndpoint = { nodeId: peerBundle.nodeId, ifName: peerBundle.bundleName };
        memberStatuses.push({
          interfaceName: mName,
          state: 'Collecting/Distributing',
          role: 'Actor',
          mode: bundle.mode,
        });
      }

      const up = bundle.adminUp && activeLinks >= bundle.minimumLinks && peerEndpoint !== undefined;
      const aeState = ifMap[bundle.bundleName]!;
      aeState.linkUp = up;
      aeState.lacpState = up ? 'Collecting/Distributing' : activeLinks > 0 ? 'Detached' : 'Down';
      if (up && peerEndpoint) {
        aeState.peer = peerEndpoint;
      }

      states.push({
        bundleName: bundle.bundleName,
        mode: bundle.mode,
        minimumLinks: bundle.minimumLinks,
        activeLinks,
        up,
        members: memberStatuses,
      });
    }

    bundlesByNode.set(nodeId, states);
  }

  return bundlesByNode;
}

function parseBridgePriority(raw: string | undefined): number {
  if (!raw) return 32768;
  const kMatch = /^(\d+)[kK]$/.exec(raw.trim());
  if (kMatch) {
    return Math.min(61440, Math.max(0, Number(kMatch[1]) * 1024));
  }
  const num = Number(raw);
  if (Number.isInteger(num) && num >= 0 && num <= 61440) {
    return num;
  }
  return 32768;
}

function compareBridgeId(
  a: { priority: number; mac: string },
  b: { priority: number; mac: string },
): number {
  if (a.priority !== b.priority) return a.priority - b.priority;
  return a.mac.localeCompare(b.mac);
}

/**
 * Deterministic IEEE 802.1w RSTP engine across all switch nodes.
 * Elects Root Bridge, computes Root/Designated/Alternate(BLK) port roles, and prevents L2 loops.
 */
export function solveRstp(
  nodes: readonly DeviceNode[],
  nodeIfsById: Map<string, Record<string, MutableInterfaceState>>,
  macGen: (nodeId: string, ifName: string) => string,
): {
  readonly bridgeByNode: Map<string, StpBridgeState>;
  readonly portsByNode: Map<string, StpPortState[]>;
} {
  const bridgeByNode = new Map<string, StpBridgeState>();
  const portsByNode = new Map<string, StpPortState[]>();

  const switches = nodes.filter((n) => n.role === 'switch');
  if (switches.length === 0) return { bridgeByNode, portsByNode };

  interface SwitchRstpMeta {
    readonly nodeId: string;
    readonly enabled: boolean;
    readonly priority: number;
    readonly mac: string;
    readonly portConfig: Map<
      string,
      { cost: number; priority: number; edge: boolean; disabled: boolean }
    >;
  }

  const metaById = new Map<string, SwitchRstpMeta>();
  for (const sw of switches) {
    const rstpNode = getConfigNode(sw.config.active, ['protocols', 'rstp']);
    const allDisabled = Boolean(rstpNode?.children['interface']?.children['all']?.children['disable']);
    const enabled = !allDisabled;
    const priority = parseBridgePriority(firstChildKey(rstpNode?.children['bridge-priority']));
    const mac = macGen(sw.id, 'bridge');
    const portConfig = new Map<string, { cost: number; priority: number; edge: boolean; disabled: boolean }>();

    const ifContainer = rstpNode?.children['interface'];
    if (ifContainer) {
      for (const ifKey of getOrderedKeys(ifContainer)) {
        if (ifKey === 'all') continue;
        const cleanIf = ifKey.endsWith('.0') ? ifKey.slice(0, -2) : ifKey;
        const cfg = ifContainer.children[ifKey]!;
        const costStr = firstChildKey(cfg.children['cost']);
        const prioStr = firstChildKey(cfg.children['priority']);
        portConfig.set(cleanIf, {
          cost: costStr && /^\d+$/.test(costStr) ? Number(costStr) : 20000,
          priority: prioStr && /^\d+$/.test(prioStr) ? Number(prioStr) : 128,
          edge: Boolean(cfg.children['edge']),
          disabled: Boolean(cfg.children['disable']),
        });
      }
    }

    metaById.set(sw.id, { nodeId: sw.id, enabled, priority, mac, portConfig });
  }

  // Collect switch-to-switch active L2 links (using aeX bundles where bundled)
  interface SwEdge {
    readonly aNode: string;
    readonly aIf: string;
    readonly bNode: string;
    readonly bIf: string;
    readonly aCost: number;
    readonly bCost: number;
  }

  const edges: SwEdge[] = [];
  const seenEdge = new Set<string>();
  const adj = new Map<string, Array<{ neighbor: string; localIf: string; peerIf: string; cost: number }>>();

  for (const sw of switches) {
    const meta = metaById.get(sw.id)!;
    if (!meta.enabled) continue;
    const ifMap = nodeIfsById.get(sw.id)!;

    for (const iface of Object.values(ifMap)) {
      if (!iface.linkUp || !iface.switchMode || !iface.peer) continue;
      if (meta.portConfig.get(iface.name)?.disabled) continue;

      const peerMeta = metaById.get(iface.peer.nodeId);
      if (!peerMeta || !peerMeta.enabled) continue;
      const peerIf = nodeIfsById.get(iface.peer.nodeId)?.[iface.peer.ifName];
      if (!peerIf || !peerIf.linkUp || !peerIf.switchMode) continue;
      if (peerMeta.portConfig.get(peerIf.name)?.disabled) continue;

      const defaultCost = iface.name.startsWith('ae') ? 10000 : 20000;
      const localCost = meta.portConfig.get(iface.name)?.cost ?? defaultCost;
      const peerCost = peerMeta.portConfig.get(peerIf.name)?.cost ?? defaultCost;

      const list = adj.get(sw.id) ?? [];
      list.push({ neighbor: iface.peer.nodeId, localIf: iface.name, peerIf: peerIf.name, cost: localCost });
      adj.set(sw.id, list);

      const pairKey = [
        `${sw.id}:${iface.name}`,
        `${iface.peer.nodeId}:${peerIf.name}`,
      ]
        .sort()
        .join('<->');
      if (!seenEdge.has(pairKey)) {
        seenEdge.add(pairKey);
        edges.push({
          aNode: sw.id,
          aIf: iface.name,
          bNode: iface.peer.nodeId,
          bIf: peerIf.name,
          aCost: localCost,
          bCost: peerCost,
        });
      }
    }
  }

  // Find connected switch components and elect Root Bridge + shortest root path per component
  const visitedComp = new Set<string>();
  const rootByNode = new Map<
    string,
    { rootId: string; rootCost: number; rootPort?: string }
  >();

  for (const sw of switches) {
    const startMeta = metaById.get(sw.id)!;
    if (!startMeta.enabled || visitedComp.has(sw.id)) continue;

    // BFS to find connected switch component
    const comp: string[] = [];
    const q: string[] = [sw.id];
    visitedComp.add(sw.id);
    let head = 0;
    while (head < q.length) {
      const cur = q[head++]!;
      comp.push(cur);
      for (const e of adj.get(cur) ?? []) {
        if (!visitedComp.has(e.neighbor)) {
          visitedComp.add(e.neighbor);
          q.push(e.neighbor);
        }
      }
    }

    // Elect Root Bridge in this component (lowest priority, tie-break MAC)
    let rootNodeId = comp[0]!;
    for (const id of comp) {
      if (compareBridgeId(metaById.get(id)!, metaById.get(rootNodeId)!) < 0) {
        rootNodeId = id;
      }
    }

    // Dijkstra from Root Bridge to compute minimum root path cost + Root Port
    const dist = new Map<string, { cost: number; viaBridge: SwitchRstpMeta; viaPeerIf: string; rootPort?: string }>();
    const rootMeta = metaById.get(rootNodeId)!;
    dist.set(rootNodeId, { cost: 0, viaBridge: rootMeta, viaPeerIf: '' });
    const finalized = new Set<string>();

    while (finalized.size < comp.length) {
      let bestId: string | undefined;
      let bestCost = Number.POSITIVE_INFINITY;
      for (const id of comp) {
        if (finalized.has(id)) continue;
        const d = dist.get(id);
        if (d && d.cost < bestCost) {
          bestCost = d.cost;
          bestId = id;
        }
      }
      if (!bestId) break;
      finalized.add(bestId);

      const uDist = dist.get(bestId)!;
      const uMeta = metaById.get(bestId)!;
      for (const e of adj.get(bestId) ?? []) {
        const vMeta = metaById.get(e.neighbor)!;
        const vPortCost = vMeta.portConfig.get(e.peerIf)?.cost ?? (e.peerIf.startsWith('ae') ? 10000 : 20000);
        const candCost = uDist.cost + vPortCost;
        const prev = dist.get(e.neighbor);
        const isBetter =
          !prev ||
          candCost < prev.cost ||
          (candCost === prev.cost && compareBridgeId(uMeta, prev.viaBridge) < 0) ||
          (candCost === prev.cost &&
            compareBridgeId(uMeta, prev.viaBridge) === 0 &&
            e.localIf.localeCompare(prev.viaPeerIf) < 0);

        if (isBetter) {
          dist.set(e.neighbor, {
            cost: candCost,
            viaBridge: uMeta,
            viaPeerIf: e.localIf,
            rootPort: e.peerIf,
          });
        }
      }
    }

    for (const id of comp) {
      const d = dist.get(id);
      rootByNode.set(id, {
        rootId: rootNodeId,
        rootCost: d?.cost ?? 0,
        ...(d?.rootPort ? { rootPort: d.rootPort } : {}),
      });
    }
  }

  // Assign port roles (ROOT / DESG / ALT) for each switch-to-switch edge
  const portRoleByKey = new Map<string, { role: 'ROOT' | 'DESG' | 'ALT'; state: 'FWD' | 'BLK' }>();

  for (const edge of edges) {
    const aRoot = rootByNode.get(edge.aNode);
    const bRoot = rootByNode.get(edge.bNode);
    if (!aRoot || !bRoot) continue;
    const aMeta = metaById.get(edge.aNode)!;
    const bMeta = metaById.get(edge.bNode)!;

    const aIsRootPort = aRoot.rootPort === edge.aIf;
    const bIsRootPort = bRoot.rootPort === edge.bIf;

    if (aIsRootPort && !bIsRootPort) {
      portRoleByKey.set(`${edge.aNode}:${edge.aIf}`, { role: 'ROOT', state: 'FWD' });
      portRoleByKey.set(`${edge.bNode}:${edge.bIf}`, { role: 'DESG', state: 'FWD' });
      continue;
    }
    if (bIsRootPort && !aIsRootPort) {
      portRoleByKey.set(`${edge.bNode}:${edge.bIf}`, { role: 'ROOT', state: 'FWD' });
      portRoleByKey.set(`${edge.aNode}:${edge.aIf}`, { role: 'DESG', state: 'FWD' });
      continue;
    }

    // Neither end is a Root Port -> non-tree link: superior bridge becomes DESG/FWD, inferior becomes ALT/BLK!
    const aBetter =
      aRoot.rootCost < bRoot.rootCost ||
      (aRoot.rootCost === bRoot.rootCost && compareBridgeId(aMeta, bMeta) < 0) ||
      (aRoot.rootCost === bRoot.rootCost &&
        compareBridgeId(aMeta, bMeta) === 0 &&
        edge.aIf.localeCompare(edge.bIf) < 0);

    if (aBetter) {
      portRoleByKey.set(`${edge.aNode}:${edge.aIf}`, { role: 'DESG', state: 'FWD' });
      portRoleByKey.set(`${edge.bNode}:${edge.bIf}`, { role: 'ALT', state: 'BLK' });
    } else {
      portRoleByKey.set(`${edge.bNode}:${edge.bIf}`, { role: 'DESG', state: 'FWD' });
      portRoleByKey.set(`${edge.aNode}:${edge.aIf}`, { role: 'ALT', state: 'BLK' });
    }
  }

  // Finalize bridge & port states onto MutableInterfaceState
  for (const sw of switches) {
    const meta = metaById.get(sw.id)!;
    const ifMap = nodeIfsById.get(sw.id)!;
    const rootInfo = rootByNode.get(sw.id);
    const rootMeta = rootInfo ? metaById.get(rootInfo.rootId)! : meta;

    bridgeByNode.set(sw.id, {
      enabled: meta.enabled,
      bridgePriority: meta.priority,
      bridgeMac: meta.mac,
      rootPriority: rootMeta.priority,
      rootMac: rootMeta.mac,
      rootCost: rootInfo?.rootCost ?? 0,
      ...(rootInfo?.rootPort ? { rootPort: rootInfo.rootPort } : {}),
      isRoot: !meta.enabled || rootMeta.nodeId === sw.id,
    });

    const stpPorts: StpPortState[] = [];
    for (const iface of Object.values(ifMap)) {
      if (!iface.switchMode) continue;
      const pCfg = meta.portConfig.get(iface.name);
      const cost = pCfg?.cost ?? (iface.name.startsWith('ae') ? 10000 : 20000);
      const priority = pCfg?.priority ?? 128;

      if (!iface.linkUp || !meta.enabled || pCfg?.disabled) {
        iface.stpRole = 'DIS';
        iface.stpState = 'DIS';
        stpPorts.push({
          interfaceName: iface.name,
          role: 'DIS',
          state: 'DIS',
          cost,
          priority,
          edge: Boolean(pCfg?.edge),
          linkType: 'P2P',
        });
        continue;
      }

      const assigned = portRoleByKey.get(`${sw.id}:${iface.name}`);
      const role = assigned?.role ?? 'DESG';
      const state = assigned?.state ?? 'FWD';
      iface.stpRole = role;
      iface.stpState = state;

      const peerNode = iface.peer ? nodes.find((n) => n.id === iface.peer!.nodeId) : undefined;
      stpPorts.push({
        interfaceName: iface.name,
        role,
        state,
        cost,
        priority,
        edge: Boolean(pCfg?.edge || peerNode?.role === 'host'),
        linkType: 'P2P',
      });
    }

    stpPorts.sort((a, b) => a.interfaceName.localeCompare(b.interfaceName));
    portsByNode.set(sw.id, stpPorts);
  }

  return { bridgeByNode, portsByNode };
}

/**
 * Checks if LLDP is enabled on a specific physical interface.
 */
function isLldpEnabledOnInterface(tree: ConfigNode, ifName: string): boolean {
  const lldpNode = getConfigNode(tree, ['protocols', 'lldp']);
  if (!lldpNode) return false;
  const ifContainer = lldpNode.children['interface'];
  if (!ifContainer) return true;
  const specific = ifContainer.children[ifName] ?? ifContainer.children[`${ifName}.0`];
  if (specific) {
    return !specific.children['disable'];
  }
  const allNode = ifContainer.children['all'];
  if (allNode) {
    return !allNode.children['disable'];
  }
  return false;
}

/**
 * Builds real LLDP neighbor tables for routers and switches running [edit protocols lldp].
 */
export function buildLldpNeighbors(
  nodes: readonly DeviceNode[],
  preliminaryNodes: Readonly<Record<string, NodeEvaluation>>,
): Map<string, LldpNeighborEntry[]> {
  const result = new Map<string, LldpNeighborEntry[]>();
  const deviceById = new Map(nodes.map((n) => [n.id, n]));

  for (const node of nodes) {
    if (node.role === 'host') continue;
    const evalNode = preliminaryNodes[node.id];
    if (!evalNode) continue;
    const neighbors: LldpNeighborEntry[] = [];

    for (const iface of Object.values(evalNode.interfaces)) {
      if (!iface.linkUp || !iface.peer) continue;
      if (iface.name.includes('.') || iface.name.startsWith('ae') || iface.name === 'lo0') continue;
      if (!isLldpEnabledOnInterface(node.config.active, iface.name)) continue;

      const peerDevice = deviceById.get(iface.peer.nodeId);
      const peerEval = preliminaryNodes[iface.peer.nodeId];
      const peerIf = peerEval?.interfaces[iface.peer.ifName];
      if (!peerDevice || !peerEval || !peerIf || !peerIf.linkUp) continue;
      if (peerDevice.role === 'host') continue;
      if (!isLldpEnabledOnInterface(peerDevice.config.active, iface.peer.ifName)) continue;

      neighbors.push({
        localInterface: iface.name,
        remoteNodeId: peerDevice.id,
        remoteSystemName: peerEval.hostname,
        remoteChassisId: peerEval.stpBridge?.bridgeMac ?? peerIf.mac,
        remotePortId: iface.peer.ifName,
        ...(peerIf.description ? { remotePortDescription: peerIf.description } : {}),
      });
    }

    neighbors.sort((a, b) => a.localInterface.localeCompare(b.localInterface));
    result.set(node.id, neighbors);
  }

  return result;
}

/**
 * Enforces [edit switch-options interface <if> interface-mac-limit <limit>] on learned MAC entries.
 */
export function applySwitchMacLimits(
  swDevice: DeviceNode,
  entries: readonly MacTableEntry[],
): MacTableEntry[] {
  const swOpts = getConfigNode(swDevice.config.active, ['switch-options', 'interface']);
  if (!swOpts) return [...entries];

  const limits = new Map<string, number>();
  for (const rawIf of getOrderedKeys(swOpts)) {
    const cleanIf = rawIf.endsWith('.0') ? rawIf.slice(0, -2) : rawIf;
    const limNode = swOpts.children[rawIf]?.children['interface-mac-limit'];
    const limStr = firstChildKey(limNode);
    if (limStr && /^\d+$/.test(limStr)) {
      limits.set(cleanIf, Number(limStr));
    }
  }
  if (limits.size === 0) return [...entries];

  const counts = new Map<string, number>();
  const filtered: MacTableEntry[] = [];
  for (const entry of entries) {
    const lim = limits.get(entry.interfaceName);
    if (lim !== undefined) {
      const cur = counts.get(entry.interfaceName) ?? 0;
      if (cur >= lim) continue;
      counts.set(entry.interfaceName, cur + 1);
    }
    filtered.push(entry);
  }
  return filtered;
}

export function isPortBlockedByStp(port: InterfaceState): boolean {
  return port.stpState === 'BLK';
}

export function resolveTaggedPeerInterfaces(
  peerNode: NodeEvaluation,
  physicalIfName: string,
  vlanId: number | undefined,
): InterfaceState[] {
  const phys = peerNode.interfaces[physicalIfName];
  if (!phys || !phys.linkUp) return [];
  if (!phys.vlanTagging) return [phys];

  // Router-on-a-stick (vlan-tagging): match sub-interfaces carrying the exact 802.1Q VLAN tag
  const matched: InterfaceState[] = [];
  for (const candidate of Object.values(peerNode.interfaces)) {
    if (!candidate.linkUp || candidate.parentIf !== physicalIfName) continue;
    if (vlanId === undefined || candidate.vlanId === vlanId) {
      matched.push(candidate);
    }
  }
  return matched;
}

export function switchPortAllowsPeerVlan(
  port: InterfaceState,
  peerRole: DeviceRole,
  vlanId: number,
): boolean {
  if (!port.linkUp || !port.switchMode || isPortBlockedByStp(port)) return false;
  if (port.switchMode === 'access') {
    return port.vlanMembers[0] === vlanId;
  }
  if (!port.vlanMembers.includes(vlanId)) return false;
  if (peerRole === 'host') {
    return port.nativeVlanId === vlanId;
  }
  return true;
}
