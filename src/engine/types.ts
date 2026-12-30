export type DeviceRole = 'router' | 'switch' | 'host';

export interface Position {
  readonly x: number;
  readonly y: number;
}

export interface LinkEndpoint {
  readonly nodeId: string;
  readonly ifName: string;
}

export interface LinkEdge {
  readonly id: string;
  readonly a: LinkEndpoint;
  readonly b: LinkEndpoint;
}

export interface ConfigNode {
  readonly children: Readonly<Record<string, ConfigNode>>;
  readonly order?: readonly string[];
  readonly isLeaf?: boolean;
  readonly annotation?: string;
  readonly inactive?: boolean;
  readonly protected?: boolean;
}

export interface SyslogEntry {
  readonly timestamp: number;
  readonly facility: string;
  readonly severity: 'info' | 'notice' | 'warning' | 'error';
  readonly message: string;
}

export interface RollbackEntry {
  readonly index: number;
  readonly timestamp: number;
  readonly user: string;
  readonly comment?: string;
  readonly tree: ConfigNode;
}

export interface CommitConfirmedState {
  readonly expiresAt: number;
  readonly rollbackTree: ConfigNode;
  readonly minutes: number;
}

export interface DeviceConfigState {
  readonly active: ConfigNode;
  readonly candidate: ConfigNode;
  readonly rollbacks: readonly RollbackEntry[];
  readonly rescue?: ConfigNode;
  readonly confirmedPending?: CommitConfirmedState;
  readonly syslog: readonly SyslogEntry[];
}

export interface HostRouteEntry {
  readonly destination: string;
  readonly via: string;
  readonly dev?: string;
}

export interface HostState {
  readonly ipv4?: string;
  readonly gateway?: string;
  readonly ipv6?: string;
  readonly ipv6Gateway?: string;
  readonly adminUp?: boolean;
  readonly routes?: readonly HostRouteEntry[];
  readonly mac?: string;
}

export interface DeviceNode {
  readonly id: string;
  readonly role: DeviceRole;
  readonly name: string;
  readonly position: Position;
  readonly interfaces: readonly string[];
  readonly config: DeviceConfigState;
  readonly hostState?: HostState;
  readonly files?: Readonly<Record<string, string>>;
}

export interface LabDocument {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly name: string;
  readonly nodes: readonly DeviceNode[];
  readonly links: readonly LinkEdge[];
  readonly activeLabId?: string;
}

export interface InterfaceState {
  readonly name: string;
  readonly adminUp: boolean;
  readonly linkUp: boolean;
  readonly description?: string;
  readonly mac: string;
  readonly mtu?: number;
  readonly ipv4Addresses: readonly string[];
  readonly ipv6Addresses: readonly string[];
  readonly switchMode?: 'access' | 'trunk';
  readonly vlanMembers: readonly number[];
  readonly nativeVlanId?: number;
  readonly vlanTagging?: boolean;
  readonly vlanId?: number;
  readonly parentIf?: string;
  readonly bundleName?: string;
  readonly memberInterfaces?: readonly string[];
  readonly lacpMode?: 'active' | 'passive';
  readonly lacpState?: 'Collecting/Distributing' | 'Detached' | 'Down';
  readonly rpfCheck?: 'strict' | 'loose';
  readonly routingInstance?: string;
  readonly stpRole?: 'ROOT' | 'DESG' | 'ALT' | 'DIS';
  readonly stpState?: 'FWD' | 'BLK' | 'DIS';
  readonly inputFilterV4?: string;
  readonly outputFilterV4?: string;
  readonly inputFilterV6?: string;
  readonly outputFilterV6?: string;
  readonly l2InputFilter?: string;
  readonly l2OutputFilter?: string;
  readonly peer?: LinkEndpoint;
  readonly rxPackets: number;
  readonly txPackets: number;
}

export type RoutingTableName =
  | 'inet.0'
  | 'inet6.0'
  | `${string}.inet.0`
  | `${string}.inet6.0`;

export type RouteProtocol =
  | 'Direct'
  | 'Local'
  | 'Static'
  | 'OSPF'
  | 'BGP'
  | 'Aggregate'
  | 'Generate';

export interface RouteEntry {
  readonly table: RoutingTableName;
  readonly instance?: string;
  readonly prefix: string;
  readonly protocol: RouteProtocol;
  readonly preference: number;
  readonly metric?: number;
  readonly nextHop?: string;
  readonly outInterface?: string;
  readonly active: boolean;
  readonly discard?: boolean;
  readonly reject?: boolean;
  readonly localPref?: number;
  readonly asPath?: readonly number[];
  readonly communities?: readonly string[];
  readonly origin?: 'I' | 'E' | '?';
  readonly peerIp?: string;
  readonly ospfArea?: string;
  readonly ospfType?: 'intra' | 'inter' | 'ext1' | 'ext2';
  readonly resolvedVia?: string;
}

