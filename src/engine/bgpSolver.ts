import { getConfigNode, getOrderedKeys } from './configTree.ts';
import { longestPrefixMatch, parseIpv4Cidr } from './ipMath.ts';
import { evaluatePolicyChain } from './policyEngine.ts';
import type {
  BgpAdjRoute,
  BgpPeerState,
  ConfigNode,
  DeviceNode,
  NodeEvaluation,
  RouteEntry,
  RoutingTableName,
} from './types.ts';

export interface BgpSolveResult {
  readonly peersByNode: Map<string, BgpPeerState[]>;
  readonly adjRibInByNode: Map<string, BgpAdjRoute[]>;
  readonly adjRibOutByNode: Map<string, BgpAdjRoute[]>;
  readonly routesByNode: Map<string, RouteEntry[]>;
}

interface ParsedBgpNeighbor {
  readonly speakerKey: string; // `${nodeId}|${instance}`
  readonly nodeId: string;
  readonly instance: string;
  readonly table: RoutingTableName;
  readonly groupName: string;
  readonly type: 'internal' | 'external';
  readonly peerIp: string;
  readonly localAs: number;
  readonly peerAs: number;
  readonly localAddress?: string;
  readonly multihop: boolean;
  readonly isRouteReflector: boolean;
  readonly shutdown: boolean;
  readonly importPolicies: readonly string[];
  readonly exportPolicies: readonly string[];
}

interface BgpSpeaker {
  readonly key: string;
  readonly nodeId: string;
  readonly instance: string;
  readonly table: RoutingTableName;
  readonly localAs: number;
  readonly neighbors: ParsedBgpNeighbor[];
}

interface EstablishedSession {
  readonly local: ParsedBgpNeighbor;
  readonly remote: ParsedBgpNeighbor;
  readonly mySourceIp: string;
  readonly peerSourceIp: string;
}

interface BgpRouteCandidate {
  readonly prefix: string;
  readonly nextHop: string;
  readonly localPref: number;
  readonly metric: number;
  readonly asPath: readonly number[];
  readonly communities: readonly string[];
  readonly origin: 'I' | 'E' | '?';
  readonly learnedFromType: 'internal' | 'external';
  readonly peerIp: string;
  readonly outInterface?: string;
  readonly igpCost: number;
  readonly usable: boolean;
}

function firstKey(node: ConfigNode | undefined): string | undefined {
  return node ? getOrderedKeys(node)[0] : undefined;
}

function listKeys(node: ConfigNode | undefined): string[] {
  return node ? getOrderedKeys(node) : [];
}

function parseAsn(raw: string | undefined): number | undefined {
  if (!raw || !/^\d+$/.test(raw)) return undefined;
  const n = Number(raw);
  return n >= 1 && n <= 4294967295 ? n : undefined;
}

