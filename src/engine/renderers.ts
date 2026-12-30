import { detectIpFamily, ipInCidr } from './ipMath.ts';
import type { EvaluationResult, InterfaceState, NodeEvaluation, RouteEntry } from './types.ts';

function statusText(flag: boolean): string {
  return flag ? 'up' : 'down';
}

export function renderInterfacesTerse(node: NodeEvaluation): string {
  const lines: string[] = [
    'Interface               Admin Link Proto    Local                 Remote',
  ];

  const sorted = Object.values(node.interfaces).sort((a, b) => a.name.localeCompare(b.name));

  for (const iface of sorted) {
    const admin = statusText(iface.adminUp);
    const link = statusText(iface.linkUp);

    if (iface.name.startsWith('irb.')) {
      lines.push(`${iface.name.padEnd(23)} ${admin.padEnd(5)} ${link.padEnd(4)} inet     ${iface.ipv4Addresses[0] ?? ''}`.trimEnd());
      for (let i = 1; i < iface.ipv4Addresses.length; i += 1) {
        lines.push(`${''.padEnd(44)} ${iface.ipv4Addresses[i]}`);
      }
      for (const v6 of iface.ipv6Addresses) {
        lines.push(`${''.padEnd(34)} inet6    ${v6}`);
      }
      continue;
    }

    lines.push(`${iface.name.padEnd(23)} ${admin.padEnd(5)} ${link}`);
    const logicalName = `${iface.name}.0`;

    if (iface.switchMode) {
      lines.push(`${logicalName.padEnd(23)} ${admin.padEnd(5)} ${link.padEnd(4)} eth-switch`);
    }

    for (const v4 of iface.ipv4Addresses) {
      lines.push(`${logicalName.padEnd(23)} ${admin.padEnd(5)} ${link.padEnd(4)} inet     ${v4}`);
    }
    for (const v6 of iface.ipv6Addresses) {
      lines.push(`${logicalName.padEnd(23)} ${admin.padEnd(5)} ${link.padEnd(4)} inet6    ${v6}`);
    }
  }

  return lines.join('\n');
}

function formatSingleDetailedInterface(iface: InterfaceState): string {
  const admin = iface.adminUp ? 'Enabled' : 'Administratively down';
  const link = iface.linkUp ? 'Up' : 'Down';
  const lines: string[] = [
    `Physical interface: ${iface.name}, ${admin}, Physical link is ${link}`,
  ];
  if (iface.description) {
    lines.push(`  Description: ${iface.description}`);
  }
  lines.push(`  Link-level type: Ethernet, MTU: 1514, Speed: 1000mbps`);
  lines.push(`  Current address: ${iface.mac}, Hardware address: ${iface.mac}`);
  lines.push(`  Input packets : ${iface.rxPackets}, Output packets: ${iface.txPackets}`);
  if (iface.peer) {
    lines.push(`  Connected peer: ${iface.peer.nodeId}:${iface.peer.ifName}`);
  }

  const logicalName = iface.name.startsWith('irb.') ? iface.name : `${iface.name}.0`;
  lines.push(`  Logical interface ${logicalName}`);
  if (iface.switchMode) {
    lines.push(
      `    Protocol eth-switch, Mode: ${iface.switchMode}, VLAN members: ${iface.vlanMembers.join(', ') || 'none'}`,
    );
  }
  if (iface.ipv4Addresses.length > 0 || iface.inputFilterV4 || iface.outputFilterV4) {
    lines.push('    Protocol inet, MTU: 1500');
    if (iface.inputFilterV4) lines.push(`      Input filter: ${iface.inputFilterV4}`);
    if (iface.outputFilterV4) lines.push(`      Output filter: ${iface.outputFilterV4}`);
    for (const addr of iface.ipv4Addresses) {
      lines.push(`      Destination: ${addr}, Local: ${addr.split('/')[0]}`);
    }
  }
  if (iface.ipv6Addresses.length > 0 || iface.inputFilterV6 || iface.outputFilterV6) {
    lines.push('    Protocol inet6, MTU: 1500');
    if (iface.inputFilterV6) lines.push(`      Input filter: ${iface.inputFilterV6}`);
    if (iface.outputFilterV6) lines.push(`      Output filter: ${iface.outputFilterV6}`);
    for (const addr of iface.ipv6Addresses) {
      lines.push(`      Destination: ${addr}, Local: ${addr.split('/')[0]}`);
    }
  }

  return lines.join('\n');
}