export interface LacpMemberStatus {
  readonly interfaceName: string;
  readonly state: 'Collecting/Distributing' | 'Detached' | 'Down';
  readonly role: 'Actor' | 'Partner';
  readonly mode: 'active' | 'passive';
}

export interface LacpBundleState {
  readonly bundleName: string;
  readonly mode: 'active' | 'passive';
  readonly minimumLinks: number;
  readonly activeLinks: number;
  readonly up: boolean;
  readonly members: readonly LacpMemberStatus[];
}

export interface StpBridgeState {
  readonly enabled: boolean;
  readonly bridgePriority: number;
  readonly bridgeMac: string;
  readonly rootPriority: number;
  readonly rootMac: string;
  readonly rootCost: number;
  readonly rootPort?: string;
  readonly isRoot: boolean;
}

export interface StpPortState {
  readonly interfaceName: string;
  readonly role: 'ROOT' | 'DESG' | 'ALT' | 'DIS';
  readonly state: 'FWD' | 'BLK' | 'DIS';
  readonly cost: number;
  readonly priority: number;
  readonly edge: boolean;
  readonly linkType: 'P2P' | 'Shared';
}

export interface LldpNeighborEntry {
  readonly localInterface: string;
  readonly remoteNodeId: string;
  readonly remoteSystemName: string;
  readonly remoteChassisId: string;
  readonly remotePortId: string;
  readonly remotePortDescription?: string;
}

export interface OspfNeighborState {
  readonly instance: string;
  readonly address: string;
  readonly interfaceName: string;
  readonly state: 'Full' | '2Way' | 'Init' | 'Down';
  readonly routerId: string;
  readonly priority: number;
  readonly area: string;
  readonly deadTime: number;
  readonly role: 'DR' | 'BDR' | 'DRother' | 'P2P';
  readonly diagnostic?: string;
}

export interface OspfInterfaceState {
  readonly instance: string;
  readonly interfaceName: string;
  readonly area: string;
  readonly state: 'DR' | 'BDR' | 'DRother' | 'P2P' | 'Passive' | 'Down';
  readonly metric: number;
  readonly neighbors: number;
  readonly helloInterval: number;
  readonly deadInterval: number;
  readonly passive: boolean;
}

export interface OspfLsaSummary {
  readonly instance: string;
  readonly area: string;
  readonly type: 'Router' | 'Network' | 'Summary' | 'Extern';
  readonly lsaId: string;
  readonly advRouter: string;
  readonly metric: number;
}

export interface BgpPeerState {
  readonly instance: string;
  readonly groupName: string;
  readonly type: 'internal' | 'external';
  readonly peerIp: string;
  readonly peerAs: number;
  readonly localAs: number;
  readonly localAddress?: string;
  readonly state: 'Established' | 'Active' | 'Connect' | 'Idle';
  readonly receivedPrefixes: number;
  readonly activePrefixes: number;
  readonly advertisedPrefixes: number;
  readonly diagnostic?: string;
}

export interface BgpAdjRoute {
  readonly instance: string;
  readonly peerIp: string;
  readonly prefix: string;
  readonly nextHop: string;
  readonly localPref: number;
  readonly metric: number;
  readonly asPath: readonly number[];
  readonly communities: readonly string[];
  readonly origin: 'I' | 'E' | '?';
}

export interface RoutingInstanceEval {
  readonly name: string;
  readonly instanceType: 'virtual-router' | 'vrf';
  readonly interfaces: readonly string[];
  readonly tables: readonly RoutingTableName[];
  readonly routeDistinguisher?: string;
}

export interface VlanEntry {
  readonly name: string;
  readonly vlanId: number;
  readonly l3Interface?: string;
  readonly memberInterfaces: readonly string[];
}

export interface MacTableEntry {
  readonly vlanName: string;
  readonly vlanId: number;
  readonly mac: string;
  readonly interfaceName: string;
  readonly age: number;
}

export interface ArpEntry {
  readonly ip: string;
  readonly mac: string;
  readonly interfaceName: string;
  readonly hostname?: string;
}

export interface FirewallCounter {
  readonly filterName: string;
  readonly counterName: string;
  readonly family: 'inet' | 'inet6';
  readonly packets: number;
  readonly bytes: number;
}

