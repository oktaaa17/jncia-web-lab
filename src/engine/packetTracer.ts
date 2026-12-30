import { switchPortAllowsVlan } from './evaluator.ts';
import { isPortBlockedByStp, resolveTaggedPeerInterfaces } from './l2Solver.ts';
import {
  detectIpFamily,
  formatIpv4,
  formatIpv6,
  longestPrefixMatch,
  parseIpv4,
  parseIpv4Cidr,
  parseIpv6,
  parseIpv6Cidr,
} from './ipMath.ts';
import { evaluateFirewallFilter } from './policyEngine.ts';
import type {
  DeviceNode,
  EvaluationResult,
  InterfaceState,
  LabDocument,
  NodeEvaluation,
  RouteEntry,
  RoutingTableName,
  TraceResult,
  TraceStep,
} from './types.ts';

export interface FirewallHitEvent {
  readonly nodeId: string;
  readonly family: 'inet' | 'inet6';
  readonly filterName: string;
  readonly counterName?: string;
  readonly termName?: string;
  readonly logged: boolean;
  readonly action: 'accept' | 'discard' | 'reject';
  readonly sourceIp: string;
  readonly destinationIp: string;
  readonly protocol: 'icmp' | 'tcp' | 'udp';
}

export interface TracePacketRequest {
  readonly sourceNodeId: string;
  readonly destinationIp: string;
  readonly sourceIp?: string;
  readonly protocol?: 'icmp' | 'tcp' | 'udp';
  readonly srcPort?: number;
  readonly dstPort?: number;
  readonly routingInstance?: string;
  readonly packetSizeBytes?: number;
  readonly doNotFragment?: boolean;
  readonly initialTtl?: number;
  readonly checkReturnPath?: boolean;
  readonly maxHops?: number;
}

export interface TracePacketCallbacks {
  readonly onFirewallHit?: (event: FirewallHitEvent) => void;
}

interface SwitchTransitHop {
  readonly switchNodeId: string;
  readonly switchName: string;
  readonly ingressIf: string;
  readonly egressIf: string;
  readonly vlanId: number;
}

interface L2LookupMatch {
  readonly targetNodeId: string;
  readonly targetIfName: string;
  readonly transitSwitches: readonly SwitchTransitHop[];
}

function canonicalIp(ip: string, family: 'inet' | 'inet6'): string {
  if (family === 'inet') {
    const parsed = parseIpv4(ip);
    return parsed !== null ? formatIpv4(parsed) : ip;
  }
  const parsed = parseIpv6(ip);
  return parsed !== null ? formatIpv6(parsed) : ip;
}

function interfaceHasIp(iface: InterfaceState, targetIp: string, family: 'inet' | 'inet6'): boolean {
  const list = family === 'inet' ? iface.ipv4Addresses : iface.ipv6Addresses;
  for (const cidr of list) {
    if (family === 'inet') {
      const p = parseIpv4Cidr(cidr);
      if (p && p.ipStr === targetIp) return true;
    } else {
      const p = parseIpv6Cidr(cidr);
      if (p && p.ipStr === targetIp) return true;
    }
  }
  return false;
}

function routingTableFor(family: 'inet' | 'inet6', instance?: string): RoutingTableName {
  const base = family === 'inet' ? 'inet.0' : 'inet6.0';
  return instance && instance !== 'master' ? `${instance}.${base}` : base;
}

function nodeOwnsIp(
  nodeEval: NodeEvaluation,
  targetIp: string,
  family: 'inet' | 'inet6',
  instance?: string,
): string | undefined {
  for (const iface of Object.values(nodeEval.interfaces)) {
    if (!iface.linkUp) continue;
    if (instance !== undefined && (iface.routingInstance ?? 'master') !== instance) continue;
    if (interfaceHasIp(iface, targetIp, family)) {
      return iface.name;
    }
  }
  return undefined;
}

function resolveImmediateNextHop(
  curEval: NodeEvaluation,
  route: RouteEntry,
  table: RoutingTableName,
): { nextHop?: string; outInterface?: string } {
  let nh = route.nextHop;
  let outIf = route.outInterface;
  for (let depth = 0; depth < 4; depth += 1) {
    if (!nh) return { ...(outIf ? { outInterface: outIf } : {}) };
    const parent = longestPrefixMatch(nh, curEval.routes, table);
    if (!parent || parent.protocol === 'Direct') {
      return { nextHop: nh, ...(outIf ?? parent?.outInterface ? { outInterface: outIf ?? parent?.outInterface } : {}) };
    }
    if (parent.nextHop && parent.nextHop !== nh) {
      nh = parent.nextHop;
      outIf = parent.outInterface ?? outIf;
      continue;
    }
    break;
  }
  return { ...(nh ? { nextHop: nh } : {}), ...(outIf ? { outInterface: outIf } : {}) };
}

