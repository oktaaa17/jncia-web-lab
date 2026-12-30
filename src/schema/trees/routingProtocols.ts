import type { CommandNode } from '../commandTypes.ts';
import { LLDP_PROTOCOL_SCHEMA, RSTP_PROTOCOL_SCHEMA } from './switching.ts';

function buildStaticRouteChildren(cidrType: 'ipv4-cidr' | 'ipv6-cidr'): readonly CommandNode[] {
  return [
    {
      keyword: 'route',
      help: 'Static destination prefix',
      syntaxKind: 'named-block',
      children: [
        {
          keyword: '<prefix>',
          help: cidrType === 'ipv4-cidr' ? 'IPv4 prefix (e.g. 0.0.0.0/0, 10.0.2.0/24)' : 'IPv6 prefix (e.g. ::/0)',
          isArg: true,
          argType: cidrType,
          children: [
            {
              keyword: 'next-hop',
              help: 'Next-hop IP address or interface',
              cardinality: 'multi',
              syntaxKind: 'leaf-statement',
              children: [{ keyword: '<ip-address>', help: 'Next-hop IP', isArg: true, argType: 'ip-address', executable: true }],
            },
            {
              keyword: 'qualified-next-hop',
              help: 'Floating backup next-hop with independent preference',
              cliExplorerPath: '[edit routing-options static route <p> qualified-next-hop]',
              syntaxKind: 'named-block',
              children: [
                {
                  keyword: '<ip-address>',
                  help: 'Backup next-hop IP',
                  isArg: true,
                  argType: 'ip-address',
                  executable: true,
                  children: [
                    {
                      keyword: 'preference',
                      help: 'Backup route preference',
                      cardinality: 'single',
                      syntaxKind: 'leaf-statement',
                      children: [{ keyword: '<preference>', help: 'Preference value', isArg: true, argType: 'integer', executable: true }],
                    },
                    {
                      keyword: 'metric',
                      help: 'Backup route metric',
                      cardinality: 'single',
                      syntaxKind: 'leaf-statement',
                      children: [{ keyword: '<metric>', help: 'Metric value', isArg: true, argType: 'integer', executable: true }],
                    },
                  ],
                },
              ],
            },
            {
              keyword: 'preference',
              help: 'Route preference (default 5)',
              cardinality: 'single',
              syntaxKind: 'leaf-statement',
              children: [{ keyword: '<preference>', help: 'Numeric preference', isArg: true, argType: 'integer', executable: true }],
            },
            {
              keyword: 'metric',
              help: 'Route metric',
              cardinality: 'single',
              syntaxKind: 'leaf-statement',
              children: [{ keyword: '<metric>', help: 'Numeric metric', isArg: true, argType: 'integer', executable: true }],
            },
            { keyword: 'resolve', help: 'Allow recursive next-hop resolution via routing table', executable: true },
            { keyword: 'no-readvertise', help: 'Do not redistribute this static route', executable: true },
            { keyword: 'discard', help: 'Drop packets silently', executable: true },
            { keyword: 'reject', help: 'Drop packets and send ICMP unreachable', executable: true },
          ],
        },
      ],
    },
  ];
}