export function renderInterfacesDetailed(node: NodeEvaluation, targetIf?: string): string {
  if (targetIf) {
    const clean = targetIf.endsWith('.0') ? targetIf.slice(0, -2) : targetIf;
    const found = node.interfaces[targetIf] ?? node.interfaces[clean];
    if (!found) {
      return `error: device ${targetIf} not found`;
    }
    return formatSingleDetailedInterface(found);
  }
  return Object.values(node.interfaces)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(formatSingleDetailedInterface)
    .join('\n\n');
}

export interface RouteRenderFilter {
  readonly table?: string;
  readonly protocol?: string;
  readonly lookupTarget?: string;
  readonly summary?: boolean;
  readonly hidden?: boolean;
  readonly extensive?: boolean;
}

export function renderRouteTable(node: NodeEvaluation, filter: RouteRenderFilter = {}): string {
  const discoveredTables = [...new Set(node.routes.map((r) => r.table))];
  const tables: string[] = filter.table
    ? [filter.table]
    : discoveredTables.length > 0
      ? discoveredTables
      : ['inet.0', 'inet6.0'];
  const sections: string[] = [];

  for (const table of tables) {
    let routes = node.routes.filter((r) => r.table === table);
    if (filter.hidden) {
      routes = routes.filter((r) => !r.active);
    }
    if (filter.protocol) {
      const targetProto = filter.protocol.toLowerCase();
      routes = routes.filter((r) => r.protocol.toLowerCase() === targetProto);
    }
    if (filter.lookupTarget) {
      const target = filter.lookupTarget;
      if (target.includes('/')) {
        routes = routes.filter((r) => r.prefix === target);
      } else if (detectIpFamily(target)) {
        routes = routes.filter((r) => ipInCidr(target, r.prefix));
      }
    }

    if (routes.length === 0) continue;

    const uniqueDestinations = new Set(routes.map((r) => r.prefix)).size;
    const activeCount = routes.filter((r) => r.active).length;

    if (filter.summary) {
      const byProto = new Map<string, { total: number; active: number }>();
      for (const r of routes) {
        const cur = byProto.get(r.protocol) ?? { total: 0, active: 0 };
        cur.total += 1;
        if (r.active) cur.active += 1;
        byProto.set(r.protocol, cur);
      }
      const sumLines = [
        `${table}: ${uniqueDestinations} destinations, ${routes.length} routes (${activeCount} active, 0 holddown, 0 hidden)`,
      ];
      for (const [proto, stats] of byProto.entries()) {
        sumLines.push(`              ${proto.padEnd(10)}: ${stats.total} routes, ${stats.active} active`);
      }
      sections.push(sumLines.join('\n'));
      continue;
    }

    const lines: string[] = [
      `${table}: ${uniqueDestinations} destinations, ${routes.length} routes (${activeCount} active, 0 holddown, 0 hidden)`,
      '+ = Active Route, - = Last Active, * = Both',
      '',
    ];

    const byPrefix = new Map<string, RouteEntry[]>();
    for (const r of routes) {
      const list = byPrefix.get(r.prefix) ?? [];
      list.push(r);
      byPrefix.set(r.prefix, list);
    }

    for (const [prefix, entries] of byPrefix.entries()) {
      entries.forEach((route, idx) => {
        const marker = route.active ? '*' : ' ';
        const prefixCol = idx === 0 ? prefix.padEnd(19) : ''.padEnd(19);
        const attrParts: string[] = [];
        if (route.localPref !== undefined) attrParts.push(`localpref ${route.localPref}`);
        if (route.metric !== undefined) attrParts.push(`metric ${route.metric}`);
        const attrSuffix = attrParts.length > 0 ? `, ${attrParts.join(', ')}` : '';
        lines.push(`${prefixCol}${marker}[${route.protocol}/${route.preference}] 00:05:00${attrSuffix}`);
        if (route.asPath && route.asPath.length > 0) {
          lines.push(`                      AS path: ${route.asPath.join(' ')} ${route.origin ?? 'I'}`);
        }
        if (filter.extensive && route.communities && route.communities.length > 0) {
          lines.push(`                      Communities: ${route.communities.join(' ')}`);
        }
        if (route.discard) {
          lines.push('                      Discard');
        } else if (route.reject) {
          lines.push('                      Reject');
        } else if (route.protocol === 'Local') {
          lines.push(`                      Local via ${route.outInterface ?? 'lo0'}`);
        } else if (route.protocol === 'Direct') {
          lines.push(`                    > via ${formatLogicalIf(route.outInterface)}`);
        } else if (route.nextHop) {
          lines.push(`                    > to ${route.nextHop} via ${formatLogicalIf(route.outInterface)}`);
        }
      });
    }

    sections.push(lines.join('\n'));
  }

  return sections.length > 0 ? sections.join('\n\n') : '(routing table empty)';
}