function firstIpOnInterface(iface: InterfaceState, family: 'inet' | 'inet6'): string | undefined {
  const list = family === 'inet' ? iface.ipv4Addresses : iface.ipv6Addresses;
  const first = list[0];
  if (!first) return undefined;
  if (family === 'inet') {
    return parseIpv4Cidr(first)?.ipStr;
  }
  return parseIpv6Cidr(first)?.ipStr;
}

function pickSourceIp(
  nodeEval: NodeEvaluation,
  destinationIp: string,
  family: 'inet' | 'inet6',
  requestedSourceIp?: string,
  routingInstance?: string,
): string | undefined {
  const inst = routingInstance ?? 'master';
  if (requestedSourceIp) {
    const canon = canonicalIp(requestedSourceIp, family);
    return nodeOwnsIp(nodeEval, canon, family, routingInstance ? inst : undefined) ? canon : undefined;
  }

  const table = routingTableFor(family, routingInstance);
  const route = longestPrefixMatch(destinationIp, nodeEval.routes, table);
  if (route?.outInterface) {
    const outIf = nodeEval.interfaces[route.outInterface];
    const ip = outIf ? firstIpOnInterface(outIf, family) : undefined;
    if (ip) return ip;
  }

  for (const iface of Object.values(nodeEval.interfaces)) {
    if (!iface.linkUp) continue;
    if (routingInstance && (iface.routingInstance ?? 'master') !== inst) continue;
    const ip = firstIpOnInterface(iface, family);
    if (ip) return ip;
  }
  return undefined;
}

function findL2PathToIp(
  evalResult: EvaluationResult,
  startNodeId: string,
  startIfName: string,
  targetIp: string,
  family: 'inet' | 'inet6',
): L2LookupMatch | undefined {
  const nodes = evalResult.nodes;
  const startNode = nodes[startNodeId];
  const startIf = startNode?.interfaces[startIfName];
  if (!startNode || !startIf || !startIf.linkUp) return undefined;

  interface QueueNode {
    readonly nodeId: string;
    readonly ingressIf: string;
    readonly vlanId?: number;
    readonly switches: readonly SwitchTransitHop[];
  }

  const visited = new Set<string>();
  const queue: QueueNode[] = [];

  if (startNode.role === 'switch' && startIfName.startsWith('irb.')) {
    const vlan = startNode.vlans.find((v) => v.l3Interface === startIfName);
    if (!vlan) return undefined;
    visited.add(`${startNodeId}:${startIfName}:${vlan.vlanId}`);
    for (const memberIfName of vlan.memberInterfaces) {
      const port = startNode.interfaces[memberIfName];
      if (!port?.linkUp || !port.peer) continue;
      const peerNode = nodes[port.peer.nodeId];
      if (!peerNode || !switchPortAllowsVlan(port, peerNode.role, vlan.vlanId)) continue;
      queue.push({
        nodeId: peerNode.nodeId,
        ingressIf: port.peer.ifName,
        vlanId: vlan.vlanId,
        switches: [
          {
            switchNodeId: startNode.nodeId,
            switchName: startNode.hostname,
            ingressIf: startIfName,
            egressIf: memberIfName,
            vlanId: vlan.vlanId,
          },
        ],
      });
    }
  } else if (startIf.peer) {
    visited.add(`${startNodeId}:${startIfName}`);
    queue.push({
      nodeId: startIf.peer.nodeId,
      ingressIf: startIf.peer.ifName,
      ...(startIf.vlanId !== undefined ? { vlanId: startIf.vlanId } : {}),
      switches: [],
    });
  }

  let queueHead = 0;
  while (queueHead < queue.length) {
    const cur = queue[queueHead]!;
    queueHead += 1;
    const curNode = nodes[cur.nodeId];
    const curIf = curNode?.interfaces[cur.ingressIf];
    if (!curNode || !curIf || !curIf.linkUp) continue;

    if (curNode.role === 'switch' && curIf.switchMode) {
      if (isPortBlockedByStp(curIf)) continue;
      let activeVlans: number[];
      const fromRole = curIf.peer ? (nodes[curIf.peer.nodeId]?.role ?? 'host') : 'host';
      if (cur.vlanId !== undefined) {
        activeVlans = switchPortAllowsVlan(curIf, fromRole, cur.vlanId) ? [cur.vlanId] : [];
      } else if (curIf.switchMode === 'access') {
        activeVlans = curIf.vlanMembers.slice(0, 1);
      } else if (fromRole === 'host') {
        activeVlans =
          curIf.nativeVlanId !== undefined && curIf.vlanMembers.includes(curIf.nativeVlanId)
            ? [curIf.nativeVlanId]
            : [];
      } else {
        activeVlans = [...curIf.vlanMembers];
      }

      for (const vid of activeVlans) {
        const visitKey = `${curNode.nodeId}:${curIf.name}:${vid}`;
        if (visited.has(visitKey)) continue;
        visited.add(visitKey);

        // Check if this switch's IRB owns the target IP
        const vlanDef = curNode.vlans.find((v) => v.vlanId === vid);
        if (vlanDef?.l3Interface) {
          const irbIf = curNode.interfaces[vlanDef.l3Interface];
          if (irbIf?.linkUp && interfaceHasIp(irbIf, targetIp, family)) {
            return {
              targetNodeId: curNode.nodeId,
              targetIfName: irbIf.name,
              transitSwitches: [
                ...cur.switches,
                {
                  switchNodeId: curNode.nodeId,
                  switchName: curNode.hostname,
                  ingressIf: curIf.name,
                  egressIf: irbIf.name,
                  vlanId: vid,
                },
              ],
            };
          }
        }

        // Forward out other switch ports belonging to this VLAN
        for (const outIf of Object.values(curNode.interfaces)) {
          if (outIf.name === curIf.name || !outIf.linkUp || !outIf.peer) continue;
          const nextPeer = nodes[outIf.peer.nodeId];
          if (!nextPeer || !switchPortAllowsVlan(outIf, nextPeer.role, vid)) continue;
          queue.push({
            nodeId: nextPeer.nodeId,
            ingressIf: outIf.peer.ifName,
            vlanId: vid,
            switches: [
              ...cur.switches,
              {
                switchNodeId: curNode.nodeId,
                switchName: curNode.hostname,
                ingressIf: curIf.name,
                egressIf: outIf.name,
                vlanId: vid,
              },
            ],
          });
        }
      }
      continue;
    }

    const matchedL3 = resolveTaggedPeerInterfaces(curNode, curIf.name, cur.vlanId);
    for (const l3If of matchedL3) {
      const visitKey = `${curNode.nodeId}:${l3If.name}`;
      if (visited.has(visitKey)) continue;
      visited.add(visitKey);

      if (interfaceHasIp(l3If, targetIp, family)) {
        return {
          targetNodeId: curNode.nodeId,
          targetIfName: l3If.name,
          transitSwitches: cur.switches,
        };
      }
    }
  }

  return undefined;
}