export const ROUTING_OPTIONS_SCHEMA: CommandNode = {
  keyword: 'routing-options',
  help: 'Protocol-independent routing options',
  cliExplorerPath: '[edit routing-options]',
  syntaxKind: 'container',
  children: [
    {
      keyword: 'router-id',
      help: 'Router identifier (IPv4 address)',
      cliExplorerPath: '[edit routing-options router-id]',
      cardinality: 'single',
      syntaxKind: 'leaf-statement',
      children: [{ keyword: '<ipv4-address>', help: 'Router ID (e.g. 1.1.1.1)', isArg: true, argType: 'ip-address', executable: true }],
    },
    {
      keyword: 'autonomous-system',
      help: 'Local Autonomous System number',
      cliExplorerPath: '[edit routing-options autonomous-system]',
      cardinality: 'single',
      syntaxKind: 'leaf-statement',
      children: [{ keyword: '<asn>', help: 'AS number (1..4294967295)', isArg: true, argType: 'asn', executable: true }],
    },
    {
      keyword: 'static',
      help: 'Static IPv4 routes (inet.0)',
      cliExplorerPath: '[edit routing-options static]',
      children: buildStaticRouteChildren('ipv4-cidr'),
    },
    {
      keyword: 'aggregate',
      help: 'Aggregate summary routes',
      cliExplorerPath: '[edit routing-options aggregate]',
      children: [
        {
          keyword: 'route',
          help: 'Aggregate prefix',
          syntaxKind: 'named-block',
          children: [
            {
              keyword: '<ipv4-cidr>',
              help: 'Summary prefix',
              isArg: true,
              argType: 'ipv4-cidr',
              executable: true,
              children: [
                { keyword: 'discard', help: 'Discard unmatched traffic', executable: true },
                { keyword: 'reject', help: 'Reject unmatched traffic', executable: true },
              ],
            },
          ],
        },
      ],
    },
    {
      keyword: 'generate',
      help: 'Generated routes (default/summary with next-hop)',
      cliExplorerPath: '[edit routing-options generate]',
      children: [
        {
          keyword: 'route',
          help: 'Generated prefix',
          syntaxKind: 'named-block',
          children: [
            {
              keyword: '<ipv4-cidr>',
              help: 'Generated prefix',
              isArg: true,
              argType: 'ipv4-cidr',
              executable: true,
              children: [{ keyword: 'discard', help: 'Discard traffic', executable: true }],
            },
          ],
        },
      ],
    },
    {
      keyword: 'rib',
      help: 'Routing table specific options',
      syntaxKind: 'named-block',
      children: [
        {
          keyword: 'inet6.0',
          help: 'IPv6 unicast routing table',
          children: [
            {
              keyword: 'static',
              help: 'Static IPv6 routes',
              children: buildStaticRouteChildren('ipv6-cidr'),
            },
          ],
        },
      ],
    },
    {
      keyword: 'forwarding-table',
      help: 'Forwarding table export policy',
      children: [
        {
          keyword: 'export',
          help: 'Apply routing policy to forwarding table',
          cardinality: 'multi',
          syntaxKind: 'leaf-statement',
          children: [{ keyword: '<policy-name>', help: 'Routing policy name', isArg: true, argType: 'string', dynamicSource: 'policy', executable: true }],
        },
      ],
    },
  ],
};