export function renderRouteForwardingTable(
  node: NodeEvaluation,
  tableFilter?: string,
  destFilter?: string,
): string {
  const routes = node.routes.filter(
    (r) =>
      r.active &&
      (!tableFilter || r.table === tableFilter) &&
      (!destFilter || r.prefix === destFilter || ipInCidr(destFilter, r.prefix)),
  );
  if (routes.length === 0) return '(forwarding table empty)';
  const lines = [
    `Routing table: ${tableFilter ?? 'default.inet'}`,
    'Destination        Type RtRef Next hop           Type Index    NhRef Netif',
  ];
  for (const r of routes) {
    const type = r.protocol === 'Local' ? 'locl' : r.protocol === 'Direct' ? 'intf' : 'user';
    const nh = r.discard ? 'dscd' : r.reject ? 'rjct' : (r.nextHop ?? 'direct');
    const nhType = r.discard ? 'dscd' : r.reject ? 'rjct' : r.protocol === 'Local' ? 'locl' : 'ucst';
    lines.push(
      `${r.prefix.padEnd(18)} ${type}     0 ${nh.padEnd(18)} ${nhType}      500     1 ${formatLogicalIf(r.outInterface)}`,
    );
  }
  return lines.join('\n');
}

export function renderRouteInstance(node: NodeEvaluation): string {
  const lines = [
    'Instance             Type',
    '         Primary RIB                                     State/Active',
    'master               forwarding',
    '         inet.0                                          Active',
    '         inet6.0                                         Active',
  ];
  for (const ri of node.routingInstances ?? []) {
    lines.push(`${ri.name.padEnd(20)} ${ri.instanceType}${ri.routeDistinguisher ? ` (RD ${ri.routeDistinguisher})` : ''}`);
    for (const tbl of ri.tables) {
      lines.push(`         ${tbl.padEnd(47)} Active`);
    }
  }
  return lines.join('\n');
}

export function renderOspfNeighbor(node: NodeEvaluation): string {
  const nbrs = node.ospfNeighbors ?? [];
  if (nbrs.length === 0) return '(no OSPF neighbors)';
  const lines = ['Address          Interface              State     ID               Pri  Dead'];
  for (const n of nbrs) {
    const diag = n.diagnostic ? `  # ${n.diagnostic}` : '';
    lines.push(
      `${n.address.padEnd(16)} ${formatLogicalIf(n.interfaceName).padEnd(22)} ${n.state.padEnd(9)} ${n.routerId.padEnd(16)} ${String(n.priority).padEnd(4)} ${n.deadTime}${diag}`,
    );
  }
  return lines.join('\n');
}

export function renderOspfInterface(node: NodeEvaluation): string {
  const ifs = node.ospfInterfaces ?? [];
  if (ifs.length === 0) return '(no OSPF interfaces configured)';
  const lines = ['Interface           State   Area            DR ID           BDR ID          Nbrs'];
  for (const i of ifs) {
    lines.push(
      `${formatLogicalIf(i.interfaceName).padEnd(19)} ${i.state.padEnd(7)} ${i.area.padEnd(15)} ${'-'.padEnd(15)} ${'-'.padEnd(15)} ${i.neighbors}`,
    );
  }
  return lines.join('\n');
}

export function renderOspfDatabase(node: NodeEvaluation): string {
  const lsas = node.ospfLsdb ?? [];
  if (lsas.length === 0) return '(OSPF link state database empty)';
  const lines = [
    '    OSPF database, Area summaries',
    ' Type       ID               Adv Rtr          Area            Metric',
  ];
  for (const l of lsas) {
    lines.push(
      ` ${l.type.padEnd(10)} ${l.lsaId.padEnd(16)} ${l.advRouter.padEnd(16)} ${l.area.padEnd(15)} ${l.metric}`,
    );
  }
  return lines.join('\n');
}