export interface NodeEvaluation {
  readonly nodeId: string;
  readonly hostname: string;
  readonly role: DeviceRole;
  readonly interfaces: Readonly<Record<string, InterfaceState>>;
  readonly routes: readonly RouteEntry[];
  readonly vlans: readonly VlanEntry[];
  readonly macTable: readonly MacTableEntry[];
  readonly arpTable: readonly ArpEntry[];
  readonly firewallCounters: readonly FirewallCounter[];
  readonly lacpBundles?: readonly LacpBundleState[];
  readonly stpBridge?: StpBridgeState;
  readonly stpPorts?: readonly StpPortState[];
  readonly lldpNeighbors?: readonly LldpNeighborEntry[];
  readonly ospfNeighbors?: readonly OspfNeighborState[];
  readonly ospfInterfaces?: readonly OspfInterfaceState[];
  readonly ospfLsdb?: readonly OspfLsaSummary[];
  readonly bgpPeers?: readonly BgpPeerState[];
  readonly bgpAdjRibIn?: readonly BgpAdjRoute[];
  readonly bgpAdjRibOut?: readonly BgpAdjRoute[];
  readonly routingInstances?: readonly RoutingInstanceEval[];
}

export interface EvaluationResult {
  readonly timestamp: number;
  readonly nodes: Readonly<Record<string, NodeEvaluation>>;
  readonly linkUpById: Readonly<Record<string, boolean>>;
}

export type TraceAction =
  | 'originate'
  | 'l2-forward'
  | 'l3-route'
  | 'firewall-accept'
  | 'firewall-discard'
  | 'firewall-reject'
  | 'urpf-drop'
  | 'mtu-drop'
  | 'stp-drop'
  | 'deliver'
  | 'drop';

export interface TraceStep {
  readonly hop: number;
  readonly nodeId: string;
  readonly nodeName: string;
  readonly ingressIf?: string;
  readonly egressIf?: string;
  readonly vlanId?: number;
  readonly action: TraceAction;
  readonly detail: string;
  readonly ttl: number;
  readonly filterName?: string;
  readonly termName?: string;
}

export interface TraceResult {
  readonly reachable: boolean;
  readonly sourceNodeId: string;
  readonly sourceIp: string;
  readonly destinationIp: string;
  readonly family: 'inet' | 'inet6';
  readonly protocol: 'icmp' | 'tcp' | 'udp';
  readonly dstPort?: number;
  readonly steps: readonly TraceStep[];
  readonly failureReason?: string;
  readonly rttMs: number;
}

export type ArgType =
  | 'string'
  | 'ipv4-cidr'
  | 'ipv6-cidr'
  | 'ip-cidr'
  | 'ip-address'
  | 'interface'
  | 'vlan-id'
  | 'integer'
  | 'port'
  | 'protocol'
  | 'asn'
  | 'area-id'
  | 'mtu'
  | 'mac-address'
  | 'filename'
  | 'range';

export type CommandMode = 'operational' | 'configuration' | 'host';

export type SchemaSyntaxKind = 'container' | 'named-block' | 'leaf-statement' | 'flag';

export type SchemaDynamicSource =
  | 'interface'
  | 'vlan'
  | 'filter'
  | 'policy'
  | 'prefix-list'
  | 'routing-instance'
  | 'ospf-area'
  | 'bgp-group'
  | 'file'
  | 'group';

export interface CommandNode {
  readonly keyword: string;
  readonly help: string;
  readonly roles?: readonly DeviceRole[];
  readonly modes?: readonly CommandMode[];
  readonly isArg?: boolean;
  readonly argType?: ArgType;
  readonly argPlaceholder?: string;
  readonly executable?: boolean;
  readonly cliExplorerPath?: string;
  readonly cardinality?: 'single' | 'multi';
  readonly syntaxKind?: SchemaSyntaxKind;
  readonly dynamicSource?: SchemaDynamicSource;
  readonly legacyHint?: string;
  readonly children?: readonly CommandNode[];
}

