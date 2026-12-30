import type { CommandNode } from '../commandTypes.ts';

function buildPolicyThenChildren(): readonly CommandNode[] {
  return [
    { keyword: 'accept', help: 'Accept matching route', executable: true },
    { keyword: 'reject', help: 'Reject matching route', executable: true },
    {
      keyword: 'next',
      help: 'Continue evaluation to next term or policy',
      children: [
        { keyword: 'term', help: 'Proceed to next term in policy', executable: true },
        { keyword: 'policy', help: 'Proceed to next policy in chain', executable: true },
      ],
    },
    {
      keyword: 'local-preference',
      help: 'Set BGP local preference',
      cardinality: 'single',
      syntaxKind: 'leaf-statement',
      children: [{ keyword: '<value>', help: 'Local preference (default 100)', isArg: true, argType: 'integer', executable: true }],
    },
    {
      keyword: 'metric',
      help: 'Set route metric / MED',
      cardinality: 'single',
      syntaxKind: 'leaf-statement',
      children: [{ keyword: '<value>', help: 'Metric value', isArg: true, argType: 'integer', executable: true }],
    },
    {
      keyword: 'preference',
      help: 'Set route preference (AD)',
      cardinality: 'single',
      syntaxKind: 'leaf-statement',
      children: [{ keyword: '<value>', help: 'Preference value', isArg: true, argType: 'integer', executable: true }],
    },
    {
      keyword: 'as-path-prepend',
      help: 'Prepend AS numbers to BGP AS-path',
      cardinality: 'single',
      syntaxKind: 'leaf-statement',
      children: [{ keyword: '<as-path>', help: 'AS numbers (e.g. "65001 65001")', isArg: true, argType: 'string', executable: true }],
    },
    {
      keyword: 'next-hop',
      help: 'Modify route next-hop',
      cardinality: 'single',
      syntaxKind: 'leaf-statement',
      children: [
        { keyword: 'self', help: 'Set next-hop to local router address', executable: true },
        { keyword: '<ip-address>', help: 'Explicit next-hop IP', isArg: true, argType: 'ip-address', executable: true },
      ],
    },
    {
      keyword: 'community',
      help: 'Modify BGP community list',
      children: [
        {
          keyword: 'add',
          help: 'Add named community',
          children: [{ keyword: '<community-name>', help: 'Community name', isArg: true, argType: 'string', executable: true }],
        },
        {
          keyword: 'set',
          help: 'Replace communities with named community',
          children: [{ keyword: '<community-name>', help: 'Community name', isArg: true, argType: 'string', executable: true }],
        },
        {
          keyword: 'delete',
          help: 'Remove named community',
          children: [{ keyword: '<community-name>', help: 'Community name', isArg: true, argType: 'string', executable: true }],
        },
      ],
    },
  ];
}

