import { getConfigNode, getOrderedKeys, resolveEffectiveConfig } from './configTree.ts';
import { canonicalizeCidr, cidrContainsCidr, ipInCidr, prefixLengthOf } from './ipMath.ts';
import type {
  ConfigNode,
  DeviceNode,
  FirewallCounter,
  RouteEntry,
} from './types.ts';

export interface RoutePolicyMutations {
  readonly localPref?: number;
  readonly metric?: number;
  readonly preference?: number;
  readonly asPathPrepend?: readonly number[];
  readonly nextHopSelf?: boolean;
  readonly nextHopOverride?: string;
  readonly communitiesAdd?: readonly string[];
  readonly communitiesSet?: readonly string[];
  readonly communitiesDelete?: readonly string[];
}

export interface PolicyEvalResult {
  readonly action: 'accept' | 'reject';
  readonly matchedTerm?: string;
  readonly mutations?: RoutePolicyMutations;
}

export interface PacketMatchInput {
  readonly sourceIp: string;
  readonly destinationIp: string;
  readonly protocol: 'icmp' | 'icmpv6' | 'tcp' | 'udp' | 'ospf' | 'gre';
  readonly srcPort?: number;
  readonly dstPort?: number;
  readonly icmpType?: string;
  readonly tcpEstablished?: boolean;
}

export interface FirewallEvalResult {
  readonly action: 'accept' | 'discard' | 'reject';
  readonly matchedTerm?: string;
  readonly counterName?: string;
  readonly logged: boolean;
  readonly implicitDiscard: boolean;
}

const WELL_KNOWN_PORTS: Readonly<Record<string, number>> = {
  ssh: 22,
  telnet: 23,
  dns: 53,
  http: 80,
  ntp: 123,
  snmp: 161,
  bgp: 179,
  https: 443,
  syslog: 514,
  ldp: 646,
};

export function resolvePortNumber(token: string): number | undefined {
  const lower = token.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(WELL_KNOWN_PORTS, lower)) {
    return WELL_KNOWN_PORTS[lower];
  }
  if (/^\d+$/.test(token)) {
    const n = Number(token);
    if (n >= 1 && n <= 65535) return n;
  }
  return undefined;
}

function getPrefixListEntries(effectiveTree: ConfigNode, listName: string): string[] {
  const listNode = getConfigNode(effectiveTree, ['policy-options', 'prefix-list', listName]);
  return listNode ? getOrderedKeys(listNode) : [];
}

function getCommunityMembers(effectiveTree: ConfigNode, commName: string): string[] {
  const mNode = getConfigNode(effectiveTree, ['policy-options', 'community', commName, 'members']);
  return mNode ? getOrderedKeys(mNode) : [];
}

function matchPrefixRule(
  filterPrefix: string,
  routeCanonical: string,
  mode: string,
  uptoMaxLen?: number,
): boolean {
  const filterCanonical = canonicalizeCidr(filterPrefix);
  const fLen = prefixLengthOf(filterCanonical);
  const rLen = prefixLengthOf(routeCanonical);

  if (mode === 'orlonger') {
    return cidrContainsCidr(filterCanonical, routeCanonical);
  }
  if (mode === 'longer') {
    return rLen > fLen && cidrContainsCidr(filterCanonical, routeCanonical);
  }
  if (mode === 'upto' && uptoMaxLen !== undefined) {
    return rLen >= fLen && rLen <= uptoMaxLen && cidrContainsCidr(filterCanonical, routeCanonical);
  }
  return filterCanonical === routeCanonical;
}