export function renderBgpSummary(node: NodeEvaluation): string {
  const peers = node.bgpPeers ?? [];
  if (peers.length === 0) return 'BGP is not running';
  const down = peers.filter((p) => p.state !== 'Established').length;
  const lines = [
    `Groups: ${new Set(peers.map((p) => p.groupName)).size} Peers: ${peers.length} Down peers: ${down}`,
    'Peer                     AS      InPkt     OutPkt    OutQ   Flaps Last Up/Dwn State|#Active/Received/Accepted/Damped...',
  ];
  for (const p of peers) {
    const stateCol =
      p.state === 'Established'
        ? `${p.activePrefixes}/${p.receivedPrefixes}/${p.receivedPrefixes}/0`
        : `${p.state}${p.diagnostic ? ` (${p.diagnostic})` : ''}`;
    lines.push(
      `${p.peerIp.padEnd(20)} ${String(p.peerAs).padStart(6)} ${String(10 + p.receivedPrefixes).padStart(10)} ${String(10 + p.advertisedPrefixes).padStart(10)}       0       0       00:05 ${stateCol}`,
    );
  }
  return lines.join('\n');
}

export function renderBgpNeighbor(node: NodeEvaluation, peerIp?: string): string {
  const peers = (node.bgpPeers ?? []).filter((p) => !peerIp || p.peerIp === peerIp);
  if (peers.length === 0) return peerIp ? `BGP neighbor ${peerIp} not found` : 'BGP is not running';
  return peers
    .map((p) =>
      [
        `Peer: ${p.peerIp}+179 AS ${p.peerAs}    Local: ${p.localAddress ?? 'auto'} AS ${p.localAs}`,
        `  Group: ${p.groupName}   Type: ${p.type === 'internal' ? 'Internal' : 'External'}   State: ${p.state}`,
        `  Active prefixes: ${p.activePrefixes}, Received: ${p.receivedPrefixes}, Advertised: ${p.advertisedPrefixes}`,
        ...(p.diagnostic ? [`  Diagnostic: ${p.diagnostic}`] : []),
      ].join('\n'),
    )
    .join('\n\n');
}

export function renderBgpAdjRoutes(
  node: NodeEvaluation,
  direction: 'advertising' | 'receive',
  peerIp: string,
): string {
  const list = (direction === 'advertising' ? node.bgpAdjRibOut : node.bgpAdjRibIn) ?? [];
  const filtered = list.filter((r) => r.peerIp === peerIp);
  if (filtered.length === 0) {
    return `(no BGP routes ${direction === 'advertising' ? 'advertised to' : 'received from'} ${peerIp})`;
  }
  const lines = [
    `inet.0: ${filtered.length} routes (${direction === 'advertising' ? 'advertised to' : 'received from'} ${peerIp})`,
    '  Prefix                  Nexthop              MED     Lclpref    AS path',
  ];
  for (const r of filtered) {
    lines.push(
      `* ${r.prefix.padEnd(23)} ${r.nextHop.padEnd(20)} ${String(r.metric).padEnd(7)} ${String(r.localPref).padEnd(10)} ${r.asPath.join(' ')} ${r.origin}`,
    );
  }
  return lines.join('\n');
}

export function renderIpv6Neighbors(node: NodeEvaluation): string {
  const lines = ['IPv6 Address                    Linklayer Address  State       Interface'];
  let count = 0;
  for (const iface of Object.values(node.interfaces)) {
    if (!iface.linkUp || iface.ipv6Addresses.length === 0) continue;
    for (const cidr of iface.ipv6Addresses) {
      lines.push(`${cidr.split('/')[0]!.padEnd(31)} ${iface.mac.padEnd(18)} reachable   ${formatLogicalIf(iface.name)}`);
      count += 1;
    }
  }
  return count > 0 ? lines.join('\n') : '(no IPv6 neighbors)';
}

function formatLogicalIf(ifName?: string): string {
  if (!ifName) return 'unknown';
  if (ifName.includes('.') || ifName === 'eth0') return ifName;
  return `${ifName}.0`;
}

export function renderVlans(node: NodeEvaluation): string {
  if (node.vlans.length === 0) {
    return 'No VLANs configured.';
  }
  const lines: string[] = [
    'Routing instance        VLAN name             Tag          Interfaces',
  ];

  for (const vlan of node.vlans) {
    const memberLabels = vlan.memberInterfaces.map((m) => {
      const up = node.interfaces[m]?.linkUp;
      return `${m}.0${up ? '*' : ''}`;
    });
    if (vlan.l3Interface) {
      const irbUp = node.interfaces[vlan.l3Interface]?.linkUp;
      memberLabels.push(`${vlan.l3Interface}${irbUp ? '*' : ''}`);
    }

    const firstIf = memberLabels[0] ?? '';
    lines.push(
      `${'default-switch'.padEnd(23)} ${vlan.name.padEnd(21)} ${String(vlan.vlanId).padEnd(12)} ${firstIf}`.trimEnd(),
    );
    for (let i = 1; i < memberLabels.length; i += 1) {
      lines.push(`${''.padEnd(59)}${memberLabels[i]}`);
    }
  }

  return lines.join('\n');
}

