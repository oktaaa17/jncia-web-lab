import { getConfigNode, getOrderedKeys } from './configTree.ts';
import { formatIpv4, ipv4Mask, parseIpv4, parseIpv4Cidr } from './ipMath.ts';
import { evaluatePolicyChain } from './policyEngine.ts';
import type {
  ConfigNode,
  DeviceNode,
  InterfaceState,
  NodeEvaluation,
  OspfInterfaceState,
  OspfLsaSummary,
  OspfNeighborState,
  RouteEntry,
  RoutingTableName,
} from './types.ts';

export interface OspfPeerInfo {
  readonly nodeId: string;
  readonly interfaceName: string;
  readonly ipv4Addresses: readonly string[];
}

export type OspfL2PeerLookup = (nodeId: string, ifName: string) => readonly OspfPeerInfo[];

export interface OspfSolveResult {
  readonly neighborsByNode: Map<string, OspfNeighborState[]>;
  readonly interfacesByNode: Map<string, OspfInterfaceState[]>;
  readonly lsdbByNode: Map<string, OspfLsaSummary[]>;
  readonly routesByNode: Map<string, RouteEntry[]>;
}

interface ParsedOspfIfConfig {
  readonly ifName: string;
  readonly area: string;
  readonly passive: boolean;
  readonly disabled: boolean;
  readonly metric: number;
  readonly priority: number;
  readonly p2p: boolean;
  readonly helloInterval: number;
  readonly deadInterval: number;
  readonly authKey?: string;
  readonly stub: boolean;
  readonly stubNoSummaries: boolean;
}

interface OspfVertex {
  readonly key: string; // `${nodeId}|${instance}`
  readonly nodeId: string;
  readonly instance: string;
  readonly table: RoutingTableName;
  readonly routerId: string;
  readonly overload: boolean;
  readonly exportPolicies: readonly string[];
  readonly interfaces: Map<string, ParsedOspfIfConfig>;
  readonly areas: Set<string>;
}

interface OspfAdjEdge {
  readonly fromKey: string;
  readonly toKey: string;
  readonly area: string;
  readonly localIf: string;
  readonly peerIp: string;
  readonly cost: number;
}

function firstKey(node: ConfigNode | undefined): string | undefined {
  return node ? getOrderedKeys(node)[0] : undefined;
}

export function normalizeOspfArea(raw: string): string {
  if (parseIpv4(raw) !== null) return raw;
  if (/^\d+$/.test(raw)) {
    const n = Number(raw) >>> 0;
    return formatIpv4(n);
  }
  return raw;
}

function parseReferenceBandwidthBps(raw: string | undefined): number {
  if (!raw) return 100_000_000; // Default 100 Mbps
  const m = /^(\d+)([kmgKMG])?$/.exec(raw.trim());
  if (!m) return 100_000_000;
  const val = Number(m[1]);
  const unit = (m[2] ?? '').toLowerCase();
  if (unit === 'g') return val * 1_000_000_000;
  if (unit === 'm') return val * 1_000_000;
  if (unit === 'k') return val * 1_000;
  return val;
}

function resolveCanonicalIfName(rawIf: string, evalNode: NodeEvaluation): string {
  if (evalNode.interfaces[rawIf]) return rawIf;
  if (rawIf.endsWith('.0')) {
    const base = rawIf.slice(0, -2);
    if (evalNode.interfaces[base]) return base;
  }
  return rawIf;
}

export function deriveRouterId(
  node: DeviceNode,
  evalNode: NodeEvaluation,
  instance: string,
  instanceNode?: ConfigNode,
): string {
  const explicit =
    firstKey(getConfigNode(instanceNode ?? node.config.active, ['routing-options', 'router-id'])) ??
    firstKey(getConfigNode(node.config.active, ['routing-options', 'router-id']));
  if (explicit && parseIpv4(explicit) !== null) return explicit;

  const lo0 = evalNode.interfaces['lo0'];
  if (lo0 && lo0.linkUp && lo0.ipv4Addresses[0] && (lo0.routingInstance ?? 'master') === instance) {
    const parsed = parseIpv4Cidr(lo0.ipv4Addresses[0]);
    if (parsed) return parsed.ipStr;
  }

  for (const iface of Object.values(evalNode.interfaces)) {
    if (!iface.linkUp || (iface.routingInstance ?? 'master') !== instance) continue;
    const first = iface.ipv4Addresses[0];
    if (!first) continue;
    const parsed = parseIpv4Cidr(first);
    if (parsed) return parsed.ipStr;
  }

  let hash = 1;
  for (let i = 0; i < node.id.length; i += 1) {
    hash = (hash * 31 + node.id.charCodeAt(i)) & 0xfe;
  }
  return `127.0.0.${Math.max(1, hash)}`;
}