function parseBgpSpeakers(
  nodes: readonly DeviceNode[],
): Map<string, BgpSpeaker> {
  const speakers = new Map<string, BgpSpeaker>();

  const parseScope = (node: DeviceNode, instance: string, scopeNode: ConfigNode): void => {
    const bgpNode = getConfigNode(scopeNode, ['protocols', 'bgp']);
    if (!bgpNode) return;
    const groupRoot = bgpNode.children['group'];
    if (!groupRoot) return;

    const globalAs =
      parseAsn(firstKey(getConfigNode(scopeNode, ['routing-options', 'autonomous-system']))) ??
      parseAsn(firstKey(getConfigNode(node.config.active, ['routing-options', 'autonomous-system']))) ??
      0;

    const bgpLocalAs = parseAsn(firstKey(bgpNode.children['local-as'])) ?? globalAs;
    const bgpLocalAddr = firstKey(bgpNode.children['local-address']);
    const bgpImport = listKeys(bgpNode.children['import']);
    const bgpExport = listKeys(bgpNode.children['export']);
    const bgpShutdown = Boolean(bgpNode.children['shutdown']);
    const bgpMultihop = Boolean(bgpNode.children['multihop']);
    const bgpCluster = Boolean(bgpNode.children['cluster']);

    const key = `${node.id}|${instance}`;
    const table: RoutingTableName = instance === 'master' ? 'inet.0' : `${instance}.inet.0`;
    const neighbors: ParsedBgpNeighbor[] = [];

    for (const groupName of getOrderedKeys(groupRoot)) {
      const gNode = groupRoot.children[groupName]!;
      const gLocalAs = parseAsn(firstKey(gNode.children['local-as'])) ?? bgpLocalAs;
      const gPeerAs = parseAsn(firstKey(gNode.children['peer-as']));
      const gTypeRaw = firstKey(gNode.children['type']);
      const gLocalAddr = firstKey(gNode.children['local-address']) ?? bgpLocalAddr;
      const gImport = listKeys(gNode.children['import']).length > 0 ? listKeys(gNode.children['import']) : bgpImport;
      const gExport = listKeys(gNode.children['export']).length > 0 ? listKeys(gNode.children['export']) : bgpExport;
      const gShutdown = bgpShutdown || Boolean(gNode.children['shutdown']);
      const gMultihop = bgpMultihop || Boolean(gNode.children['multihop']);
      const gCluster = bgpCluster || Boolean(gNode.children['cluster']);

      const nbrRoot = gNode.children['neighbor'];
      if (!nbrRoot) continue;

      for (const peerIp of getOrderedKeys(nbrRoot)) {
        const nNode = nbrRoot.children[peerIp]!;
        const localAs = parseAsn(firstKey(nNode.children['local-as'])) ?? gLocalAs;
        const peerAs =
          parseAsn(firstKey(nNode.children['peer-as'])) ??
          gPeerAs ??
          (gTypeRaw === 'internal' ? localAs : 0);
        const type: 'internal' | 'external' =
          gTypeRaw === 'internal'
            ? 'internal'
            : gTypeRaw === 'external'
              ? 'external'
              : peerAs === localAs && localAs > 0
                ? 'internal'
                : 'external';
        const localAddress = firstKey(nNode.children['local-address']) ?? gLocalAddr;
        const importPolicies =
          listKeys(nNode.children['import']).length > 0 ? listKeys(nNode.children['import']) : gImport;
        const exportPolicies =
          listKeys(nNode.children['export']).length > 0 ? listKeys(nNode.children['export']) : gExport;

        neighbors.push({
          speakerKey: key,
          nodeId: node.id,
          instance,
          table,
          groupName,
          type,
          peerIp,
          localAs,
          peerAs,
          ...(localAddress ? { localAddress } : {}),
          multihop: gMultihop || Boolean(nNode.children['multihop']),
          isRouteReflector: gCluster || Boolean(nNode.children['cluster']),
          shutdown: gShutdown || Boolean(nNode.children['shutdown']),
          importPolicies,
          exportPolicies,
        });
      }
    }

    if (neighbors.length > 0) {
      speakers.set(key, {
        key,
        nodeId: node.id,
        instance,
        table,
        localAs: bgpLocalAs,
        neighbors,
      });
    }
  };

  for (const node of nodes) {
    if (node.role === 'host') continue;
    parseScope(node, 'master', node.config.active);

    const riRoot = node.config.active.children['routing-instances'];
    if (riRoot) {
      for (const riName of getOrderedKeys(riRoot)) {
        parseScope(node, riName, riRoot.children[riName]!);
      }
    }
  }

  return speakers;
}

function getLocalSourceIpForRoute(evalNode: NodeEvaluation, route: RouteEntry): string | undefined {
  if (!route.outInterface) return undefined;
  const iface = evalNode.interfaces[route.outInterface];
  const first = iface?.ipv4Addresses[0];
  return first ? parseIpv4Cidr(first)?.ipStr : undefined;
}

function ownerOfIp(
  ip: string,
  preliminaryNodes: Readonly<Record<string, NodeEvaluation>>,
): Array<{ nodeId: string; instance: string }> {
  const hits: Array<{ nodeId: string; instance: string }> = [];
  for (const evalNode of Object.values(preliminaryNodes)) {
    for (const iface of Object.values(evalNode.interfaces)) {
      if (!iface.linkUp) continue;
      for (const cidr of iface.ipv4Addresses) {
        if (parseIpv4Cidr(cidr)?.ipStr === ip) {
          hits.push({ nodeId: evalNode.nodeId, instance: iface.routingInstance ?? 'master' });
        }
      }
    }
  }
  return hits;
}