export function renderEthernetSwitchingTable(node: NodeEvaluation): string {
  const lines: string[] = [
    'Ethernet switching table : ' + node.macTable.length + ' entries, ' + node.macTable.length + ' learned',
    'Routing instance : default-switch',
    '    Vlan                MAC                 MAC         Age    Logical',
    '    name                address             flags              interface',
  ];

  if (node.macTable.length === 0) {
    lines.push('    (no MAC entries learned)');
    return lines.join('\n');
  }

  for (const entry of node.macTable) {
    lines.push(
      `    ${entry.vlanName.padEnd(19)} ${entry.mac.padEnd(19)} D           ${String(entry.age).padEnd(6)} ${entry.interfaceName}.0`,
    );
  }
  return lines.join('\n');
}

export function renderArp(node: NodeEvaluation, noResolve = false): string {
  const lines: string[] = [
    'MAC Address       Address         Name                      Interface               Flags',
  ];
  if (node.arpTable.length === 0) {
    lines.push('(no ARP entries)');
    return lines.join('\n');
  }

  for (const entry of node.arpTable) {
    const nameCol = noResolve ? entry.ip : (entry.hostname ?? entry.ip);
    lines.push(
      `${entry.mac.padEnd(17)} ${entry.ip.padEnd(15)} ${nameCol.padEnd(25)} ${formatLogicalIf(entry.interfaceName).padEnd(23)} none`,
    );
  }
  lines.push(`Total entries: ${node.arpTable.length}`);
  return lines.join('\n');
}

export function renderFirewall(node: NodeEvaluation, filterName?: string): string {
  const counters = filterName
    ? node.firewallCounters.filter((c) => c.filterName === filterName)
    : node.firewallCounters;

  if (counters.length === 0) {
    return filterName
      ? `Filter: ${filterName}\n(no counters matched)`
      : '(no firewall filter counters configured)';
  }

  const byFilter = new Map<string, typeof counters>();
  for (const c of counters) {
    const list = byFilter.get(c.filterName) ?? [];
    byFilter.set(c.filterName, [...list, c]);
  }

  const sections: string[] = [];
  for (const [fName, items] of byFilter.entries()) {
    const lines: string[] = [
      `Filter: ${fName}`,
      'Counters:',
      'Name                                                Bytes              Packets',
    ];
    for (const c of items) {
      lines.push(
        `${c.counterName.padEnd(51)} ${String(c.bytes).padStart(10)} ${String(c.packets).padStart(16)}`,
      );
    }
    sections.push(lines.join('\n'));
  }

  return sections.join('\n\n');
}

export function renderMonitorInterfaceTraffic(node: NodeEvaluation, tick = 1): string {
  const lines: string[] = [
    `${node.hostname}                                      Seconds: ${tick}   (simulated — Ctrl+C to stop)`,
    'Interface    Link  Input packets        (pps)     Output packets        (pps)',
  ];

  const sorted = Object.values(node.interfaces).sort((a, b) => a.name.localeCompare(b.name));
  for (const iface of sorted) {
    if (iface.name === 'lo0') continue;
    const rate = iface.linkUp ? 2 + ((tick + iface.name.length) % 5) : 0;
    const inPkts = iface.rxPackets + (iface.linkUp ? tick * 3 : 0);
    const outPkts = iface.txPackets + (iface.linkUp ? tick * 3 : 0);
    lines.push(
      ` ${iface.name.padEnd(12)} ${iface.linkUp ? 'Up  ' : 'Down'} ${String(inPkts).padStart(14)} ${`(${rate})`.padStart(12)} ${String(outPkts).padStart(18)} ${`(${rate})`.padStart(12)}`,
    );
  }
  return lines.join('\n');
}

export function renderInterfacesDescriptions(node: NodeEvaluation): string {
  const lines: string[] = ['Interface       Admin Link Description'];
  const sorted = Object.values(node.interfaces).sort((a, b) => a.name.localeCompare(b.name));
  for (const iface of sorted) {
    if (!iface.description) continue;
    lines.push(
      `${iface.name.padEnd(15)} ${statusText(iface.adminUp).padEnd(5)} ${statusText(iface.linkUp).padEnd(4)} ${iface.description}`,
    );
  }
  return lines.length > 1 ? lines.join('\n') : '(no interface descriptions configured)';
}