function matchRouteTermFrom(
  effectiveTree: ConfigNode,
  fromNode: ConfigNode | undefined,
  route: RouteEntry,
): boolean {
  if (!fromNode) return true;

  const protoNode = fromNode.children['protocol'];
  if (protoNode) {
    const protos = getOrderedKeys(protoNode).map((p) => p.toLowerCase());
    if (protos.length > 0 && !protos.includes(route.protocol.toLowerCase())) {
      return false;
    }
  }

  const routeCanonical = canonicalizeCidr(route.prefix);

  const rfNode = fromNode.children['route-filter'];
  if (rfNode) {
    const prefixes = getOrderedKeys(rfNode);
    if (prefixes.length > 0) {
      const matchedAny = prefixes.some((prefix) => {
        const pNode = rfNode.children[prefix]!;
        const matchTypes = getOrderedKeys(pNode);
        const mode = matchTypes[0] ?? 'exact';
        let uptoMax: number | undefined;
        if (mode === 'upto') {
          const rawLen = getOrderedKeys(pNode.children['upto']!)[0];
          if (rawLen) {
            const parsed = Number(rawLen.replace(/^\//, ''));
            if (Number.isInteger(parsed)) uptoMax = parsed;
          }
        }
        return matchPrefixRule(prefix, routeCanonical, mode, uptoMax);
      });
      if (!matchedAny) return false;
    }
  }

  const plNode = fromNode.children['prefix-list'];
  if (plNode) {
    const listNames = getOrderedKeys(plNode);
    if (listNames.length > 0) {
      const matchedAny = listNames.some((listName) =>
        getPrefixListEntries(effectiveTree, listName).some(
          (entry) => canonicalizeCidr(entry) === routeCanonical,
        ),
      );
      if (!matchedAny) return false;
    }
  }

  const plfNode = fromNode.children['prefix-list-filter'];
  if (plfNode) {
    const listNames = getOrderedKeys(plfNode);
    if (listNames.length > 0) {
      const matchedAny = listNames.some((listName) => {
        const mode = getOrderedKeys(plfNode.children[listName]!)[0] ?? 'exact';
        return getPrefixListEntries(effectiveTree, listName).some((entry) =>
          matchPrefixRule(entry, routeCanonical, mode),
        );
      });
      if (!matchedAny) return false;
    }
  }

  const asPathNode = fromNode.children['as-path'];
  if (asPathNode) {
    const asPathStr = (route.asPath ?? []).join(' ');
    const names = getOrderedKeys(asPathNode);
    const matchedAny = names.some((name) => {
      const regexNode = getConfigNode(effectiveTree, ['policy-options', 'as-path', name]);
      const pattern = regexNode ? getOrderedKeys(regexNode)[0] : undefined;
      if (!pattern) return false;
      try {
        return new RegExp(pattern).test(asPathStr);
      } catch {
        return asPathStr.includes(pattern);
      }
    });
    if (names.length > 0 && !matchedAny) return false;
  }

  const commNode = fromNode.children['community'];
  if (commNode) {
    const routeComms = route.communities ?? [];
    const names = getOrderedKeys(commNode);
    const matchedAny = names.some((name) => {
      const members = getCommunityMembers(effectiveTree, name);
      return members.some((m) => routeComms.includes(m));
    });
    if (names.length > 0 && !matchedAny) return false;
  }

  const nbrNode = fromNode.children['neighbor'];
  if (nbrNode) {
    const neighbors = getOrderedKeys(nbrNode);
    if (neighbors.length > 0 && (!route.peerIp || !neighbors.includes(route.peerIp))) {
      return false;
    }
  }

  return true;
}

function extractMutations(
  effectiveTree: ConfigNode,
  thenNode: ConfigNode | undefined,
  prev: RoutePolicyMutations,
): RoutePolicyMutations {
  if (!thenNode) return prev;
  let next: RoutePolicyMutations = { ...prev };

  const lp = thenNode.children['local-preference']
    ? getOrderedKeys(thenNode.children['local-preference']!)[0]
    : undefined;
  if (lp && /^\d+$/.test(lp)) next = { ...next, localPref: Number(lp) };

  const met = thenNode.children['metric']
    ? getOrderedKeys(thenNode.children['metric']!)[0]
    : undefined;
  if (met && /^\d+$/.test(met)) next = { ...next, metric: Number(met) };

  const pref = thenNode.children['preference']
    ? getOrderedKeys(thenNode.children['preference']!)[0]
    : undefined;
  if (pref && /^\d+$/.test(pref)) next = { ...next, preference: Number(pref) };

  const prepend = thenNode.children['as-path-prepend']
    ? getOrderedKeys(thenNode.children['as-path-prepend']!)[0]
    : undefined;
  if (prepend) {
    const parsed = prepend
      .split(/\s+/)
      .map((t) => Number(t))
      .filter((n) => Number.isInteger(n) && n > 0);
    if (parsed.length > 0) {
      next = { ...next, asPathPrepend: [...(next.asPathPrepend ?? []), ...parsed] };
    }
  }

  const nh = thenNode.children['next-hop']
    ? getOrderedKeys(thenNode.children['next-hop']!)[0]
    : undefined;
  if (nh === 'self') {
    next = { ...next, nextHopSelf: true };
  } else if (nh) {
    next = { ...next, nextHopOverride: nh };
  }

  const comm = thenNode.children['community'];
  if (comm) {
    const addNames = comm.children['add'] ? getOrderedKeys(comm.children['add']!) : [];
    const setNames = comm.children['set'] ? getOrderedKeys(comm.children['set']!) : [];
    const delNames = comm.children['delete'] ? getOrderedKeys(comm.children['delete']!) : [];
    if (addNames.length > 0) {
      const vals = addNames.flatMap((n) => getCommunityMembers(effectiveTree, n));
      if (vals.length > 0) {
        next = { ...next, communitiesAdd: [...(next.communitiesAdd ?? []), ...vals] };
      }
    }
    if (setNames.length > 0) {
      const vals = setNames.flatMap((n) => getCommunityMembers(effectiveTree, n));
      if (vals.length > 0) {
        next = { ...next, communitiesSet: vals };
      }
    }
    if (delNames.length > 0) {
      const vals = delNames.flatMap((n) => getCommunityMembers(effectiveTree, n));
      if (vals.length > 0) {
        next = { ...next, communitiesDelete: [...(next.communitiesDelete ?? []), ...vals] };
      }
    }
  }

  return next;
}

function hasMutations(m: RoutePolicyMutations): boolean {
  return Object.keys(m).length > 0;
}

export function evaluateRoutingPolicy(
  configTree: ConfigNode,
  policyName: string,
  route: RouteEntry,
  defaultAction: 'accept' | 'reject' = 'accept',
): PolicyEvalResult {
  const effectiveTree = resolveEffectiveConfig(configTree);
  const policyNode = getConfigNode(effectiveTree, ['policy-options', 'policy-statement', policyName]);
  if (!policyNode) {
    return { action: defaultAction };
  }

  let mutations: RoutePolicyMutations = {};
  const termContainer = policyNode.children['term'];
  if (termContainer) {
    for (const termName of getOrderedKeys(termContainer)) {
      const termNode = termContainer.children[termName]!;
      if (!matchRouteTermFrom(effectiveTree, termNode.children['from'], route)) {
        continue;
      }
      const thenNode = termNode.children['then'];
      mutations = extractMutations(effectiveTree, thenNode, mutations);
      if (thenNode?.children['next']?.children['term']) {
        continue;
      }
      if (thenNode?.children['next']?.children['policy']) {
        return {
          action: defaultAction,
          matchedTerm: termName,
          ...(hasMutations(mutations) ? { mutations } : {}),
        };
      }
      if (thenNode?.children['reject']) {
        return {
          action: 'reject',
          matchedTerm: termName,
          ...(hasMutations(mutations) ? { mutations } : {}),
        };
      }
      if (thenNode?.children['accept']) {
        return {
          action: 'accept',
          matchedTerm: termName,
          ...(hasMutations(mutations) ? { mutations } : {}),
        };
      }
    }
  }

  // Single-term policy without explicit `term` block (`from` + `then` directly under policy-statement)
  if (
    !termContainer &&
    policyNode.children['from'] &&
    !matchRouteTermFrom(effectiveTree, policyNode.children['from'], route)
  ) {
    return { action: defaultAction, ...(hasMutations(mutations) ? { mutations } : {}) };
  }

  const defaultThen = policyNode.children['then'];
  mutations = extractMutations(effectiveTree, defaultThen, mutations);
  if (defaultThen?.children['reject']) {
    return { action: 'reject', ...(hasMutations(mutations) ? { mutations } : {}) };
  }
  if (defaultThen?.children['accept']) {
    return { action: 'accept', ...(hasMutations(mutations) ? { mutations } : {}) };
  }
  return { action: defaultAction, ...(hasMutations(mutations) ? { mutations } : {}) };
}

export function evaluatePolicyChain(
  configTree: ConfigNode,
  policyNames: readonly string[],
  route: RouteEntry,
  defaultAction: 'accept' | 'reject' = 'accept',
): PolicyEvalResult {
  let mergedMutations: RoutePolicyMutations = {};
  for (const name of policyNames) {
    const effectiveTree = resolveEffectiveConfig(configTree);
    const pNode = getConfigNode(effectiveTree, ['policy-options', 'policy-statement', name]);
    if (!pNode) continue;

    let decided: 'accept' | 'reject' | 'next' = 'next';
    let matchedTerm: string | undefined;

    const termContainer = pNode.children['term'];
    if (termContainer) {
      for (const termName of getOrderedKeys(termContainer)) {
        const termNode = termContainer.children[termName]!;
        if (!matchRouteTermFrom(effectiveTree, termNode.children['from'], route)) continue;
        const thenNode = termNode.children['then'];
        mergedMutations = extractMutations(effectiveTree, thenNode, mergedMutations);
        if (thenNode?.children['next']?.children['term']) continue;
        if (thenNode?.children['next']?.children['policy']) {
          decided = 'next';
          break;
        }
        if (thenNode?.children['reject']) {
          decided = 'reject';
          matchedTerm = termName;
          break;
        }
        if (thenNode?.children['accept']) {
          decided = 'accept';
          matchedTerm = termName;
          break;
        }
      }
    }

    if (decided === 'next') {
      const fromMatches =
        termContainer || !pNode.children['from']
          ? true
          : matchRouteTermFrom(effectiveTree, pNode.children['from'], route);
      if (fromMatches && pNode.children['then']) {
        mergedMutations = extractMutations(effectiveTree, pNode.children['then'], mergedMutations);
        if (pNode.children['then']!.children['reject']) decided = 'reject';
        else if (pNode.children['then']!.children['accept']) decided = 'accept';
      }
    }

    if (decided === 'accept' || decided === 'reject') {
      return {
        action: decided,
        ...(matchedTerm ? { matchedTerm } : {}),
        ...(hasMutations(mergedMutations) ? { mutations: mergedMutations } : {}),
      };
    }
  }

  return {
    action: defaultAction,
    ...(hasMutations(mergedMutations) ? { mutations: mergedMutations } : {}),
  };
}

export function createForwardingTableRouteFilter(): (node: DeviceNode, route: RouteEntry) => boolean {
  return (node: DeviceNode, route: RouteEntry): boolean => {
    if (node.role === 'host') return true;
    const exportNode =
      node.config.active.children['routing-options']?.children['forwarding-table']?.children[
        'export'
      ];
    if (!exportNode) return true;
    const policies = getOrderedKeys(exportNode);
    if (policies.length === 0) return true;

    for (const policyName of policies) {
      const res = evaluateRoutingPolicy(node.config.active, policyName, route);
      if (res.action === 'reject') return false;
    }
    return true;
  };
}

function matchFirewallTermFrom(
  effectiveTree: ConfigNode,
  fromNode: ConfigNode | undefined,
  packet: PacketMatchInput,
): boolean {
  if (!fromNode) return true;

  const srcNode = fromNode.children['source-address'];
  if (srcNode) {
    const cidrs = getOrderedKeys(srcNode);
    if (cidrs.length > 0 && !cidrs.some((c) => ipInCidr(packet.sourceIp, c))) {
      return false;
    }
  }

  const dstNode = fromNode.children['destination-address'];
  if (dstNode) {
    const cidrs = getOrderedKeys(dstNode);
    if (cidrs.length > 0 && !cidrs.some((c) => ipInCidr(packet.destinationIp, c))) {
      return false;
    }
  }

  const srcPl = fromNode.children['source-prefix-list'];
  if (srcPl) {
    const lists = getOrderedKeys(srcPl);
    const matched = lists.some((name) =>
      getPrefixListEntries(effectiveTree, name).some((c) => ipInCidr(packet.sourceIp, c)),
    );
    if (lists.length > 0 && !matched) return false;
  }

  const dstPl = fromNode.children['destination-prefix-list'];
  if (dstPl) {
    const lists = getOrderedKeys(dstPl);
    const matched = lists.some((name) =>
      getPrefixListEntries(effectiveTree, name).some((c) => ipInCidr(packet.destinationIp, c)),
    );
    if (lists.length > 0 && !matched) return false;
  }

  const protoNode = fromNode.children['protocol'];
  if (protoNode) {
    const protos = getOrderedKeys(protoNode).map((p) => p.toLowerCase());
    if (protos.length > 0 && !protos.includes(packet.protocol.toLowerCase())) {
      return false;
    }
  }

  const dstPortNode = fromNode.children['destination-port'];
  if (dstPortNode) {
    const ports = getOrderedKeys(dstPortNode)
      .map(resolvePortNumber)
      .filter((p): p is number => p !== undefined);
    if (ports.length > 0 && (packet.dstPort === undefined || !ports.includes(packet.dstPort))) {
      return false;
    }
  }

  const srcPortNode = fromNode.children['source-port'];
  if (srcPortNode) {
    const ports = getOrderedKeys(srcPortNode)
      .map(resolvePortNumber)
      .filter((p): p is number => p !== undefined);
    if (ports.length > 0 && (packet.srcPort === undefined || !ports.includes(packet.srcPort))) {
      return false;
    }
  }

  const anyPortNode = fromNode.children['port'];
  if (anyPortNode) {
    const ports = getOrderedKeys(anyPortNode)
      .map(resolvePortNumber)
      .filter((p): p is number => p !== undefined);
    const hit =
      (packet.srcPort !== undefined && ports.includes(packet.srcPort)) ||
      (packet.dstPort !== undefined && ports.includes(packet.dstPort));
    if (ports.length > 0 && !hit) return false;
  }

  const icmpTypeNode = fromNode.children['icmp-type'];
  if (icmpTypeNode) {
    const types = getOrderedKeys(icmpTypeNode).map((t) => t.toLowerCase());
    const pktType = (packet.icmpType ?? 'echo-request').toLowerCase();
    if (types.length > 0 && (packet.protocol !== 'icmp' || !types.includes(pktType))) {
      return false;
    }
  }

  if (fromNode.children['tcp-established']) {
    if (packet.protocol !== 'tcp' || !packet.tcpEstablished) {
      return false;
    }
  }

  return true;
}

export function evaluateFirewallFilter(
  configTree: ConfigNode,
  family: 'inet' | 'inet6' | 'ethernet-switching',
  filterName: string,
  packet: PacketMatchInput,
): FirewallEvalResult {
  const effectiveTree = resolveEffectiveConfig(configTree);
  const filterNode = getConfigNode(effectiveTree, ['firewall', 'family', family, 'filter', filterName]);
  if (!filterNode) {
    return { action: 'accept', logged: false, implicitDiscard: false };
  }

  const termContainer = filterNode.children['term'];
  if (termContainer) {
    let lastCounter: string | undefined;
    let anyLogged = false;

    for (const termName of getOrderedKeys(termContainer)) {
      const termNode = termContainer.children[termName]!;
      if (!matchFirewallTermFrom(effectiveTree, termNode.children['from'], packet)) {
        continue;
      }

      const thenNode = termNode.children['then'];
      const countNode = thenNode?.children['count'];
      const counterName: string | undefined = countNode ? getOrderedKeys(countNode)[0] : lastCounter;
      const logged: boolean = Boolean(thenNode?.children['log'] || thenNode?.children['syslog']) || anyLogged;

      if (thenNode?.children['next']?.children['term']) {
        lastCounter = counterName;
        anyLogged = logged;
        continue;
      }

      let action: 'accept' | 'discard' | 'reject' = 'accept';
      if (thenNode?.children['discard']) {
        action = 'discard';
      } else if (thenNode?.children['reject']) {
        action = 'reject';
      } else if (thenNode?.children['accept']) {
        action = 'accept';
      }

      return {
        action,
        matchedTerm: termName,
        ...(counterName ? { counterName } : {}),
        logged,
        implicitDiscard: false,
      };
    }
  }

  // Authentic Junos stateless firewall filter implicit final discard
  return {
    action: 'discard',
    logged: false,
    implicitDiscard: true,
  };
}

export function incrementFirewallCounter(
  counters: readonly FirewallCounter[],
  family: 'inet' | 'inet6',
  filterName: string,
  counterName: string,
  packetCount = 1,
  bytesPerPacket = 84,
): FirewallCounter[] {
  let updated = false;
  const next = counters.map((c) => {
    if (c.family === family && c.filterName === filterName && c.counterName === counterName) {
      updated = true;
      return {
        ...c,
        packets: c.packets + packetCount,
        bytes: c.bytes + packetCount * bytesPerPacket,
      };
    }
    return c;
  });

  if (!updated) {
    next.push({
      family,
      filterName,
      counterName,
      packets: packetCount,
      bytes: packetCount * bytesPerPacket,
    });
  }
  return next;
}