function originRank(o: 'I' | 'E' | '?'): number {
  return o === 'I' ? 0 : o === 'E' ? 1 : 2;
}

/**
 * Official Juniper BGP best-path selection comparison (< 0 means `a` is preferred over `b`).
 */
function compareBgpCandidates(a: BgpRouteCandidate, b: BgpRouteCandidate): number {
  if (a.localPref !== b.localPref) return b.localPref - a.localPref; // Higher Local-Pref wins
  if (a.asPath.length !== b.asPath.length) return a.asPath.length - b.asPath.length; // Shorter AS-Path wins
  if (originRank(a.origin) !== originRank(b.origin)) return originRank(a.origin) - originRank(b.origin);
  if (a.metric !== b.metric) return a.metric - b.metric; // Lower MED wins
  if (a.learnedFromType !== b.learnedFromType) return a.learnedFromType === 'external' ? -1 : 1; // eBGP > iBGP
  if (a.igpCost !== b.igpCost) return a.igpCost - b.igpCost; // Lower IGP cost wins
  return a.peerIp.localeCompare(b.peerIp); // Lowest Peer IP tie-breaker
}

function resolveNextHopInIgp(
  nextHop: string,
  baseRoutes: readonly RouteEntry[],
  table: RoutingTableName,
): { outInterface?: string; igpCost: number; usable: boolean } {
  const match = longestPrefixMatch(nextHop, baseRoutes, table);
  if (!match || match.discard || match.reject || match.protocol === 'Local') {
    return { igpCost: 999999, usable: false };
  }
  return {
    ...(match.outInterface ? { outInterface: match.outInterface } : {}),
    igpCost: match.metric ?? 0,
    usable: true,
  };
}