export function renderChassisHardware(node: NodeEvaluation): string {
  const isSwitch = node.role === 'switch';
  const model = isSwitch ? 'EX4300-24T (ELS-SIM)' : 'MX240-VIRTUAL (vMX-SIM)';
  return [
    'Hardware inventory:',
    'Item             Version  Part number  Serial number     Description',
    `Chassis                                SIM-${node.nodeId.toUpperCase().padEnd(13)} ${model}`,
    `Routing Engine 0 REV 12   740-051822   SIMRE0-${node.nodeId.toUpperCase().padEnd(10)} RE-S-1800x4 (Browser Pure-TS)`,
    `FPC 0            REV 08   750-044444   SIMFPC-${node.nodeId.toUpperCase().padEnd(10)} ${isSwitch ? 'EX4300-24T Built-in' : 'MPC2E NG PQ & Flex Q'}`,
    `  PIC 0          BUILTIN  BUILTIN      BUILTIN           ${isSwitch ? '12x 10/100/1000 Base-T' : '8x 1GE Virtual Ethernet'}`,
  ].join('\n');
}

export function renderChassisFpc(node: NodeEvaluation): string {
  return [
    '                     Temp  CPU Utilization (%)   CPU Utilization (%)  Memory    Utilization (%)',
    'Slot State            (C)  Total  Interrupt      1min   5min   15min  DRAM (MB) Heap     Buffer',
    `  0  Online            32      4          0         4      4       3  2048        12          8  (${node.hostname})`,
  ].join('\n');
}

export function renderChassisRoutingEngine(node: NodeEvaluation): string {
  return [
    'Routing Engine status:',
    '  Slot 0:',
    `    Current state                  Master (${node.hostname})`,
    '    Temperature                 30 degrees C / 86 degrees F',
    '    DRAM                      4096 MB',
    '    Memory utilization          18 percent',
    '    CPU utilization:',
    '      User                       2 percent',
    '      Idle                      98 percent',
    '    Model                          RE-VMX-SIM (Pure-Browser Engine)',
  ].join('\n');
}

export function renderSystemStorage(): string {
  return [
    'Filesystem              Size       Used      Avail  Capacity   Mounted on',
    '/dev/sim0s1a            4.0G       412M       3.5G       10%  /',
    '/dev/sim0s1f            8.0G       128M       7.8G        2%  /var',
    'tmpfs                   512M       2.0M       510M        0%  /var/home/lab',
  ].join('\n');
}

export function renderSystemProcesses(): string {
  return [
    'PID USERNAME  THR PRI NICE   SIZE    RES STATE    TIME    CPU COMMAND',
    '  1 root        1  20    0    12M     4M wait     0:01  0.00% init',
    '100 root        1  20    0    48M    18M kqread   0:04  0.10% mgd',
    '101 root        1  20    0    64M    24M kqread   0:06  0.20% rpd',
    '102 root        1  20    0    36M    14M kqread   0:02  0.05% dcd',
    '103 root        1  20    0    42M    16M kqread   0:03  0.05% l2ald',
    '104 root        1  20    0    28M    10M kqread   0:01  0.00% lldpd',
  ].join('\n');
}

export function renderSystemConnections(node: NodeEvaluation): string {
  const lines = [
    'Active Internet connections (including servers)',
    'Proto Recv-Q Send-Q  Local Address          Foreign Address        (state)',
    'tcp4       0      0  *.22                   *.*                    LISTEN',
    'tcp4       0      0  *.830                  *.*                    LISTEN',
  ];
  for (const peer of node.bgpPeers ?? []) {
    lines.push(
      `tcp4       0      0  ${(peer.localAddress ?? '*').padEnd(22)} ${`${peer.peerIp}.179`.padEnd(22)} ${peer.state === 'Established' ? 'ESTABLISHED' : 'SYN_SENT'}`,
    );
  }
  return lines.join('\n');
}

export function renderSystemAlarms(): string {
  return 'No alarms currently active';
}

export function renderEthernetSwitchingInterface(node: NodeEvaluation, targetIf?: string): string {
  const ports = Object.values(node.interfaces)
    .filter((i) => i.switchMode && (!targetIf || i.name === targetIf || `${i.name}.0` === targetIf))
    .sort((a, b) => a.name.localeCompare(b.name));

  if (ports.length === 0) return '(no Ethernet switching interfaces)';

  const lines: string[] = [
    'Routing Instance Name : default-switch',
    'Interface        State   Mode    Native  VLAN Members',
  ];
  for (const p of ports) {
    const st = p.stpState === 'BLK' ? 'blk' : p.linkUp ? 'up' : 'down';
    lines.push(
      `${`${p.name}.0`.padEnd(16)} ${st.padEnd(7)} ${(p.switchMode ?? 'access').padEnd(7)} ${String(p.nativeVlanId ?? '-').padEnd(7)} ${p.vlanMembers.join(', ') || 'default'}`,
    );
  }
  return lines.join('\n');
}