function getAuthSignature(ifCfg: ConfigNode): string | undefined {
  const auth = ifCfg.children['authentication'];
  if (!auth) return undefined;
  const simple = firstKey(auth.children['simple-password']);
  if (simple) return `simple:${simple}`;
  const md5 = auth.children['md5'];
  if (md5) {
    const keyId = getOrderedKeys(md5)[0];
    const secret = keyId ? firstKey(md5.children[keyId]?.children['key']) : undefined;
    if (keyId && secret) return `md5:${keyId}:${secret}`;
  }
  return undefined;
}

function sameIpv4Subnet(cidrA: string, cidrB: string): { peerIp: string } | undefined {
  const a = parseIpv4Cidr(cidrA);
  const b = parseIpv4Cidr(cidrB);
  if (!a || !b) return undefined;
  if (a.prefixLen !== b.prefixLen) return undefined;
  if (a.network !== b.network) return undefined;
  if (((b.ip & ipv4Mask(a.prefixLen)) >>> 0) !== a.network) return undefined;
  return { peerIp: b.ipStr };
}

function parseOspfVertices(
  nodes: readonly DeviceNode[],
  preliminaryNodes: Readonly<Record<string, NodeEvaluation>>,
): Map<string, OspfVertex> {
  const vertices = new Map<string, OspfVertex>();

  const registerScope = (
    node: DeviceNode,
    evalNode: NodeEvaluation,
    instance: string,
    scopeNode: ConfigNode,
  ): void => {
    const ospfNode = getConfigNode(scopeNode, ['protocols', 'ospf']);
    if (!ospfNode) return;
    const areaContainer = ospfNode.children['area'];
    if (!areaContainer) return;

    const refBw = parseReferenceBandwidthBps(firstKey(ospfNode.children['reference-bandwidth']));
    const defaultCost = Math.max(1, Math.floor(refBw / 1_000_000_000)); // 1Gbps simulated links
    const overload = Boolean(ospfNode.children['overload']);
    const exportPolicies = ospfNode.children['export']
      ? getOrderedKeys(ospfNode.children['export']!)
      : [];

    const interfaces = new Map<string, ParsedOspfIfConfig>();
    const areas = new Set<string>();

    for (const rawArea of getOrderedKeys(areaContainer)) {
      const areaId = normalizeOspfArea(rawArea);
      const areaNode = areaContainer.children[rawArea]!;
      const stub = Boolean(areaNode.children['stub']);
      const stubNoSummaries = Boolean(areaNode.children['stub']?.children['no-summaries']);
      const ifContainer = areaNode.children['interface'];
      if (!ifContainer) continue;

      for (const rawIf of getOrderedKeys(ifContainer)) {
        const ifCfg = ifContainer.children[rawIf]!;
        const canonicalIf = resolveCanonicalIfName(rawIf, evalNode);
        const ifaceState = evalNode.interfaces[canonicalIf];
        if (ifaceState && (ifaceState.routingInstance ?? 'master') !== instance) continue;

        const metricStr = firstKey(ifCfg.children['metric']);
        const prioStr = firstKey(ifCfg.children['priority']);
        const helloStr = firstKey(ifCfg.children['hello-interval']);
        const deadStr = firstKey(ifCfg.children['dead-interval']);
        const helloInterval = helloStr && /^\d+$/.test(helloStr) ? Number(helloStr) : 10;
        const deadInterval = deadStr && /^\d+$/.test(deadStr) ? Number(deadStr) : helloInterval * 4;
        const authKey = getAuthSignature(ifCfg);

        areas.add(areaId);
        interfaces.set(canonicalIf, {
          ifName: canonicalIf,
          area: areaId,
          passive: Boolean(ifCfg.children['passive']),
          disabled: Boolean(ifCfg.children['disable']),
          metric: metricStr && /^\d+$/.test(metricStr) ? Number(metricStr) : defaultCost,
          priority: prioStr && /^\d+$/.test(prioStr) ? Number(prioStr) : 128,
          p2p: firstKey(ifCfg.children['interface-type']) === 'p2p',
          helloInterval,
          deadInterval,
          ...(authKey ? { authKey } : {}),
          stub,
          stubNoSummaries,
        });
      }
    }

    if (interfaces.size === 0) return;

    const key = `${node.id}|${instance}`;
    const table: RoutingTableName = instance === 'master' ? 'inet.0' : `${instance}.inet.0`;
    vertices.set(key, {
      key,
      nodeId: node.id,
      instance,
      table,
      routerId: deriveRouterId(node, evalNode, instance, scopeNode),
      overload,
      exportPolicies,
      interfaces,
      areas,
    });
  };

  for (const node of nodes) {
    if (node.role === 'host') continue;
    const evalNode = preliminaryNodes[node.id];
    if (!evalNode) continue;

    registerScope(node, evalNode, 'master', node.config.active);

    const riRoot = node.config.active.children['routing-instances'];
    if (riRoot) {
      for (const riName of getOrderedKeys(riRoot)) {
        const riNode = riRoot.children[riName]!;
        registerScope(node, evalNode, riName, riNode);
      }
    }
  }

  return vertices;
}