interface OneWayTraceResult {
  readonly reachable: boolean;
  readonly steps: TraceStep[];
  readonly failureReason?: string;
  readonly deliveredNodeId?: string;
  readonly deliveredInstance?: string;
}

function runOneWayTrace(
  evalResult: EvaluationResult,
  nodeMap: ReadonlyMap<string, DeviceNode>,
  params: {
    readonly sourceNodeId: string;
    readonly sourceIp: string;
    readonly destinationIp: string;
    readonly family: 'inet' | 'inet6';
    readonly protocol: 'icmp' | 'tcp' | 'udp';
    readonly srcPort?: number;
    readonly dstPort?: number;
    readonly routingInstance?: string;
    readonly packetSizeBytes?: number;
    readonly doNotFragment?: boolean;
    readonly initialTtl?: number;
    readonly maxHops: number;
  },
  callbacks?: TracePacketCallbacks,
): OneWayTraceResult {
  const steps: TraceStep[] = [];
  let currentNodeId = params.sourceNodeId;
  let currentInstance = params.routingInstance ?? 'master';
  let ttl = params.initialTtl ?? 64;
  let hop = 0;

  const startEval = evalResult.nodes[currentNodeId];
  if (!startEval) {
    return {
      reachable: false,
      steps,
      failureReason: `Source node '${currentNodeId}' not found`,
    };
  }

  steps.push({
    hop,
    nodeId: startEval.nodeId,
    nodeName: startEval.hostname,
    action: 'originate',
    detail: `Originate ${params.protocol.toUpperCase()} packet ${params.sourceIp} -> ${params.destinationIp}${currentInstance !== 'master' ? ` (routing-instance ${currentInstance})` : ''}`,
    ttl,
  });

  // Self-ping check
  const localOwnedIf = nodeOwnsIp(startEval, params.destinationIp, params.family, currentInstance);
  if (localOwnedIf) {
    steps.push({
      hop: hop + 1,
      nodeId: startEval.nodeId,
      nodeName: startEval.hostname,
      ingressIf: localOwnedIf,
      action: 'deliver',
      detail: `Delivered locally on ${startEval.hostname} (${localOwnedIf})`,
      ttl,
    });
    return { reachable: true, steps, deliveredNodeId: startEval.nodeId, deliveredInstance: currentInstance };
  }

  for (let iter = 0; iter < params.maxHops; iter += 1) {
    const curEval = evalResult.nodes[currentNodeId];
    const curDevice = nodeMap.get(currentNodeId);
    if (!curEval || !curDevice) {
      return { reachable: false, steps, failureReason: `Node '${currentNodeId}' unavailable` };
    }

    const table = routingTableFor(params.family, currentInstance);
    const route = longestPrefixMatch(params.destinationIp, curEval.routes, table);
    if (!route) {
      const reason = `No route to ${params.destinationIp} on ${curEval.hostname} (${table})`;
      steps.push({
        hop: hop + 1,
        nodeId: curEval.nodeId,
        nodeName: curEval.hostname,
        action: 'drop',
        detail: reason,
        ttl,
      });
      return { reachable: false, steps, failureReason: reason };
    }

    if (route.discard) {
      const reason = `Route ${route.prefix} on ${curEval.hostname} has discard action`;
      steps.push({
        hop: hop + 1,
        nodeId: curEval.nodeId,
        nodeName: curEval.hostname,
        action: 'drop',
        detail: reason,
        ttl,
      });
      return { reachable: false, steps, failureReason: reason };
    }

    if (route.reject) {
      const reason = `Route ${route.prefix} on ${curEval.hostname} has reject action (unreachable)`;
      steps.push({
        hop: hop + 1,
        nodeId: curEval.nodeId,
        nodeName: curEval.hostname,
        action: 'drop',
        detail: reason,
        ttl,
      });
      return { reachable: false, steps, failureReason: reason };
    }

    if (route.protocol === 'Local') {
      steps.push({
        hop: hop + 1,
        nodeId: curEval.nodeId,
        nodeName: curEval.hostname,
        ...(route.outInterface ? { ingressIf: route.outInterface } : {}),
        action: 'deliver',
        detail: `Delivered locally on ${curEval.hostname}`,
        ttl,
      });
      return { reachable: true, steps, deliveredNodeId: curEval.nodeId };
    }

    const resolvedHop = resolveImmediateNextHop(curEval, route, table);
    const egressIfName = resolvedHop.outInterface ?? route.outInterface;
    const egressIf = egressIfName ? curEval.interfaces[egressIfName] : undefined;
    if (!egressIfName || !egressIf || !egressIf.linkUp) {
      const reason = `Egress interface ${egressIfName ?? 'unknown'} is down on ${curEval.hostname}`;
      steps.push({
        hop: hop + 1,
        nodeId: curEval.nodeId,
        nodeName: curEval.hostname,
        ...(egressIfName ? { egressIf: egressIfName } : {}),
        action: 'drop',
        detail: reason,
        ttl,
      });
      return { reachable: false, steps, failureReason: reason };
    }

    // Check MTU / DF fragmentation on egress interface (V2-15)
    if (params.doNotFragment && params.packetSizeBytes !== undefined) {
      const effectiveMtu = egressIf.mtu ?? 1500;
      const ipOverhead = params.family === 'inet' ? 28 : 48; // IP + ICMP header
      if (params.packetSizeBytes + ipOverhead > effectiveMtu) {
        const reason = `Message too long (packet ${params.packetSizeBytes + ipOverhead}B > MTU ${effectiveMtu}B on ${curEval.hostname} ${egressIfName} with DF set)`;
        steps.push({
          hop: hop + 1,
          nodeId: curEval.nodeId,
          nodeName: curEval.hostname,
          egressIf: egressIfName,
          action: 'mtu-drop',
          detail: reason,
          ttl,
        });
        return { reachable: false, steps, failureReason: reason };
      }
    }

    // Check output firewall filter on egress interface
    const outFilter =
      params.family === 'inet' ? egressIf.outputFilterV4 : egressIf.outputFilterV6;
    if (outFilter && curDevice.role !== 'host') {
      const fw = evaluateFirewallFilter(curDevice.config.active, params.family, outFilter, {
        sourceIp: params.sourceIp,
        destinationIp: params.destinationIp,
        protocol: params.protocol,
        ...(params.srcPort !== undefined ? { srcPort: params.srcPort } : {}),
        ...(params.dstPort !== undefined ? { dstPort: params.dstPort } : {}),
      });
      callbacks?.onFirewallHit?.({
        nodeId: curEval.nodeId,
        family: params.family,
        filterName: outFilter,
        ...(fw.counterName ? { counterName: fw.counterName } : {}),
        ...(fw.matchedTerm ? { termName: fw.matchedTerm } : {}),
        logged: fw.logged,
        action: fw.action,
        sourceIp: params.sourceIp,
        destinationIp: params.destinationIp,
        protocol: params.protocol,
      });

      const fwAction =
        fw.action === 'accept'
          ? 'firewall-accept'
          : fw.action === 'reject'
            ? 'firewall-reject'
            : 'firewall-discard';

      steps.push({
        hop,
        nodeId: curEval.nodeId,
        nodeName: curEval.hostname,
        egressIf: egressIfName,
        action: fwAction,
        detail: `Output filter '${outFilter}' ${fw.matchedTerm ? `term '${fw.matchedTerm}'` : '(implicit default)'}: ${fw.action}`,
        ttl,
        filterName: outFilter,
        ...(fw.matchedTerm ? { termName: fw.matchedTerm } : {}),
      });

      if (fw.action !== 'accept') {
        const reason =
          fw.action === 'reject'
            ? `Rejected by firewall filter '${outFilter}' on ${curEval.hostname} ${egressIfName} output`
            : `Discarded by firewall filter '${outFilter}' on ${curEval.hostname} ${egressIfName} output`;
        return { reachable: false, steps, failureReason: reason };
      }
    }

    const nextHopIp = resolvedHop.nextHop ?? route.nextHop ?? params.destinationIp;
    const l2Match = findL2PathToIp(evalResult, curEval.nodeId, egressIfName, nextHopIp, params.family);

    if (!l2Match) {
      const reason = `ARP/L2 resolution failed for ${nextHopIp} out ${curEval.hostname} ${egressIfName} (check link/VLAN/trunk)`;
      steps.push({
        hop: hop + 1,
        nodeId: curEval.nodeId,
        nodeName: curEval.hostname,
        egressIf: egressIfName,
        action: 'drop',
        detail: reason,
        ttl,
      });
      return { reachable: false, steps, failureReason: reason };
    }

    for (const swHop of l2Match.transitSwitches) {
      const swDev = nodeMap.get(swHop.switchNodeId);
      const swEval = evalResult.nodes[swHop.switchNodeId];
      const swInIf = swEval?.interfaces[swHop.ingressIf];
      if (swDev && swInIf?.l2InputFilter) {
        const l2Fw = evaluateFirewallFilter(
          swDev.config.active,
          'ethernet-switching',
          swInIf.l2InputFilter,
          {
            sourceIp: params.sourceIp,
            destinationIp: params.destinationIp,
            protocol: params.protocol,
            ...(params.srcPort !== undefined ? { srcPort: params.srcPort } : {}),
            ...(params.dstPort !== undefined ? { dstPort: params.dstPort } : {}),
          },
        );
        if (l2Fw.action !== 'accept') {
          const reason = `L2 filter '${swInIf.l2InputFilter}' on ${swHop.switchName} ${swHop.ingressIf}: ${l2Fw.action}`;
          steps.push({
            hop,
            nodeId: swHop.switchNodeId,
            nodeName: swHop.switchName,
            ingressIf: swHop.ingressIf,
            action: l2Fw.action === 'reject' ? 'firewall-reject' : 'firewall-discard',
            detail: reason,
            ttl,
            filterName: swInIf.l2InputFilter,
          });
          return { reachable: false, steps, failureReason: reason };
        }
      }

      steps.push({
        hop,
        nodeId: swHop.switchNodeId,
        nodeName: swHop.switchName,
        ingressIf: swHop.ingressIf,
        egressIf: swHop.egressIf,
        vlanId: swHop.vlanId,
        action: 'l2-forward',
        detail: `L2 switch forward on ${swHop.switchName} (${swHop.ingressIf} -> ${swHop.egressIf}, VLAN ${swHop.vlanId})`,
        ttl,
      });
    }

    const nextEval = evalResult.nodes[l2Match.targetNodeId];
    const nextDevice = nodeMap.get(l2Match.targetNodeId);
    const nextIngressIf = nextEval?.interfaces[l2Match.targetIfName];
    if (!nextEval || !nextDevice || !nextIngressIf) {
      return { reachable: false, steps, failureReason: 'Next-hop device became unreachable' };
    }

    hop += 1;
    ttl -= 1;

    // Switch into ingress interface's routing-instance (VRF / virtual-router) on the receiving router
    const nextInstance = nextIngressIf.routingInstance ?? 'master';
    const nextTable = routingTableFor(params.family, nextInstance);

    // Check Unicast Reverse Path Forwarding (uRPF strict / loose) on ingress interface (V2-15)
    if (nextIngressIf.rpfCheck && nextDevice.role !== 'host') {
      const revRoute = longestPrefixMatch(params.sourceIp, nextEval.routes, nextTable);
      const strictOk = Boolean(
        revRoute &&
          !revRoute.discard &&
          !revRoute.reject &&
          (revRoute.outInterface === l2Match.targetIfName ||
            resolveImmediateNextHop(nextEval, revRoute, nextTable).outInterface === l2Match.targetIfName),
      );
      const looseOk = Boolean(revRoute && !revRoute.discard && !revRoute.reject);
      const rpfPassed = nextIngressIf.rpfCheck === 'strict' ? strictOk : looseOk;
      if (!rpfPassed) {
        const reason = `uRPF (${nextIngressIf.rpfCheck}) check failed for source ${params.sourceIp} on ${nextEval.hostname} ${l2Match.targetIfName}`;
        steps.push({
          hop,
          nodeId: nextEval.nodeId,
          nodeName: nextEval.hostname,
          ingressIf: l2Match.targetIfName,
          action: 'urpf-drop',
          detail: reason,
          ttl,
        });
        return { reachable: false, steps, failureReason: reason };
      }
    }

    // Check input firewall filter on next hop ingress interface
    const inFilter =
      params.family === 'inet' ? nextIngressIf.inputFilterV4 : nextIngressIf.inputFilterV6;
    if (inFilter && nextDevice.role !== 'host') {
      const fw = evaluateFirewallFilter(nextDevice.config.active, params.family, inFilter, {
        sourceIp: params.sourceIp,
        destinationIp: params.destinationIp,
        protocol: params.protocol,
        ...(params.srcPort !== undefined ? { srcPort: params.srcPort } : {}),
        ...(params.dstPort !== undefined ? { dstPort: params.dstPort } : {}),
      });
      callbacks?.onFirewallHit?.({
        nodeId: nextEval.nodeId,
        family: params.family,
        filterName: inFilter,
        ...(fw.counterName ? { counterName: fw.counterName } : {}),
        ...(fw.matchedTerm ? { termName: fw.matchedTerm } : {}),
        logged: fw.logged,
        action: fw.action,
        sourceIp: params.sourceIp,
        destinationIp: params.destinationIp,
        protocol: params.protocol,
      });

      const fwAction =
        fw.action === 'accept'
          ? 'firewall-accept'
          : fw.action === 'reject'
            ? 'firewall-reject'
            : 'firewall-discard';

      steps.push({
        hop,
        nodeId: nextEval.nodeId,
        nodeName: nextEval.hostname,
        ingressIf: l2Match.targetIfName,
        action: fwAction,
        detail: `Input filter '${inFilter}' ${fw.matchedTerm ? `term '${fw.matchedTerm}'` : '(implicit default)'}: ${fw.action}`,
        ttl,
        filterName: inFilter,
        ...(fw.matchedTerm ? { termName: fw.matchedTerm } : {}),
      });

      if (fw.action !== 'accept') {
        const reason =
          fw.action === 'reject'
            ? `Rejected by firewall filter '${inFilter}' on ${nextEval.hostname} ${l2Match.targetIfName} input`
            : `Discarded by firewall filter '${inFilter}' on ${nextEval.hostname} ${l2Match.targetIfName} input`;
        return { reachable: false, steps, failureReason: reason };
      }
    }

    // Did we arrive at the destination IP (in the ingress routing instance)?
    const destOwnedIf = nodeOwnsIp(nextEval, params.destinationIp, params.family, nextInstance);
    if (destOwnedIf) {
      // Protect-RE: Evaluate lo0 input firewall filter on control-plane traffic destined to ANY local router IP! (V2-15)
      const lo0If = nextEval.interfaces['lo0'];
      const lo0Filter =
        params.family === 'inet' ? lo0If?.inputFilterV4 : lo0If?.inputFilterV6;
      if (lo0Filter && nextDevice.role !== 'host') {
        const fw = evaluateFirewallFilter(nextDevice.config.active, params.family, lo0Filter, {
          sourceIp: params.sourceIp,
          destinationIp: params.destinationIp,
          protocol: params.protocol,
          ...(params.srcPort !== undefined ? { srcPort: params.srcPort } : {}),
          ...(params.dstPort !== undefined ? { dstPort: params.dstPort } : {}),
        });
        callbacks?.onFirewallHit?.({
          nodeId: nextEval.nodeId,
          family: params.family,
          filterName: lo0Filter,
          ...(fw.counterName ? { counterName: fw.counterName } : {}),
          ...(fw.matchedTerm ? { termName: fw.matchedTerm } : {}),
          logged: fw.logged,
          action: fw.action,
          sourceIp: params.sourceIp,
          destinationIp: params.destinationIp,
          protocol: params.protocol,
        });
        const fwAction =
          fw.action === 'accept'
            ? 'firewall-accept'
            : fw.action === 'reject'
              ? 'firewall-reject'
              : 'firewall-discard';
        steps.push({
          hop,
          nodeId: nextEval.nodeId,
          nodeName: nextEval.hostname,
          ingressIf: 'lo0',
          action: fwAction,
          detail: `Protect-RE lo0 filter '${lo0Filter}' ${fw.matchedTerm ? `term '${fw.matchedTerm}'` : '(implicit default)'}: ${fw.action}`,
          ttl,
          filterName: lo0Filter,
          ...(fw.matchedTerm ? { termName: fw.matchedTerm } : {}),
        });
        if (fw.action !== 'accept') {
          const reason = `Protect-RE lo0 filter '${lo0Filter}' ${fw.action}ed packet to ${nextEval.hostname}`;
          return { reachable: false, steps, failureReason: reason };
        }
      }

      steps.push({
        hop,
        nodeId: nextEval.nodeId,
        nodeName: nextEval.hostname,
        ingressIf: l2Match.targetIfName,
        action: 'deliver',
        detail: `Reached ${params.destinationIp} on ${nextEval.hostname} (via ${l2Match.targetIfName})`,
        ttl,
      });
      return { reachable: true, steps, deliveredNodeId: nextEval.nodeId, deliveredInstance: nextInstance };
    }

    if (nextEval.role === 'host') {
      const reason = `Host ${nextEval.hostname} cannot forward transit packet for ${params.destinationIp}`;
      steps.push({
        hop,
        nodeId: nextEval.nodeId,
        nodeName: nextEval.hostname,
        ingressIf: l2Match.targetIfName,
        action: 'drop',
        detail: reason,
        ttl,
      });
      return { reachable: false, steps, failureReason: reason };
    }

    if (ttl <= 0) {
      const reason = `TTL exceeded in transit at ${nextEval.hostname}`;
      steps.push({
        hop,
        nodeId: nextEval.nodeId,
        nodeName: nextEval.hostname,
        ingressIf: l2Match.targetIfName,
        action: 'drop',
        detail: reason,
        ttl: 0,
      });
      return { reachable: false, steps, failureReason: reason };
    }

    steps.push({
      hop,
      nodeId: nextEval.nodeId,
      nodeName: nextEval.hostname,
      ingressIf: l2Match.targetIfName,
      action: 'l3-route',
      detail: `Routed via ${nextEval.hostname} (${l2Match.targetIfName}) toward ${params.destinationIp}`,
      ttl,
    });

    currentNodeId = nextEval.nodeId;
    currentInstance = nextInstance;
  }

  return {
    reachable: false,
    steps,
    failureReason: `TTL/max-hop limit (${params.maxHops}) exceeded (possible routing loop)`,
  };
}