function buildOspfSchema(keyword: 'ospf' | 'ospf3', help: string): CommandNode {
  return {
    keyword,
    help,
    cliExplorerPath: `[edit protocols ${keyword}]`,
    children: [
      {
        keyword: 'export',
        help: 'Export routing policy into OSPF (external Type-5)',
        cardinality: 'multi',
        syntaxKind: 'leaf-statement',
        children: [{ keyword: '<policy-name>', help: 'Policy name', isArg: true, argType: 'string', dynamicSource: 'policy', executable: true }],
      },
      {
        keyword: 'reference-bandwidth',
        help: 'Bandwidth for cost calculation (e.g. 10g, 100g)',
        cardinality: 'single',
        syntaxKind: 'leaf-statement',
        children: [{ keyword: '<bandwidth>', help: 'Bandwidth (e.g. 10g, 100g)', isArg: true, argType: 'string', executable: true }],
      },
      { keyword: 'overload', help: 'Set overload bit (transit avoidance)', executable: true },
      {
        keyword: 'area',
        help: 'Configure OSPF area',
        cliExplorerPath: `[edit protocols ${keyword} area]`,
        syntaxKind: 'named-block',
        children: [
          {
            keyword: '<area-id>',
            help: 'Area ID (e.g. 0.0.0.0, 0, 1)',
            isArg: true,
            argType: 'area-id',
            dynamicSource: 'ospf-area',
            children: [
              {
                keyword: 'stub',
                help: 'Configure area as stub area',
                executable: true,
                children: [{ keyword: 'no-summaries', help: 'Totally stubby area', executable: true }],
              },
              { keyword: 'nssa', help: 'Not-so-stubby area', executable: true },
              {
                keyword: 'interface',
                help: 'Enable OSPF on logical interface',
                syntaxKind: 'named-block',
                children: [
                  {
                    keyword: '<interface>',
                    help: 'Interface (e.g. ge-0/0/0.0, lo0.0, irb.10)',
                    isArg: true,
                    argType: 'interface',
                    dynamicSource: 'interface',
                    executable: true,
                    children: [
                      { keyword: 'passive', help: 'Advertise subnet without sending Hellos', executable: true },
                      { keyword: 'disable', help: 'Disable OSPF on interface', executable: true },
                      {
                        keyword: 'metric',
                        help: 'OSPF interface cost (1..65535)',
                        cardinality: 'single',
                        syntaxKind: 'leaf-statement',
                        children: [{ keyword: '<1..65535>', help: 'Metric cost', isArg: true, argType: 'integer', executable: true }],
                      },
                      {
                        keyword: 'priority',
                        help: 'DR election priority (0..255)',
                        cardinality: 'single',
                        syntaxKind: 'leaf-statement',
                        children: [{ keyword: '<0..255>', help: 'Router priority', isArg: true, argType: 'integer', executable: true }],
                      },
                      {
                        keyword: 'interface-type',
                        help: 'OSPF network type',
                        cardinality: 'single',
                        syntaxKind: 'leaf-statement',
                        children: [
                          { keyword: 'p2p', help: 'Point-to-point (no DR/BDR)', executable: true },
                          { keyword: 'nbma', help: 'Non-broadcast multi-access', executable: true },
                        ],
                      },
                      {
                        keyword: 'hello-interval',
                        help: 'Hello packet interval in seconds (default 10)',
                        cardinality: 'single',
                        syntaxKind: 'leaf-statement',
                        children: [{ keyword: '<seconds>', help: 'Hello interval', isArg: true, argType: 'integer', executable: true }],
                      },
                      {
                        keyword: 'dead-interval',
                        help: 'Dead timer interval in seconds (default 40)',
                        cardinality: 'single',
                        syntaxKind: 'leaf-statement',
                        children: [{ keyword: '<seconds>', help: 'Dead interval', isArg: true, argType: 'integer', executable: true }],
                      },
                      {
                        keyword: 'authentication',
                        help: 'OSPF neighbor authentication',
                        children: [
                          {
                            keyword: 'simple-password',
                            help: 'Cleartext OSPF password',
                            cardinality: 'single',
                            syntaxKind: 'leaf-statement',
                            children: [{ keyword: '<password>', help: 'Authentication key', isArg: true, argType: 'string', executable: true }],
                          },
                          {
                            keyword: 'md5',
                            help: 'MD5 key authentication',
                            children: [
                              {
                                keyword: '<key-id>',
                                help: 'Key ID (0..255)',
                                isArg: true,
                                argType: 'integer',
                                children: [
                                  {
                                    keyword: 'key',
                                    help: 'MD5 secret key',
                                    cardinality: 'single',
                                    syntaxKind: 'leaf-statement',
                                    children: [{ keyword: '<secret>', help: 'Key string', isArg: true, argType: 'string', executable: true }],
                                  },
                                ],
                              },
                            ],
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
}

function buildBgpPeerSharedOptions(): readonly CommandNode[] {
  return [
    {
      keyword: 'description',
      help: 'Text description',
      cardinality: 'single',
      syntaxKind: 'leaf-statement',
      children: [{ keyword: '<text>', help: 'Description', isArg: true, argType: 'string', executable: true }],
    },
    {
      keyword: 'local-address',
      help: 'Local IP address for BGP TCP session',
      cardinality: 'single',
      syntaxKind: 'leaf-statement',
      children: [{ keyword: '<ip-address>', help: 'Local IP', isArg: true, argType: 'ip-address', executable: true }],
    },
    {
      keyword: 'local-as',
      help: 'Override local AS number',
      cardinality: 'single',
      syntaxKind: 'leaf-statement',
      children: [{ keyword: '<asn>', help: 'AS number', isArg: true, argType: 'asn', executable: true }],
    },
    {
      keyword: 'peer-as',
      help: 'Remote peer Autonomous System number',
      cardinality: 'single',
      syntaxKind: 'leaf-statement',
      children: [{ keyword: '<asn>', help: 'Peer AS number', isArg: true, argType: 'asn', executable: true }],
    },
    {
      keyword: 'import',
      help: 'Inbound BGP routing policy',
      cardinality: 'multi',
      syntaxKind: 'leaf-statement',
      children: [{ keyword: '<policy-name>', help: 'Policy name', isArg: true, argType: 'string', dynamicSource: 'policy', executable: true }],
    },
    {
      keyword: 'export',
      help: 'Outbound BGP routing policy',
      cardinality: 'multi',
      syntaxKind: 'leaf-statement',
      children: [{ keyword: '<policy-name>', help: 'Policy name', isArg: true, argType: 'string', dynamicSource: 'policy', executable: true }],
    },
    {
      keyword: 'multihop',
      help: 'Configure eBGP multihop session',
      executable: true,
      children: [
        {
          keyword: 'ttl',
          help: 'TTL value for multihop packets',
          cardinality: 'single',
          syntaxKind: 'leaf-statement',
          children: [{ keyword: '<1..255>', help: 'TTL', isArg: true, argType: 'integer', executable: true }],
        },
      ],
    },
    {
      keyword: 'cluster',
      help: 'Route reflector cluster ID',
      cardinality: 'single',
      syntaxKind: 'leaf-statement',
      children: [{ keyword: '<ipv4-address>', help: 'Cluster ID', isArg: true, argType: 'ip-address', executable: true }],
    },
    { keyword: 'passive', help: 'Do not initiate active TCP open', executable: true },
    { keyword: 'shutdown', help: 'Administratively shut down BGP session', executable: true },
  ];
}

export const BGP_PROTOCOL_SCHEMA: CommandNode = {
  keyword: 'bgp',
  help: 'Border Gateway Protocol (eBGP / iBGP)',
  cliExplorerPath: '[edit protocols bgp]',
  children: [
    ...buildBgpPeerSharedOptions(),
    {
      keyword: 'group',
      help: 'Define a BGP peer group',
      cliExplorerPath: '[edit protocols bgp group]',
      syntaxKind: 'named-block',
      children: [
        {
          keyword: '<group-name>',
          help: 'BGP group name',
          isArg: true,
          argType: 'string',
          dynamicSource: 'bgp-group',
          children: [
            {
              keyword: 'type',
              help: 'BGP group type (internal or external)',
              cardinality: 'single',
              syntaxKind: 'leaf-statement',
              children: [
                { keyword: 'internal', help: 'iBGP peer group', executable: true },
                { keyword: 'external', help: 'eBGP peer group', executable: true },
              ],
            },
            ...buildBgpPeerSharedOptions(),
            {
              keyword: 'neighbor',
              help: 'Configure BGP neighbor IP',
              syntaxKind: 'named-block',
              children: [
                {
                  keyword: '<ip-address>',
                  help: 'Neighbor IPv4/IPv6 address',
                  isArg: true,
                  argType: 'ip-address',
                  executable: true,
                  children: buildBgpPeerSharedOptions(),
                },
              ],
            },
          ],
        },
      ],
    },
  ],
};

export const PROTOCOLS_SCHEMA: CommandNode = {
  keyword: 'protocols',
  help: 'Routing and switching protocol configuration',
  cliExplorerPath: '[edit protocols]',
  syntaxKind: 'container',
  children: [
    buildOspfSchema('ospf', 'Open Shortest Path First version 2 (IPv4)'),
    buildOspfSchema('ospf3', 'Open Shortest Path First version 3 (IPv6)'),
    BGP_PROTOCOL_SCHEMA,
    RSTP_PROTOCOL_SCHEMA,
    LLDP_PROTOCOL_SCHEMA,
  ],
};

export const ROUTING_INSTANCES_SCHEMA: CommandNode = {
  keyword: 'routing-instances',
  help: 'Routing instance (virtual-router / VRF) configuration',
  cliExplorerPath: '[edit routing-instances]',
  syntaxKind: 'container',
  children: [
    {
      keyword: '<instance-name>',
      help: 'Routing instance name',
      isArg: true,
      argType: 'string',
      dynamicSource: 'routing-instance',
      children: [
        {
          keyword: 'description',
          help: 'Routing instance description',
          cardinality: 'single',
          syntaxKind: 'leaf-statement',
          children: [{ keyword: '<text>', help: 'Description', isArg: true, argType: 'string', executable: true }],
        },
        {
          keyword: 'instance-type',
          help: 'Type of routing instance',
          cliExplorerPath: '[edit routing-instances <name> instance-type]',
          cardinality: 'single',
          syntaxKind: 'leaf-statement',
          children: [
            { keyword: 'virtual-router', help: 'Isolated L3 virtual routing table', executable: true },
            { keyword: 'vrf', help: 'VPN routing and forwarding instance', executable: true },
          ],
        },
        {
          keyword: 'interface',
          help: 'Bind logical interface to this routing instance',
          cardinality: 'multi',
          syntaxKind: 'leaf-statement',
          children: [{ keyword: '<interface>', help: 'Logical interface (e.g. ge-0/0/0.0, irb.10)', isArg: true, argType: 'interface', dynamicSource: 'interface', executable: true }],
        },
        {
          keyword: 'route-distinguisher',
          help: 'VRF route distinguisher (e.g. 65001:100)',
          cardinality: 'single',
          syntaxKind: 'leaf-statement',
          children: [{ keyword: '<rd>', help: 'Route distinguisher', isArg: true, argType: 'string', executable: true }],
        },
        {
          keyword: 'vrf-target',
          help: 'VRF target community (e.g. target:65001:100)',
          cardinality: 'single',
          syntaxKind: 'leaf-statement',
          children: [{ keyword: '<target>', help: 'VRF target', isArg: true, argType: 'string', executable: true }],
        },
        ROUTING_OPTIONS_SCHEMA,
        PROTOCOLS_SCHEMA,
      ],
    },
  ],
};