export type LabAssertion =
  | {
      readonly id: string;
      readonly description: string;
      readonly hint: string;
      readonly type: 'config-exists';
      readonly nodeId: string;
      readonly path: readonly string[];
    }
  | {
      readonly id: string;
      readonly description: string;
      readonly hint: string;
      readonly type: 'config-absent';
      readonly nodeId: string;
      readonly path: readonly string[];
    }
  | {
      readonly id: string;
      readonly description: string;
      readonly hint: string;
      readonly type: 'has-rescue';
      readonly nodeId: string;
    }
  | {
      readonly id: string;
      readonly description: string;
      readonly hint: string;
      readonly type: 'has-rollback';
      readonly nodeId: string;
      readonly minCount: number;
    }
  | {
      readonly id: string;
      readonly description: string;
      readonly hint: string;
      readonly type: 'route-exists';
      readonly nodeId: string;
      readonly table: RoutingTableName;
      readonly prefix: string;
      readonly protocol?: RouteProtocol;
      readonly nextHop?: string;
    }
  | {
      readonly id: string;
      readonly description: string;
      readonly hint: string;
      readonly type: 'route-absent';
      readonly nodeId: string;
      readonly table: RoutingTableName;
      readonly prefix: string;
    }
  | {
      readonly id: string;
      readonly description: string;
      readonly hint: string;
      readonly type: 'vlan-member';
      readonly nodeId: string;
      readonly vlanId: number;
      readonly interfaceName: string;
    }
  | {
      readonly id: string;
      readonly description: string;
      readonly hint: string;
      readonly type: 'ospf-neighbor';
      readonly nodeId: string;
      readonly expectedFullCount: number;
      readonly neighborIp?: string;
    }
  | {
      readonly id: string;
      readonly description: string;
      readonly hint: string;
      readonly type: 'bgp-peer';
      readonly nodeId: string;
      readonly peerIp: string;
      readonly expectedState: 'Established';
    }
  | {
      readonly id: string;
      readonly description: string;
      readonly hint: string;
      readonly type: 'stp-role';
      readonly nodeId: string;
      readonly isRoot?: boolean;
      readonly interfaceName?: string;
      readonly expectedRole?: 'ROOT' | 'DESG' | 'ALT';
      readonly expectedState?: 'FWD' | 'BLK';
    }
  | {
      readonly id: string;
      readonly description: string;
      readonly hint: string;
      readonly type: 'lacp-up';
      readonly nodeId: string;
      readonly bundleName: string;
      readonly minActiveLinks?: number;
    }
  | {
      readonly id: string;
      readonly description: string;
      readonly hint: string;
      readonly type: 'lldp-neighbor';
      readonly nodeId: string;
      readonly localInterface: string;
      readonly remoteSystemName: string;
    }
  | {
      readonly id: string;
      readonly description: string;
      readonly hint: string;
      readonly type: 'ping';
      readonly fromNodeId: string;
      readonly sourceIp?: string;
      readonly destinationIp: string;
      readonly routingInstance?: string;
      readonly expectReachable: boolean;
      readonly protocol?: 'icmp' | 'tcp' | 'udp';
      readonly dstPort?: number;
    };

export interface LabPreset {
  readonly id: string;
  readonly title: string;
  readonly jnciaSection: string;
  readonly difficulty: 'Beginner' | 'Intermediate' | 'Advanced';
  readonly summary: string;
  readonly objectives: readonly string[];
  readonly document: LabDocument;
  readonly assertions: readonly LabAssertion[];
}

export interface AssertionResult {
  readonly id: string;
  readonly description: string;
  readonly passed: boolean;
  readonly pendingCommit?: boolean;
  readonly hint?: string;
  readonly detail: string;
}

export interface GradeReport {
  readonly labId: string;
  readonly passed: boolean;
  readonly score: number;
  readonly total: number;
  readonly results: readonly AssertionResult[];
}

export interface CommandResult {
  readonly output: string;
  readonly prompt: string;
  readonly didCommit: boolean;
  readonly error?: string;
}

export const DEVICE_ROLES: readonly DeviceRole[] = ['router', 'switch', 'host'] as const;

export function getDefaultInterfaces(role: DeviceRole): string[] {
  switch (role) {
    case 'router':
      return [
        'ge-0/0/0',
        'ge-0/0/1',
        'ge-0/0/2',
        'ge-0/0/3',
        'ge-0/0/4',
        'ge-0/0/5',
        'ge-0/0/6',
        'ge-0/0/7',
        'lo0',
      ];
    case 'switch':
      return [
        'ge-0/0/0',
        'ge-0/0/1',
        'ge-0/0/2',
        'ge-0/0/3',
        'ge-0/0/4',
        'ge-0/0/5',
        'ge-0/0/6',
        'ge-0/0/7',
        'ge-0/0/8',
        'ge-0/0/9',
        'ge-0/0/10',
        'ge-0/0/11',
        'irb',
      ];
    case 'host':
      return ['eth0'];
  }
}

export function createEmptyConfigNode(): ConfigNode {
  return { children: {} };
}

export function createEmptyDeviceConfig(): DeviceConfigState {
  return {
    active: createEmptyConfigNode(),
    candidate: createEmptyConfigNode(),
    rollbacks: [],
    syslog: [],
  };
}