export function solveBgp(
  nodes: readonly DeviceNode[],
  preliminaryNodes: Readonly<Record<string, NodeEvaluation>>,
  baseRoutesByNode: ReadonlyMap<string, readonly RouteEntry[]>,
): BgpSolveResult {
  const peersByNode = new Map<string, BgpPeerState[]>();
  const adjRibInByNode = new Map<string, BgpAdjRoute[]>();
  const adjRibOutByNode = new Map<string, BgpAdjRoute[]>();
  const routesByNode = new Map<string, RouteEntry[]>();

  const speakers = parseBgpSpeakers(nodes);
  if (speakers.size === 0) {
    return { peersByNode, adjRibInByNode, adjRibOutByNode, routesByNode };
  }

  const deviceById = new Map(nodes.map((n) => [n.id, n]));
  const established: EstablishedSession[] = [];
  const peerStatusMap = new Map<string, BgpPeerState>();

  // Step 1: Evaluate BGP session FSM for every configured neighbor
  for (const speaker of speakers.values()) {
    const evalNode = preliminaryNodes[speaker.nodeId]!;
    const myBaseRoutes = baseRoutesByNode.get(speaker.nodeId) ?? evalNode.routes;

    for (const nbr of speaker.neighbors) {
      const peerKey = `${speaker.key}|${nbr.peerIp}`;
      if (nbr.shutdown) {
        peerStatusMap.set(peerKey, {
          instance: nbr.instance,
          groupName: nbr.groupName,
          type: nbr.type,
          peerIp: nbr.peerIp,
          peerAs: nbr.peerAs,
          localAs: nbr.localAs,
          ...(nbr.localAddress ? { localAddress: nbr.localAddress } : {}),
          state: 'Idle',
          receivedPrefixes: 0,
          activePrefixes: 0,
          advertisedPrefixes: 0,
          diagnostic: 'Administratively shut down',
        });
        continue;
      }

      if (nbr.localAs <= 0 || nbr.peerAs <= 0) {
        peerStatusMap.set(peerKey, {
          instance: nbr.instance,
          groupName: nbr.groupName,
          type: nbr.type,
          peerIp: nbr.peerIp,
          peerAs: nbr.peerAs,
          localAs: nbr.localAs,
          ...(nbr.localAddress ? { localAddress: nbr.localAddress } : {}),
          state: 'Idle',
          receivedPrefixes: 0,
          activePrefixes: 0,
          advertisedPrefixes: 0,
          diagnostic: 'Missing autonomous-system or peer-as',
        });
        continue;
      }

      const routeToPeer = longestPrefixMatch(nbr.peerIp, myBaseRoutes, nbr.table);
      if (!routeToPeer || routeToPeer.discard || routeToPeer.reject) {
        peerStatusMap.set(peerKey, {
          instance: nbr.instance,
          groupName: nbr.groupName,
          type: nbr.type,
          peerIp: nbr.peerIp,
          peerAs: nbr.peerAs,
          localAs: nbr.localAs,
          ...(nbr.localAddress ? { localAddress: nbr.localAddress } : {}),
          state: 'Active',
          receivedPrefixes: 0,
          activePrefixes: 0,
          advertisedPrefixes: 0,
          diagnostic: 'No route to peer',
        });
        continue;
      }

      if (nbr.type === 'external' && !nbr.multihop && routeToPeer.protocol !== 'Direct') {
        peerStatusMap.set(peerKey, {
          instance: nbr.instance,
          groupName: nbr.groupName,
          type: nbr.type,
          peerIp: nbr.peerIp,
          peerAs: nbr.peerAs,
          localAs: nbr.localAs,
          ...(nbr.localAddress ? { localAddress: nbr.localAddress } : {}),
          state: 'Active',
          receivedPrefixes: 0,
          activePrefixes: 0,
          advertisedPrefixes: 0,
          diagnostic: 'eBGP peer is not directly connected (multihop required)',
        });
        continue;
      }

      const mySourceIp = nbr.localAddress ?? getLocalSourceIpForRoute(evalNode, routeToPeer);
      if (!mySourceIp) {
        peerStatusMap.set(peerKey, {
          instance: nbr.instance,
          groupName: nbr.groupName,
          type: nbr.type,
          peerIp: nbr.peerIp,
          peerAs: nbr.peerAs,
          localAs: nbr.localAs,
          state: 'Idle',
          receivedPrefixes: 0,
          activePrefixes: 0,
          advertisedPrefixes: 0,
          diagnostic: 'Could not determine local-address',
        });
        continue;
      }

      // Find reciprocal peer speaker
      const owners = ownerOfIp(nbr.peerIp, preliminaryNodes);
      let matchedRemote: ParsedBgpNeighbor | undefined;
      let diagnostic = 'No reciprocal peer configuration';

      for (const owner of owners) {
        const remoteSpeaker = speakers.get(`${owner.nodeId}|${owner.instance}`);
        if (!remoteSpeaker) continue;
        const remoteNbr = remoteSpeaker.neighbors.find((rn) => rn.peerIp === mySourceIp);
        if (!remoteNbr) continue;
        if (remoteNbr.shutdown) {
          diagnostic = 'Remote peer is shut down';
          continue;
        }
        if (remoteNbr.localAs !== nbr.peerAs || remoteNbr.peerAs !== nbr.localAs) {
          diagnostic = `Peer AS mismatch (expected AS ${nbr.peerAs}, remote AS ${remoteNbr.localAs})`;
          continue;
        }
        const remoteBaseRoutes = baseRoutesByNode.get(owner.nodeId) ?? preliminaryNodes[owner.nodeId]!.routes;
        const reverseRoute = longestPrefixMatch(mySourceIp, remoteBaseRoutes, remoteNbr.table);
        if (!reverseRoute || (remoteNbr.type === 'external' && !remoteNbr.multihop && reverseRoute.protocol !== 'Direct')) {
          diagnostic = 'Remote peer cannot reach local-address (check multihop/routing)';
          continue;
        }
        matchedRemote = remoteNbr;
        break;
      }

      if (!matchedRemote) {
        peerStatusMap.set(peerKey, {
          instance: nbr.instance,
          groupName: nbr.groupName,
          type: nbr.type,
          peerIp: nbr.peerIp,
          peerAs: nbr.peerAs,
          localAs: nbr.localAs,
          localAddress: mySourceIp,
          state: 'Connect',
          receivedPrefixes: 0,
          activePrefixes: 0,
          advertisedPrefixes: 0,
          diagnostic,
        });
        continue;
      }

      established.push({
        local: nbr,
        remote: matchedRemote,
        mySourceIp,
        peerSourceIp: nbr.peerIp,
      });

      peerStatusMap.set(peerKey, {
        instance: nbr.instance,
        groupName: nbr.groupName,
        type: nbr.type,
        peerIp: nbr.peerIp,
        peerAs: nbr.peerAs,
        localAs: nbr.localAs,
        localAddress: mySourceIp,
        state: 'Established',
        receivedPrefixes: 0,
        activePrefixes: 0,
        advertisedPrefixes: 0,
      });
    }
  }

  // Step 2: Bounded fixed-point BGP route propagation & best-path convergence
  const bestBgpBySpeaker = new Map<string, Map<string, BgpRouteCandidate>>();
  for (const key of speakers.keys()) {
    bestBgpBySpeaker.set(key, new Map());
  }

  const maxRounds = Math.max(8, speakers.size + 2);
  let lastAdjIn = new Map<string, BgpAdjRoute[]>();
  let lastAdjOut = new Map<string, BgpAdjRoute[]>();

  for (let round = 0; round < maxRounds; round += 1) {
    const roundAdjIn = new Map<string, BgpRouteCandidate[]>();
    const roundAdjInDisplay = new Map<string, BgpAdjRoute[]>();
    const roundAdjOutDisplay = new Map<string, BgpAdjRoute[]>();

    for (const sess of established) {
      const senderDevice = deviceById.get(sess.local.nodeId);
      const receiverDevice = deviceById.get(sess.remote.nodeId);
      if (!senderDevice || !receiverDevice) continue;

      const senderBaseRoutes =
        baseRoutesByNode.get(sess.local.nodeId) ?? preliminaryNodes[sess.local.nodeId]!.routes;
      const receiverBaseRoutes =
        baseRoutesByNode.get(sess.remote.nodeId) ?? preliminaryNodes[sess.remote.nodeId]!.routes;

      // Build sender's candidate pool (IGP/Static/Direct + currently selected BGP best routes)
      const senderPool: Array<{ route: RouteEntry; bgpSource?: BgpRouteCandidate }> = [];
      for (const r of senderBaseRoutes) {
        if (
          r.active &&
          r.table === sess.local.table &&
          r.protocol !== 'BGP' &&
          (r.protocol !== 'Local' || r.outInterface === 'lo0')
        ) {
          senderPool.push({
            route: r.outInterface === 'lo0' && r.protocol === 'Local' ? { ...r, protocol: 'Direct' } : r,
          });
        }
      }
      for (const bgpCand of bestBgpBySpeaker.get(sess.local.speakerKey)?.values() ?? []) {
        if (!bgpCand.usable) continue;
        // iBGP split-horizon: do not re-advertise iBGP-learned route to another iBGP peer unless route-reflector
        if (
          sess.local.type === 'internal' &&
          bgpCand.learnedFromType === 'internal' &&
          !sess.local.isRouteReflector
        ) {
          continue;
        }
        senderPool.push({
          route: {
            table: sess.local.table,
            prefix: bgpCand.prefix,
            protocol: 'BGP',
            preference: 170,
            metric: bgpCand.metric,
            localPref: bgpCand.localPref,
            asPath: bgpCand.asPath,
            communities: bgpCand.communities,
            origin: bgpCand.origin,
            nextHop: bgpCand.nextHop,
            peerIp: bgpCand.peerIp,
            active: true,
          },
          bgpSource: bgpCand,
        });
      }

      const outList = roundAdjOutDisplay.get(sess.local.nodeId) ?? [];
      const inListDisplay = roundAdjInDisplay.get(sess.remote.nodeId) ?? [];
      const inCandidates = roundAdjIn.get(sess.remote.speakerKey) ?? [];

      for (const item of senderPool) {
        // Default Junos BGP export policy: re-advertise active BGP routes by default; non-BGP routes require explicit export policy
        const defaultExport: 'accept' | 'reject' = item.bgpSource ? 'accept' : 'reject';
        const expEval =
          sess.local.exportPolicies.length > 0
            ? evaluatePolicyChain(senderDevice.config.active, sess.local.exportPolicies, item.route, defaultExport)
            : { action: defaultExport };
        if (expEval.action !== 'accept') continue;

        const m = expEval.mutations;
        let asPath = [...(item.bgpSource?.asPath ?? [])];
        if (m?.asPathPrepend) {
          asPath = [...m.asPathPrepend, ...asPath];
        }
        if (sess.local.type === 'external') {
          asPath = [sess.local.localAs, ...asPath];
        }

        let communities = [...(item.bgpSource?.communities ?? [])];
        if (m?.communitiesSet) communities = [...m.communitiesSet];
        if (m?.communitiesAdd) communities = [...new Set([...communities, ...m.communitiesAdd])];
        if (m?.communitiesDelete) {
          const del = new Set(m.communitiesDelete);
          communities = communities.filter((c) => !del.has(c));
        }

        const nextHop =
          m?.nextHopOverride ??
          (m?.nextHopSelf || sess.local.type === 'external' || !item.bgpSource
            ? sess.mySourceIp
            : item.bgpSource.nextHop);
        const localPref = m?.localPref ?? item.bgpSource?.localPref ?? 100;
        const metric = m?.metric ?? item.bgpSource?.metric ?? 0;
        const origin: 'I' | 'E' | '?' = item.bgpSource?.origin ?? (item.route.protocol === 'Direct' ? 'I' : '?');

        outList.push({
          instance: sess.local.instance,
          peerIp: sess.peerSourceIp,
          prefix: item.route.prefix,
          nextHop,
          localPref,
          metric,
          asPath,
          communities,
          origin,
        });

        // Receiver-side AS-path loop check!
        if (asPath.includes(sess.remote.localAs)) {
          continue;
        }

        // Receiver-side import policy evaluation (default accept)
        const inboundRoute: RouteEntry = {
          table: sess.remote.table,
          prefix: item.route.prefix,
          protocol: 'BGP',
          preference: 170,
          metric,
          localPref,
          asPath,
          communities,
          origin,
          nextHop,
          peerIp: sess.mySourceIp,
          active: false,
        };
        const impEval =
          sess.remote.importPolicies.length > 0
            ? evaluatePolicyChain(receiverDevice.config.active, sess.remote.importPolicies, inboundRoute, 'accept')
            : { action: 'accept' as const };
        if (impEval.action !== 'accept') continue;

        const im = impEval.mutations;
        const finalLp = im?.localPref ?? (sess.remote.type === 'external' ? 100 : localPref);
        const finalMetric = im?.metric ?? metric;
        let finalComms = [...communities];
        if (im?.communitiesSet) finalComms = [...im.communitiesSet];
        if (im?.communitiesAdd) finalComms = [...new Set([...finalComms, ...im.communitiesAdd])];
        if (im?.communitiesDelete) {
          const del = new Set(im.communitiesDelete);
          finalComms = finalComms.filter((c) => !del.has(c));
        }
        const finalNextHop = im?.nextHopOverride ?? nextHop;
        const nhResolution = resolveNextHopInIgp(finalNextHop, receiverBaseRoutes, sess.remote.table);

        inListDisplay.push({
          instance: sess.remote.instance,
          peerIp: sess.mySourceIp,
          prefix: item.route.prefix,
          nextHop: finalNextHop,
          localPref: finalLp,
          metric: finalMetric,
          asPath,
          communities: finalComms,
          origin,
        });

        inCandidates.push({
          prefix: item.route.prefix,
          nextHop: finalNextHop,
          localPref: finalLp,
          metric: finalMetric,
          asPath,
          communities: finalComms,
          origin,
          learnedFromType: sess.remote.type,
          peerIp: sess.mySourceIp,
          ...(nhResolution.outInterface ? { outInterface: nhResolution.outInterface } : {}),
          igpCost: nhResolution.igpCost,
          usable: nhResolution.usable,
        });
      }

      roundAdjOutDisplay.set(sess.local.nodeId, outList);
      roundAdjInDisplay.set(sess.remote.nodeId, inListDisplay);
      roundAdjIn.set(sess.remote.speakerKey, inCandidates);
    }

    // Recompute best path per prefix per speaker & check fixed-point convergence
    let changed = false;
    for (const speakerKey of speakers.keys()) {
      const cands = roundAdjIn.get(speakerKey) ?? [];
      const grouped = new Map<string, BgpRouteCandidate[]>();
      for (const c of cands) {
        if (!c.usable) continue;
        const list = grouped.get(c.prefix) ?? [];
        list.push(c);
        grouped.set(c.prefix, list);
      }

      const nextBest = new Map<string, BgpRouteCandidate>();
      for (const [prefix, list] of grouped.entries()) {
        list.sort(compareBgpCandidates);
        nextBest.set(prefix, list[0]!);
      }

      const prevBest = bestBgpBySpeaker.get(speakerKey)!;
      if (nextBest.size !== prevBest.size) {
        changed = true;
      } else {
        for (const [prefix, cand] of nextBest.entries()) {
          const p = prevBest.get(prefix);
          if (
            !p ||
            p.nextHop !== cand.nextHop ||
            p.localPref !== cand.localPref ||
            p.metric !== cand.metric ||
            p.asPath.join(',') !== cand.asPath.join(',')
          ) {
            changed = true;
            break;
          }
        }
      }
      bestBgpBySpeaker.set(speakerKey, nextBest);
    }

    lastAdjIn = roundAdjInDisplay;
    lastAdjOut = roundAdjOutDisplay;
    if (!changed) break;
  }

  // Step 3: Populate final BGP routes, Adj-RIBs, and peer prefix counters
  for (const speaker of speakers.values()) {
    const bestMap = bestBgpBySpeaker.get(speaker.key)!;
    const nodeRoutes = routesByNode.get(speaker.nodeId) ?? [];

    for (const cand of bestMap.values()) {
      nodeRoutes.push({
        table: speaker.table,
        ...(speaker.instance !== 'master' ? { instance: speaker.instance } : {}),
        prefix: cand.prefix,
        protocol: 'BGP',
        preference: 170,
        metric: cand.metric,
        localPref: cand.localPref,
        asPath: cand.asPath,
        communities: cand.communities,
        origin: cand.origin,
        nextHop: cand.nextHop,
        ...(cand.outInterface ? { outInterface: cand.outInterface } : {}),
        peerIp: cand.peerIp,
        active: false,
      });
    }
    routesByNode.set(speaker.nodeId, nodeRoutes);

    const nodePeers = peersByNode.get(speaker.nodeId) ?? [];
    const nodeIn = lastAdjIn.get(speaker.nodeId) ?? [];
    const nodeOut = lastAdjOut.get(speaker.nodeId) ?? [];

    for (const nbr of speaker.neighbors) {
      const peerKey = `${speaker.key}|${nbr.peerIp}`;
      const baseStatus = peerStatusMap.get(peerKey)!;
      const rxCount = nodeIn.filter((r) => r.instance === nbr.instance && r.peerIp === nbr.peerIp).length;
      const txCount = nodeOut.filter((r) => r.instance === nbr.instance && r.peerIp === nbr.peerIp).length;
      const actCount = [...bestMap.values()].filter((c) => c.peerIp === nbr.peerIp).length;

      nodePeers.push({
        ...baseStatus,
        receivedPrefixes: rxCount,
        activePrefixes: actCount,
        advertisedPrefixes: txCount,
      });
    }

    peersByNode.set(speaker.nodeId, nodePeers);
    if (nodeIn.length > 0) adjRibInByNode.set(speaker.nodeId, nodeIn);
    if (nodeOut.length > 0) adjRibOutByNode.set(speaker.nodeId, nodeOut);
  }

  return { peersByNode, adjRibInByNode, adjRibOutByNode, routesByNode };
}