export function tracePacket(
  doc: LabDocument,
  evalResult: EvaluationResult,
  request: TracePacketRequest,
  callbacks?: TracePacketCallbacks,
): TraceResult {
  const protocol = request.protocol ?? 'icmp';
  const maxHops = request.maxHops ?? 30;
  const family = detectIpFamily(request.destinationIp);

  if (!family) {
    return {
      reachable: false,
      sourceNodeId: request.sourceNodeId,
      sourceIp: request.sourceIp ?? '',
      destinationIp: request.destinationIp,
      family: 'inet',
      protocol,
      ...(request.dstPort !== undefined ? { dstPort: request.dstPort } : {}),
      steps: [],
      failureReason: `Invalid destination IP address '${request.destinationIp}'`,
      rttMs: 0,
    };
  }

  const destIp = canonicalIp(request.destinationIp, family);
  const startEval = evalResult.nodes[request.sourceNodeId];
  if (!startEval) {
    return {
      reachable: false,
      sourceNodeId: request.sourceNodeId,
      sourceIp: request.sourceIp ?? '',
      destinationIp: destIp,
      family,
      protocol,
      ...(request.dstPort !== undefined ? { dstPort: request.dstPort } : {}),
      steps: [],
      failureReason: `Source node '${request.sourceNodeId}' not found`,
      rttMs: 0,
    };
  }

  const sourceIp = pickSourceIp(startEval, destIp, family, request.sourceIp, request.routingInstance);
  if (!sourceIp) {
    return {
      reachable: false,
      sourceNodeId: request.sourceNodeId,
      sourceIp: request.sourceIp ?? '',
      destinationIp: destIp,
      family,
      protocol,
      ...(request.dstPort !== undefined ? { dstPort: request.dstPort } : {}),
      steps: [],
      failureReason: `No active ${family} source IP configured on ${startEval.hostname}`,
      rttMs: 0,
    };
  }

  const nodeMap = new Map(doc.nodes.map((n) => [n.id, n]));
  const forward = runOneWayTrace(
    evalResult,
    nodeMap,
    {
      sourceNodeId: request.sourceNodeId,
      sourceIp,
      destinationIp: destIp,
      family,
      protocol,
      ...(request.srcPort !== undefined ? { srcPort: request.srcPort } : {}),
      ...(request.dstPort !== undefined ? { dstPort: request.dstPort } : {}),
      ...(request.routingInstance ? { routingInstance: request.routingInstance } : {}),
      ...(request.packetSizeBytes !== undefined ? { packetSizeBytes: request.packetSizeBytes } : {}),
      ...(request.doNotFragment ? { doNotFragment: true } : {}),
      ...(request.initialTtl !== undefined ? { initialTtl: request.initialTtl } : {}),
      maxHops,
    },
    callbacks,
  );

  if (!forward.reachable) {
    return {
      reachable: false,
      sourceNodeId: request.sourceNodeId,
      sourceIp,
      destinationIp: destIp,
      family,
      protocol,
      ...(request.dstPort !== undefined ? { dstPort: request.dstPort } : {}),
      steps: forward.steps,
      ...(forward.failureReason ? { failureReason: forward.failureReason } : {}),
      rttMs: 0,
    };
  }

  const checkReturn = request.checkReturnPath ?? true;
  if (checkReturn && forward.deliveredNodeId && forward.deliveredNodeId !== request.sourceNodeId) {
    const reverse = runOneWayTrace(
      evalResult,
      nodeMap,
      {
        sourceNodeId: forward.deliveredNodeId,
        sourceIp: destIp,
        destinationIp: sourceIp,
        family,
        protocol,
        ...(request.dstPort !== undefined ? { srcPort: request.dstPort } : {}),
        ...(request.srcPort !== undefined ? { dstPort: request.srcPort } : {}),
        ...(forward.deliveredInstance && forward.deliveredInstance !== 'master'
          ? { routingInstance: forward.deliveredInstance }
          : {}),
        ...(request.packetSizeBytes !== undefined ? { packetSizeBytes: request.packetSizeBytes } : {}),
        ...(request.doNotFragment ? { doNotFragment: true } : {}),
        maxHops,
      },
      callbacks,
    );

    if (!reverse.reachable) {
      const reason = `Return path failed: ${reverse.failureReason ?? 'unreachable'}`;
      return {
        reachable: false,
        sourceNodeId: request.sourceNodeId,
        sourceIp,
        destinationIp: destIp,
        family,
        protocol,
        ...(request.dstPort !== undefined ? { dstPort: request.dstPort } : {}),
        steps: [
          ...forward.steps,
          {
            hop: forward.steps.length,
            nodeId: forward.deliveredNodeId,
            nodeName: evalResult.nodes[forward.deliveredNodeId]?.hostname ?? forward.deliveredNodeId,
            action: 'drop',
            detail: reason,
            ttl: 64,
          },
        ],
        failureReason: reason,
        rttMs: 0,
      };
    }
  }

  const l3Hops = Math.max(1, forward.steps.filter((s) => s.action === 'l3-route' || s.action === 'deliver').length);
  const rttMs = Number((0.45 + l3Hops * 0.65).toFixed(2));

  return {
    reachable: true,
    sourceNodeId: request.sourceNodeId,
    sourceIp,
    destinationIp: destIp,
    family,
    protocol,
    ...(request.dstPort !== undefined ? { dstPort: request.dstPort } : {}),
    steps: forward.steps,
    rttMs,
  };
}