function dijkstraArea(
  startKey: string,
  area: string,
  adjByVertex: Map<string, OspfAdjEdge[]>,
  vertices: Map<string, OspfVertex>,
): Map<string, { cost: number; nextHop: string; outInterface: string }> {
  const dist = new Map<string, { cost: number; nextHop: string; outInterface: string }>();
  dist.set(startKey, { cost: 0, nextHop: '', outInterface: '' });
  const visited = new Set<string>();

  // Simple deterministic priority extraction (N <= 100 routers -> O(V^2) is < 0.05ms)
  while (true) {
    let bestKey: string | undefined;
    let bestCost = Number.POSITIVE_INFINITY;
    for (const [k, d] of dist.entries()) {
      if (visited.has(k)) continue;
      if (d.cost < bestCost) {
        bestCost = d.cost;
        bestKey = k;
      }
    }
    if (!bestKey) break;
    visited.add(bestKey);

    const curDist = dist.get(bestKey)!;
    const curVertex = vertices.get(bestKey);
    // Honor OSPF overload bit on transit routers
    const transitPenalty = bestKey !== startKey && curVertex?.overload ? 65535 : 0;

    for (const edge of adjByVertex.get(bestKey) ?? []) {
      if (edge.area !== area) continue;
      const candCost = curDist.cost + edge.cost + transitPenalty;
      const prev = dist.get(edge.toKey);
      if (!prev || candCost < prev.cost) {
        dist.set(edge.toKey, {
          cost: candCost,
          nextHop: bestKey === startKey ? edge.peerIp : curDist.nextHop,
          outInterface: bestKey === startKey ? edge.localIf : curDist.outInterface,
        });
      }
    }
  }

  return dist;
}