export const POLICY_OPTIONS_SCHEMA: CommandNode = {
  keyword: 'policy-options',
  help: 'Routing policy option configuration',
  cliExplorerPath: '[edit policy-options]',
  syntaxKind: 'container',
  children: [
    {
      keyword: 'prefix-list',
      help: 'Define a reusable list of IP prefixes',
      cliExplorerPath: '[edit policy-options prefix-list]',
      syntaxKind: 'named-block',
      children: [
        {
          keyword: '<list-name>',
          help: 'Prefix list name',
          isArg: true,
          argType: 'string',
          dynamicSource: 'prefix-list',
          children: [
            { keyword: '<cidr>', help: 'IPv4 or IPv6 CIDR prefix', isArg: true, argType: 'ip-cidr', executable: true },
          ],
        },
      ],
    },
    {
      keyword: 'as-path',
      help: 'Define a named BGP AS-path regular expression',
      cliExplorerPath: '[edit policy-options as-path]',
      children: [
        {
          keyword: '<name>',
          help: 'AS-path policy name',
          isArg: true,
          argType: 'string',
          children: [{ keyword: '<regex>', help: 'AS-path regex (e.g. "65002.*")', isArg: true, argType: 'string', executable: true }],
        },
      ],
    },
    {
      keyword: 'community',
      help: 'Define a named BGP community',
      cliExplorerPath: '[edit policy-options community]',
      children: [
        {
          keyword: '<name>',
          help: 'Community name',
          isArg: true,
          argType: 'string',
          children: [
            {
              keyword: 'members',
              help: 'Community member values (e.g. 65001:100)',
              cardinality: 'multi',
              syntaxKind: 'leaf-statement',
              children: [{ keyword: '<asn:value>', help: 'Community value', isArg: true, argType: 'string', executable: true }],
            },
          ],
        },
      ],
    },
    {
      keyword: 'policy-statement',
      help: 'Define a routing policy',
      cliExplorerPath: '[edit policy-options policy-statement]',
      syntaxKind: 'named-block',
      children: [
        {
          keyword: '<policy-name>',
          help: 'Policy name',
          isArg: true,
          argType: 'string',
          dynamicSource: 'policy',
          children: [
            {
              keyword: 'term',
              help: 'Policy evaluation term',
              syntaxKind: 'named-block',
              children: [
                {
                  keyword: '<term-name>',
                  help: 'Term identifier',
                  isArg: true,
                  argType: 'string',
                  children: [
                    {
                      keyword: 'from',
                      help: 'Match conditions',
                      children: [
                        {
                          keyword: 'protocol',
                          help: 'Match route protocol',
                          cardinality: 'multi',
                          syntaxKind: 'leaf-statement',
                          children: [
                            { keyword: 'static', help: 'Static routes', executable: true },
                            { keyword: 'direct', help: 'Directly connected routes', executable: true },
                            { keyword: 'local', help: 'Local interface routes', executable: true },
                            { keyword: 'ospf', help: 'OSPF routes', executable: true },
                            { keyword: 'bgp', help: 'BGP routes', executable: true },
                            { keyword: 'aggregate', help: 'Aggregate routes', executable: true },
                          ],
                        },
                        {
                          keyword: 'route-filter',
                          help: 'Match route prefix',
                          children: [
                            {
                              keyword: '<prefix>',
                              help: 'IPv4/IPv6 CIDR prefix',
                              isArg: true,
                              argType: 'ip-cidr',
                              children: [
                                { keyword: 'exact', help: 'Match exact prefix and length', executable: true },
                                { keyword: 'orlonger', help: 'Match prefix or more specific', executable: true },
                                { keyword: 'longer', help: 'Match strictly more specific prefixes', executable: true },
                                {
                                  keyword: 'upto',
                                  help: 'Match prefixes up to length /N',
                                  children: [{ keyword: '</N>', help: 'Max prefix length (e.g. /24)', isArg: true, argType: 'string', executable: true }],
                                },
                              ],
                            },
                          ],
                        },
                        {
                          keyword: 'prefix-list',
                          help: 'Match exact prefixes from named prefix-list',
                          cardinality: 'multi',
                          syntaxKind: 'leaf-statement',
                          children: [{ keyword: '<list-name>', help: 'Prefix list name', isArg: true, argType: 'string', dynamicSource: 'prefix-list', executable: true }],
                        },
                        {
                          keyword: 'prefix-list-filter',
                          help: 'Match prefixes from prefix-list with match type',
                          children: [
                            {
                              keyword: '<list-name>',
                              help: 'Prefix list name',
                              isArg: true,
                              argType: 'string',
                              dynamicSource: 'prefix-list',
                              children: [
                                { keyword: 'exact', help: 'Exact match', executable: true },
                                { keyword: 'orlonger', help: 'Prefix or longer match', executable: true },
                                { keyword: 'longer', help: 'Strictly longer match', executable: true },
                              ],
                            },
                          ],
                        },
                        {
                          keyword: 'as-path',
                          help: 'Match named AS-path regex',
                          cardinality: 'multi',
                          syntaxKind: 'leaf-statement',
                          children: [{ keyword: '<as-path-name>', help: 'AS-path name', isArg: true, argType: 'string', executable: true }],
                        },
                        {
                          keyword: 'community',
                          help: 'Match named BGP community',
                          cardinality: 'multi',
                          syntaxKind: 'leaf-statement',
                          children: [{ keyword: '<community-name>', help: 'Community name', isArg: true, argType: 'string', executable: true }],
                        },
                        {
                          keyword: 'neighbor',
                          help: 'Match advertising neighbor IP',
                          cardinality: 'multi',
                          syntaxKind: 'leaf-statement',
                          children: [{ keyword: '<ip-address>', help: 'Neighbor IP', isArg: true, argType: 'ip-address', executable: true }],
                        },
                      ],
                    },
                    {
                      keyword: 'then',
                      help: 'Policy actions',
                      children: buildPolicyThenChildren(),
                    },
                  ],
                },
              ],
            },
            {
              keyword: 'from',
              help: 'Default match conditions (single-term policy)',
              children: [
                {
                  keyword: 'protocol',
                  help: 'Match route protocol',
                  cardinality: 'multi',
                  syntaxKind: 'leaf-statement',
                  children: [
                    { keyword: 'static', help: 'Static routes', executable: true },
                    { keyword: 'direct', help: 'Direct routes', executable: true },
                    { keyword: 'local', help: 'Local routes', executable: true },
                    { keyword: 'ospf', help: 'OSPF routes', executable: true },
                    { keyword: 'bgp', help: 'BGP routes', executable: true },
                  ],
                },
              ],
            },
            {
              keyword: 'then',
              help: 'Default policy action',
              children: buildPolicyThenChildren(),
            },
          ],
        },
      ],
    },
  ],
};