export function formatPingOutput(
  trace: TraceResult,
  count = 4,
  style: 'junos' | 'linux' = 'junos',
): string {
  const header =
    style === 'linux'
      ? `PING ${trace.destinationIp} (${trace.destinationIp}) 56(84) bytes of data.`
      : `PING ${trace.destinationIp} (${trace.destinationIp}): 56 data bytes`;

  const lines: string[] = [header];

  if (trace.reachable) {
    const finalTtl = trace.steps[trace.steps.length - 1]?.ttl ?? 64;
    for (let seq = 0; seq < count; seq += 1) {
      const jitter = Number((trace.rttMs + seq * 0.07).toFixed(2));
      if (style === 'linux') {
        lines.push(`64 bytes from ${trace.destinationIp}: icmp_seq=${seq + 1} ttl=${finalTtl} time=${jitter} ms`);
      } else {
        lines.push(`64 bytes from ${trace.destinationIp}: icmp_seq=${seq} ttl=${finalTtl} time=${jitter} ms`);
      }
    }
    lines.push('');
    lines.push(`--- ${trace.destinationIp} ping statistics ---`);
    lines.push(`${count} packets transmitted, ${count} packets received, 0% packet loss`);
    lines.push(`round-trip min/avg/max/stddev = ${trace.rttMs}/${trace.rttMs}/${Number((trace.rttMs + (count - 1) * 0.07).toFixed(2))}/0.05 ms`);
  } else {
    const isRejected = trace.steps.some((s) => s.action === 'firewall-reject');
    if (isRejected) {
      lines.push(`ping: sendto: Administratively prohibited (${trace.failureReason ?? 'rejected'})`);
    } else if (trace.failureReason) {
      lines.push(`ping: ${trace.failureReason}`);
    }
    lines.push('');
    lines.push(`--- ${trace.destinationIp} ping statistics ---`);
    lines.push(`${count} packets transmitted, 0 packets received, 100% packet loss`);
  }

  return lines.join('\n');
}