export function solveOspf(
  nodes: readonly DeviceNode[],
  preliminaryNodes: Readonly<Record<string, NodeEvaluation>>,
  l2PeerLookup: OspfL2PeerLookup,
): OspfSolveResult {
  const neighborsByNode = new Map<string, OspfNeighborState[]>();
  const interfacesByNode = new Map<string, OspfInterfaceState[]>();
  const lsdbByNode = new Map<string, OspfLsaSummary[]>();
  const routesByNode = new Map<string, RouteEntry[]>();

  const vertices = parseOspfVertices(nodes, preliminaryNodes);
  if (vertices.size === 0) {
    return { neighborsByNode, interfacesByNode, lsdbByNode, routesByNode };
  }

  // Index vertices by (nodeId, ifName) for fast peer resolution
  const vertexByNodeIf = new Map<string, { vertex: OspfVertex; ifCfg: ParsedOspfIfConfig }>();
  for (const v of vertices.values()) {
    for (const [ifName, ifCfg] of v.interfaces.entries()) {
      vertexByNodeIf.set(`${v.nodeId}:${ifName}`, { vertex: v, ifCfg });
    }
  }

  const adjByVertex = new Map<string, OspfAdjEdge[]>();
  const addAdj = (edge: OspfAdjEdge) => {
    const list = adjByVertex.get(edge.fromKey) ?? [];
    list.push(edge);
    adjByVertex.set(edge.fromKey, list);
  };

  // Step 1: Discover OSPF neighbors and validate real adjacency rules
  for (const v of vertices.values()) {
    const evalNode = preliminaryNodes[v.nodeId]!;
    const nodeNeighbors = neighborsByNode.get(v.nodeId) ?? [];
    const nodeIfStates = interfacesByNode.get(v.nodeId) ?? [];

    for (const ifCfg of v.interfaces.values()) {
      const iface: InterfaceState | undefined = evalNode.interfaces[ifCfg.ifName];
      const ifUp = Boolean(iface?.linkUp && !ifCfg.disabled && iface.ipv4Addresses.length > 0);

      if (!ifUp || !iface) {
        nodeIfStates.push({
          instance: v.instance,
          interfaceName: ifCfg.ifName,
          area: ifCfg.area,
          state: 'Down',
          metric: ifCfg.metric,
          neighbors: 0,
          helloInterval: ifCfg.helloInterval,
          deadInterval: ifCfg.deadInterval,
          passive: ifCfg.passive,
        });
        continue;
      }

      if (ifCfg.passive || ifCfg.ifName === 'lo0') {
        nodeIfStates.push({
          instance: v.instance,
          interfaceName: ifCfg.ifName,
          area: ifCfg.area,
          state: 'Passive',
          metric: ifCfg.metric,
          neighbors: 0,
          helloInterval: ifCfg.helloInterval,
          deadInterval: ifCfg.deadInterval,
          passive: true,
        });
        continue;
      }

      const peers = l2PeerLookup(v.nodeId, ifCfg.ifName);
      const fullPeers: Array<{ peerRouterId: string; peerPriority: number; peerIp: string; peerVertex: OspfVertex }> = [];

      for (const peer of peers) {
        const peerReg = vertexByNodeIf.get(`${peer.nodeId}:${peer.interfaceName}`);
        if (!peerReg) continue;
        const { vertex: peerV, ifCfg: peerIfCfg } = peerReg;
        if (peerIfCfg.disabled || peerIfCfg.passive) continue;

        let subnetMatch: { peerIp: string } | undefined;
        for (const myCidr of iface.ipv4Addresses) {
          for (const pCidr of peer.ipv4Addresses) {
            subnetMatch = sameIpv4Subnet(myCidr, pCidr);
            if (subnetMatch) break;
          }
          if (subnetMatch) break;
        }
        if (!subnetMatch) continue;

        // Real OSPF Hello parameter validation
        let diagnostic: string | undefined;
        let state: OspfNeighborState['state'] = 'Full';
        if (ifCfg.area !== peerIfCfg.area) {
          state = 'Down';
          diagnostic = `Area mismatch (local ${ifCfg.area} vs peer ${peerIfCfg.area})`;
        } else if (
          ifCfg.helloInterval !== peerIfCfg.helloInterval ||
          ifCfg.deadInterval !== peerIfCfg.deadInterval
        ) {
          state = 'Init';
          diagnostic = `Timer mismatch (hello/dead ${ifCfg.helloInterval}/${ifCfg.deadInterval} vs ${peerIfCfg.helloInterval}/${peerIfCfg.deadInterval})`;
        } else if (ifCfg.authKey !== peerIfCfg.authKey) {
          state = 'Init';
          diagnostic = 'Authentication mismatch';
        } else if (ifCfg.stub !== peerIfCfg.stub) {
          state = 'Down';
          diagnostic = 'Stub area flag mismatch';
        }

        if (state === 'Full') {
          fullPeers.push({
            peerRouterId: peerV.routerId,
            peerPriority: peerIfCfg.priority,
            peerIp: subnetMatch.peerIp,
            peerVertex: peerV,
          });
          addAdj({
            fromKey: v.key,
            toKey: peerV.key,
            area: ifCfg.area,
            localIf: ifCfg.ifName,
            peerIp: subnetMatch.peerIp,
            cost: ifCfg.metric,
          });
        }

        nodeNeighbors.push({
          instance: v.instance,
          address: subnetMatch.peerIp,
          interfaceName: ifCfg.ifName,
          state,
          routerId: peerV.routerId,
          priority: peerIfCfg.priority,
          area: ifCfg.area,
          deadTime: ifCfg.deadInterval,
          role: ifCfg.p2p ? 'P2P' : 'DRother',
          ...(diagnostic ? { diagnostic } : {}),
        });
      }

      // Compute DR/BDR role on broadcast segments
      let myIfRole: OspfInterfaceState['state'] = ifCfg.p2p ? 'P2P' : 'DR';
      if (!ifCfg.p2p && fullPeers.length > 0) {
        const contenders = [
          { rid: v.routerId, prio: ifCfg.priority },
          ...fullPeers.map((p) => ({ rid: p.peerRouterId, prio: p.peerPriority })),
        ].sort((a, b) => (b.prio !== a.prio ? b.prio - a.prio : b.rid.localeCompare(a.rid)));
        const drRid = contenders[0]?.rid;
        const bdrRid = contenders[1]?.rid;
        myIfRole = drRid === v.routerId ? 'DR' : bdrRid === v.routerId ? 'BDR' : 'DRother';

        for (let i = 0; i < nodeNeighbors.length; i += 1) {
          const n = nodeNeighbors[i]!;
          if (n.instance === v.instance && n.interfaceName === ifCfg.ifName && n.state === 'Full') {
            const pRole: OspfNeighborState['role'] =
              n.routerId === drRid ? 'DR' : n.routerId === bdrRid ? 'BDR' : 'DRother';
            nodeNeighbors[i] = { ...n, role: pRole };
          }
        }
      }

      nodeIfStates.push({
        instance: v.instance,
        interfaceName: ifCfg.ifName,
        area: ifCfg.area,
        state: myIfRole,
        metric: ifCfg.metric,
        neighbors: fullPeers.length,
        helloInterval: ifCfg.helloInterval,
        deadInterval: ifCfg.deadInterval,
        passive: false,
      });
    }

    neighborsByNode.set(v.nodeId, nodeNeighbors);
    interfacesByNode.set(v.nodeId, nodeIfStates);
  }

  // Step 2: Collect intra-area stub networks advertised per vertex per area
  const advertisedByVertexArea = new Map<string, Array<{ prefix: string; cost: number }>>();
  for (const v of vertices.values()) {
    const evalNode = preliminaryNodes[v.nodeId]!;
    for (const ifCfg of v.interfaces.values()) {
      const iface = evalNode.interfaces[ifCfg.ifName];
      if (!iface?.linkUp || ifCfg.disabled) continue;
      const key = `${v.key}|${ifCfg.area}`;
      const list = advertisedByVertexArea.get(key) ?? [];
      for (const cidr of iface.ipv4Addresses) {
        const parsed = parseIpv4Cidr(cidr);
        if (!parsed) continue;
        list.push({
          prefix: parsed.canonicalNetwork,
          cost: ifCfg.ifName === 'lo0' ? 0 : ifCfg.metric,
        });
      }
      advertisedByVertexArea.set(key, list);
    }
  }

  // Step 3: Intra-area SPF per vertex per area
  // Map: vertexKey -> Map<prefix, { route, area }>
  const bestIntraByVertex = new Map<
    string,
    Map<string, { cost: number; nextHop: string; outInterface: string; area: string }>
  >();

  for (const v of vertices.values()) {
    const myRoutes = new Map<
      string,
      { cost: number; nextHop: string; outInterface: string; area: string }
    >();
    const myLsdb = lsdbByNode.get(v.nodeId) ?? [];

    for (const area of v.areas) {
      const spt = dijkstraArea(v.key, area, adjByVertex, vertices);
      for (const [targetKey, path] of spt.entries()) {
        const targetV = vertices.get(targetKey);
        if (!targetV) continue;
        myLsdb.push({
          instance: v.instance,
          area,
          type: 'Router',
          lsaId: targetV.routerId,
          advRouter: targetV.routerId,
          metric: path.cost,
        });
        if (targetKey === v.key) continue;

        for (const net of advertisedByVertexArea.get(`${targetKey}|${area}`) ?? []) {
          const totalCost = path.cost + net.cost;
          const prev = myRoutes.get(net.prefix);
          if (!prev || totalCost < prev.cost) {
            myRoutes.set(net.prefix, {
              cost: totalCost,
              nextHop: path.nextHop,
              outInterface: path.outInterface,
              area,
            });
          }
        }
      }
    }

    bestIntraByVertex.set(v.key, myRoutes);
    lsdbByNode.set(v.nodeId, myLsdb);
  }

  // Step 4: Multi-area ABR Type-3 summaries (Area X <-> Area 0.0.0.0)
  const abrSummariesByArea = new Map<
    string,
    Array<{ abrKey: string; abrRid: string; prefix: string; cost: number }>
  >();

  for (const v of vertices.values()) {
    if (!v.areas.has('0.0.0.0') || v.areas.size < 2) continue; // Not an ABR
    const evalNode = preliminaryNodes[v.nodeId]!;
    // Gather all prefixes reachable by this ABR in each of its areas (direct + intra-area)
    const knownByArea = new Map<string, Map<string, number>>();
    for (const area of v.areas) {
      const m = new Map<string, number>();
      for (const net of advertisedByVertexArea.get(`${v.key}|${area}`) ?? []) {
        m.set(net.prefix, net.cost);
      }
      for (const [prefix, info] of bestIntraByVertex.get(v.key)?.entries() ?? []) {
        if (info.area === area && (!m.has(prefix) || info.cost < m.get(prefix)!)) {
          m.set(prefix, info.cost);
        }
      }
      knownByArea.set(area, m);
    }

    // Check direct interfaces in each area too
    void evalNode;
    for (const targetArea of v.areas) {
      const targetIfCfgs = [...v.interfaces.values()].filter((c) => c.area === targetArea);
      const isTotallyStubby = targetIfCfgs.some((c) => c.stubNoSummaries);
      const list = abrSummariesByArea.get(targetArea) ?? [];

      if (isTotallyStubby && targetArea !== '0.0.0.0') {
        list.push({ abrKey: v.key, abrRid: v.routerId, prefix: '0.0.0.0/0', cost: 1 });
      } else {
        for (const [srcArea, prefixes] of knownByArea.entries()) {
          if (srcArea === targetArea) continue;
          for (const [prefix, cost] of prefixes.entries()) {
            list.push({ abrKey: v.key, abrRid: v.routerId, prefix, cost });
          }
        }
      }
      abrSummariesByArea.set(targetArea, list);
    }
  }

  // Step 5: External Type-5 routes via `protocols ospf export <policy>`
  const deviceById = new Map(nodes.map((n) => [n.id, n]));
  const externalAds: Array<{ asbrKey: string; asbrRid: string; prefix: string; metric: number }> = [];

  for (const v of vertices.values()) {
    if (v.exportPolicies.length === 0) continue;
    const device = deviceById.get(v.nodeId);
    const evalNode = preliminaryNodes[v.nodeId];
    if (!device || !evalNode) continue;

    for (const r of evalNode.routes) {
      if (!r.active || r.table !== v.table || r.protocol === 'OSPF') continue;
      const res = evaluatePolicyChain(device.config.active, v.exportPolicies, r, 'reject');
      if (res.action === 'accept') {
        externalAds.push({
          asbrKey: v.key,
          asbrRid: v.routerId,
          prefix: r.prefix,
          metric: res.mutations?.metric ?? 1,
        });
      }
    }
  }

  // Step 6: Assemble final OSPF RouteEntry list per node (Intra -> Inter -> External)
  for (const v of vertices.values()) {
    const evalNode = preliminaryNodes[v.nodeId]!;
    const myDirect = new Set(
      evalNode.routes.filter((r) => r.table === v.table && (r.protocol === 'Direct' || r.protocol === 'Local')).map((r) => r.prefix),
    );
    const intra = bestIntraByVertex.get(v.key) ?? new Map();
    const installed = new Map<string, RouteEntry>();
    const myLsdb = lsdbByNode.get(v.nodeId) ?? [];

    for (const [prefix, info] of intra.entries()) {
      if (myDirect.has(prefix)) continue;
      installed.set(prefix, {
        table: v.table,
        ...(v.instance !== 'master' ? { instance: v.instance } : {}),
        prefix,
        protocol: 'OSPF',
        preference: 10,
        metric: info.cost,
        nextHop: info.nextHop,
        outInterface: info.outInterface,
        active: false,
        ospfArea: info.area,
        ospfType: 'intra',
      });
    }

    // Inter-area Type-3 summaries via reachable ABRs in each of my areas
    for (const area of v.areas) {
      const spt = dijkstraArea(v.key, area, adjByVertex, vertices);
      for (const sum of abrSummariesByArea.get(area) ?? []) {
        if (sum.abrKey === v.key || myDirect.has(sum.prefix)) continue;
        const pathToAbr = spt.get(sum.abrKey);
        if (!pathToAbr || !pathToAbr.nextHop) continue;
        myLsdb.push({
          instance: v.instance,
          area,
          type: 'Summary',
          lsaId: sum.prefix.split('/')[0]!,
          advRouter: sum.abrRid,
          metric: sum.cost,
        });
        const totalCost = pathToAbr.cost + sum.cost;
        const prev = installed.get(sum.prefix);
        if (!prev || (prev.ospfType !== 'intra' && totalCost < (prev.metric ?? 999999))) {
          installed.set(sum.prefix, {
            table: v.table,
            ...(v.instance !== 'master' ? { instance: v.instance } : {}),
            prefix: sum.prefix,
            protocol: 'OSPF',
            preference: 10,
            metric: totalCost,
            nextHop: pathToAbr.nextHop,
            outInterface: pathToAbr.outInterface,
            active: false,
            ospfArea: area,
            ospfType: 'inter',
          });
        }
      }
    }

    // External Type-5 routes via any reachable ASBR (only into non-stub areas)
    const nonStubAreas = [...v.areas].filter((area) =>
      [...v.interfaces.values()].some((c) => c.area === area && !c.stub),
    );
    if (externalAds.length > 0 && nonStubAreas.length > 0) {
      // Multi-area reachability to ASBR via full adjacency graph across non-stub areas
      const allAdj = new Map<string, OspfAdjEdge[]>();
      for (const [k, list] of adjByVertex.entries()) {
        allAdj.set(k, list);
      }
      const distAny = new Map<string, { cost: number; nextHop: string; outInterface: string }>();
      distAny.set(v.key, { cost: 0, nextHop: '', outInterface: '' });
      const seen = new Set<string>();
      while (true) {
        let bestK: string | undefined;
        let bestC = Number.POSITIVE_INFINITY;
        for (const [k, d] of distAny.entries()) {
          if (!seen.has(k) && d.cost < bestC) {
            bestC = d.cost;
            bestK = k;
          }
        }
        if (!bestK) break;
        seen.add(bestK);
        const cur = distAny.get(bestK)!;
        for (const e of allAdj.get(bestK) ?? []) {
          const cand = cur.cost + e.cost;
          const p = distAny.get(e.toKey);
          if (!p || cand < p.cost) {
            distAny.set(e.toKey, {
              cost: cand,
              nextHop: bestK === v.key ? e.peerIp : cur.nextHop,
              outInterface: bestK === v.key ? e.localIf : cur.outInterface,
            });
          }
        }
      }

      for (const ext of externalAds) {
        if (ext.asbrKey === v.key || myDirect.has(ext.prefix)) continue;
        const path = distAny.get(ext.asbrKey);
        if (!path || !path.nextHop) continue;
        myLsdb.push({
          instance: v.instance,
          area: 'External',
          type: 'Extern',
          lsaId: ext.prefix.split('/')[0]!,
          advRouter: ext.asbrRid,
          metric: ext.metric,
        });
        if (!installed.has(ext.prefix)) {
          installed.set(ext.prefix, {
            table: v.table,
            ...(v.instance !== 'master' ? { instance: v.instance } : {}),
            prefix: ext.prefix,
            protocol: 'OSPF',
            preference: 150,
            metric: ext.metric,
            nextHop: path.nextHop,
            outInterface: path.outInterface,
            active: false,
            ospfArea: nonStubAreas[0]!,
            ospfType: 'ext2',
          });
        }
      }
    }

    const existingList = routesByNode.get(v.nodeId) ?? [];
    existingList.push(...installed.values());
    routesByNode.set(v.nodeId, existingList);
    lsdbByNode.set(v.nodeId, myLsdb);
  }

  return { neighborsByNode, interfacesByNode, lsdbByNode, routesByNode };
}