function buildFirewallFilterChildren(cidrType: 'ipv4-cidr' | 'ipv6-cidr' | 'ip-cidr'): readonly CommandNode[] {
  return [
    {
      keyword: 'filter',
      help: 'Define a stateless firewall filter',
      syntaxKind: 'named-block',
      children: [
        {
          keyword: '<filter-name>',
          help: 'Filter name',
          isArg: true,
          argType: 'string',
          dynamicSource: 'filter',
          children: [
            {
              keyword: 'term',
              help: 'Define a filter term',
              syntaxKind: 'named-block',
              children: [
                {
                  keyword: '<term-name>',
                  help: 'Term name',
                  isArg: true,
                  argType: 'string',
                  children: [
                    {
                      keyword: 'from',
                      help: 'Match conditions',
                      children: [
                        {
                          keyword: 'source-address',
                          help: 'Match source prefix',
                          cardinality: 'multi',
                          syntaxKind: 'leaf-statement',
                          children: [{ keyword: '<cidr>', help: 'Source prefix', isArg: true, argType: cidrType, executable: true }],
                        },
                        {
                          keyword: 'destination-address',
                          help: 'Match destination prefix',
                          cardinality: 'multi',
                          syntaxKind: 'leaf-statement',
                          children: [{ keyword: '<cidr>', help: 'Destination prefix', isArg: true, argType: cidrType, executable: true }],
                        },
                        {
                          keyword: 'source-prefix-list',
                          help: 'Match source IP against named prefix-list',
                          cardinality: 'multi',
                          syntaxKind: 'leaf-statement',
                          children: [{ keyword: '<list-name>', help: 'Prefix list name', isArg: true, argType: 'string', dynamicSource: 'prefix-list', executable: true }],
                        },
                        {
                          keyword: 'destination-prefix-list',
                          help: 'Match destination IP against named prefix-list',
                          cardinality: 'multi',
                          syntaxKind: 'leaf-statement',
                          children: [{ keyword: '<list-name>', help: 'Prefix list name', isArg: true, argType: 'string', dynamicSource: 'prefix-list', executable: true }],
                        },
                        {
                          keyword: 'protocol',
                          help: 'Match L4 protocol',
                          cardinality: 'multi',
                          syntaxKind: 'leaf-statement',
                          children: [
                            { keyword: 'icmp', help: 'ICMP', executable: true },
                            { keyword: 'icmpv6', help: 'ICMPv6', executable: true },
                            { keyword: 'tcp', help: 'TCP', executable: true },
                            { keyword: 'udp', help: 'UDP', executable: true },
                            { keyword: 'ospf', help: 'OSPF', executable: true },
                            { keyword: 'gre', help: 'GRE', executable: true },
                          ],
                        },
                        {
                          keyword: 'destination-port',
                          help: 'Match destination TCP/UDP port',
                          cardinality: 'multi',
                          syntaxKind: 'leaf-statement',
                          children: [{ keyword: '<port>', help: 'Port number or name', isArg: true, argType: 'port', executable: true }],
                        },
                        {
                          keyword: 'source-port',
                          help: 'Match source TCP/UDP port',
                          cardinality: 'multi',
                          syntaxKind: 'leaf-statement',
                          children: [{ keyword: '<port>', help: 'Port number or name', isArg: true, argType: 'port', executable: true }],
                        },
                        {
                          keyword: 'port',
                          help: 'Match source or destination TCP/UDP port',
                          cardinality: 'multi',
                          syntaxKind: 'leaf-statement',
                          children: [{ keyword: '<port>', help: 'Port number or name', isArg: true, argType: 'port', executable: true }],
                        },
                        {
                          keyword: 'icmp-type',
                          help: 'Match ICMP type (echo-request, echo-reply, unreachable)',
                          cardinality: 'multi',
                          syntaxKind: 'leaf-statement',
                          children: [
                            { keyword: 'echo-request', help: 'ICMP echo request', executable: true },
                            { keyword: 'echo-reply', help: 'ICMP echo reply', executable: true },
                            { keyword: 'unreachable', help: 'ICMP destination unreachable', executable: true },
                            { keyword: 'time-exceeded', help: 'ICMP time exceeded', executable: true },
                          ],
                        },
                        { keyword: 'tcp-established', help: 'Match established TCP packets (ACK/RST)', executable: true },
                      ],
                    },
                    {
                      keyword: 'then',
                      help: 'Filter actions',
                      children: [
                        { keyword: 'accept', help: 'Accept packet', executable: true },
                        { keyword: 'discard', help: 'Silently drop packet', executable: true },
                        { keyword: 'reject', help: 'Drop packet and notify sender', executable: true },
                        { keyword: 'log', help: 'Log packet to syslog', executable: true },
                        { keyword: 'syslog', help: 'Log packet to system log', executable: true },
                        {
                          keyword: 'next',
                          help: 'Continue to next term',
                          children: [{ keyword: 'term', help: 'Evaluate next filter term', executable: true }],
                        },
                        {
                          keyword: 'count',
                          help: 'Increment named packet counter',
                          cardinality: 'single',
                          syntaxKind: 'leaf-statement',
                          children: [{ keyword: '<counter-name>', help: 'Counter name', isArg: true, argType: 'string', executable: true }],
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
  ];
}

export const FIREWALL_SCHEMA: CommandNode = {
  keyword: 'firewall',
  help: 'Stateless firewall filter configuration',
  cliExplorerPath: '[edit firewall]',
  syntaxKind: 'container',
  children: [
    {
      keyword: 'family',
      help: 'Protocol family for firewall filter',
      syntaxKind: 'named-block',
      children: [
        {
          keyword: 'inet',
          help: 'IPv4 firewall filters',
          children: buildFirewallFilterChildren('ipv4-cidr'),
        },
        {
          keyword: 'inet6',
          help: 'IPv6 firewall filters',
          children: buildFirewallFilterChildren('ipv6-cidr'),
        },
        {
          keyword: 'ethernet-switching',
          help: 'Layer 2 Ethernet switching firewall filters (EX ELS)',
          roles: ['switch'],
          children: buildFirewallFilterChildren('ip-cidr'),
        },
      ],
    },
  ],
};