export function renderSpanningTreeBridge(node: NodeEvaluation): string {
  const b = node.stpBridge;
  if (!b) return 'Spanning tree is not enabled on this device.';
  return [
    'STP bridge parameters',
    'Routing instance name               : GLOBAL',
    'Context ID                          : 0',
    `Enabled protocol                    : ${b.enabled ? 'RSTP' : 'Disabled'}`,
    `  Root ID                           : ${b.rootPriority}.${b.rootMac}`,
    `  Root cost                         : ${b.rootCost}`,
    `  Root port                         : ${b.isRoot ? 'This bridge is the root' : (b.rootPort ?? 'none')}`,
    `  Bridge ID                         : ${b.bridgePriority}.${b.bridgeMac}`,
    '  Hello time                        : 2 seconds',
    '  Maximum age                       : 20 seconds',
    '  Forward delay                     : 15 seconds',
  ].join('\n');
}

export function renderSpanningTreeInterface(node: NodeEvaluation): string {
  const ports = node.stpPorts ?? [];
  if (ports.length === 0) return '(no spanning-tree interfaces)';
  const lines: string[] = [
    'Spanning tree interface parameters for instance 0',
    'Interface    Port ID    Designated      Designated         Port    State  Role',
    '                         port ID        bridge ID          Cost',
  ];
  for (const p of ports) {
    lines.push(
      `${p.interfaceName.padEnd(12)} ${`${p.priority}:1`.padEnd(10)} ${`${p.priority}:1`.padEnd(15)} ${(node.stpBridge ? `${node.stpBridge.bridgePriority}.${node.stpBridge.bridgeMac}` : '').padEnd(20)} ${String(p.cost).padEnd(7)} ${p.state.padEnd(6)} ${p.role}`,
    );
  }
  return lines.join('\n');
}

export function renderLacpInterfaces(node: NodeEvaluation, targetAe?: string): string {
  const bundles = (node.lacpBundles ?? []).filter((b) => !targetAe || b.bundleName === targetAe);
  if (bundles.length === 0) return '(no LACP aggregated interfaces configured)';
  const sections: string[] = [];
  for (const b of bundles) {
    const lines: string[] = [
      `Aggregated interface: ${b.bundleName} (${b.up ? 'Up' : 'Down'}, mode: ${b.mode}, min-links: ${b.minimumLinks}, active: ${b.activeLinks})`,
      '    LACP state:       Role   Exp   Def  Dist  Col  Syn  Aggr  Timeout  Activity',
    ];
    for (const m of b.members) {
      const cd = m.state === 'Collecting/Distributing';
      lines.push(
        `      ${m.interfaceName.padEnd(15)} ${m.role.padEnd(6)} No    No   ${cd ? 'Yes' : 'No '}   ${cd ? 'Yes' : 'No '}  ${cd ? 'Yes' : 'No '}  Yes   Fast     ${m.mode} (${m.state})`,
      );
    }
    sections.push(lines.join('\n'));
  }
  return sections.join('\n\n');
}

export function renderLldpNeighbors(node: NodeEvaluation): string {
  const list = node.lldpNeighbors ?? [];
  if (list.length === 0) return '(no LLDP neighbors discovered)';
  const lines: string[] = [
    'Local Interface    Parent Interface    Chassis Id          Port info          System Name',
  ];
  for (const n of list) {
    lines.push(
      `${n.localInterface.padEnd(18)} ${'-'.padEnd(19)} ${n.remoteChassisId.padEnd(19)} ${n.remotePortId.padEnd(18)} ${n.remoteSystemName}`,
    );
  }
  return lines.join('\n');
}