export function formatTracerouteOutput(
  trace: TraceResult,
  style: 'junos' | 'linux' = 'junos',
): string {
  const header =
    style === 'linux'
      ? `traceroute to ${trace.destinationIp} (${trace.destinationIp}), 30 hops max, 60 byte packets`
      : `traceroute to ${trace.destinationIp} (${trace.destinationIp}), 30 hops max, 52 byte packets`;

  const lines: string[] = [header];
  const l3Steps = trace.steps.filter((s) => s.action === 'l3-route' || s.action === 'deliver');

  if (l3Steps.length === 0) {
    lines.push(` 1  * * *  (${trace.failureReason ?? 'unreachable'})`);
    return lines.join('\n');
  }

  l3Steps.forEach((step, idx) => {
    const t1 = (0.5 + idx * 0.6).toFixed(2);
    const t2 = (0.55 + idx * 0.6).toFixed(2);
    const t3 = (0.61 + idx * 0.6).toFixed(2);
    const ifLabel = step.ingressIf ? ` [${step.ingressIf}]` : '';
    lines.push(` ${String(idx + 1).padStart(2)}  ${step.nodeName}${ifLabel}  ${t1} ms  ${t2} ms  ${t3} ms`);
  });

  if (!trace.reachable) {
    const nextHopNum = l3Steps.length + 1;
    const isReject = trace.steps.some((s) => s.action === 'firewall-reject');
    const suffix = isReject ? '!X' : '';
    lines.push(
      ` ${String(nextHopNum).padStart(2)}  * * * ${suffix} (${trace.failureReason ?? 'blocked/unreachable'})`.trimEnd(),
    );
  }

  return lines.join('\n');
}