export function renderOperationalShowCommand(
  evalResult: EvaluationResult,
  nodeId: string,
  args: readonly string[],
  tick = 1,
): string | undefined {
  const node = evalResult.nodes[nodeId];
  if (!node) return undefined;

  const cmd = args[0];
  if (cmd === 'interfaces') {
    if (args[1] === 'terse' || args[1] === 'brief') {
      return renderInterfacesTerse(node);
    }
    if (args[1] === 'descriptions') {
      return renderInterfacesDescriptions(node);
    }
    if (args[1] === 'extensive' || args[1] === 'detail') {
      return renderInterfacesDetailed(node, args[2]);
    }
    return renderInterfacesDetailed(node, args[1]);
  }

  if (cmd === 'chassis') {
    if (args[1] === 'hardware') return renderChassisHardware(node);
    if (args[1] === 'fpc') return renderChassisFpc(node);
    if (args[1] === 'routing-engine') return renderChassisRoutingEngine(node);
    return renderChassisHardware(node);
  }

  if (cmd === 'route') {
    if (args[1] === 'forwarding-table') {
      let tbl: string | undefined;
      let dst: string | undefined;
      for (let i = 2; i < args.length; i += 1) {
        if (args[i] === 'table' && args[i + 1]) {
          tbl = args[++i];
        } else if (args[i] === 'destination' && args[i + 1]) {
          dst = args[++i];
        }
      }
      return renderRouteForwardingTable(node, tbl, dst);
    }
    if (args[1] === 'instance') {
      return renderRouteInstance(node);
    }
    if (args[1] === 'advertising-protocol' && args[2] === 'bgp' && args[3]) {
      return renderBgpAdjRoutes(node, 'advertising', args[3]);
    }
    if (args[1] === 'receive-protocol' && args[2] === 'bgp' && args[3]) {
      return renderBgpAdjRoutes(node, 'receive', args[3]);
    }

    let table: string | undefined;
    let protocol: string | undefined;
    let lookupTarget: string | undefined;
    let summary = false;
    let hidden = false;
    let extensive = false;

    for (let i = 1; i < args.length; i += 1) {
      const arg = args[i]!;
      if (arg === 'table' && args[i + 1]) {
        table = args[++i];
      } else if (arg === 'protocol' && args[i + 1]) {
        protocol = args[++i];
      } else if (arg === 'summary') {
        summary = true;
      } else if (arg === 'hidden') {
        hidden = true;
      } else if (arg === 'extensive' || arg === 'detail') {
        extensive = true;
      } else if (arg === 'terse') {
        // default terse layout
      } else if (!lookupTarget) {
        lookupTarget = arg;
      }
    }

    return renderRouteTable(node, {
      ...(table ? { table } : {}),
      ...(protocol ? { protocol } : {}),
      ...(lookupTarget ? { lookupTarget } : {}),
      ...(summary ? { summary } : {}),
      ...(hidden ? { hidden } : {}),
      ...(extensive ? { extensive } : {}),
    });
  }

  if (cmd === 'ospf') {
    if (args[1] === 'interface') return renderOspfInterface(node);
    if (args[1] === 'database') return renderOspfDatabase(node);
    if (args[1] === 'route') return renderRouteTable(node, { protocol: 'ospf' });
    if (args[1] === 'overview') {
      const areas = [...new Set((node.ospfInterfaces ?? []).map((i) => i.area))];
      return [
        `Instance: master`,
        `  Areas: ${areas.join(', ') || 'none'}`,
        `  Interfaces: ${(node.ospfInterfaces ?? []).length}, Full neighbors: ${(node.ospfNeighbors ?? []).filter((n) => n.state === 'Full').length}`,
      ].join('\n');
    }
    return renderOspfNeighbor(node);
  }

  if (cmd === 'bgp') {
    if (args[1] === 'neighbor') return renderBgpNeighbor(node, args[2]);
    return renderBgpSummary(node);
  }

  if (cmd === 'ipv6' && args[1] === 'neighbors') {
    return renderIpv6Neighbors(node);
  }

  if (cmd === 'vlans') {
    return renderVlans(node);
  }

  if (cmd === 'ethernet-switching') {
    if (args[1] === 'interface') {
      return renderEthernetSwitchingInterface(node, args[2]);
    }
    return renderEthernetSwitchingTable(node);
  }

  if (cmd === 'spanning-tree') {
    if (args[1] === 'interface') return renderSpanningTreeInterface(node);
    return renderSpanningTreeBridge(node);
  }

  if (cmd === 'lacp') {
    return renderLacpInterfaces(node, args[2]);
  }

  if (cmd === 'lldp') {
    if (args[1] === 'local-information') {
      return `Chassis ID: ${node.stpBridge?.bridgeMac ?? '02:00:00:00:00:01'}\nSystem name: ${node.hostname}`;
    }
    return renderLldpNeighbors(node);
  }

  if (cmd === 'arp') {
    return renderArp(node, args[1] === 'no-resolve');
  }

  if (cmd === 'firewall') {
    const filterName = args[1] === 'filter' ? args[2] : undefined;
    return renderFirewall(node, filterName);
  }

  if (cmd === 'monitor' && args[1] === 'interface' && args[2] === 'traffic') {
    return renderMonitorInterfaceTraffic(node, tick);
  }

  return undefined;
}
