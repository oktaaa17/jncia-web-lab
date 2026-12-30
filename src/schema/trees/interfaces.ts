import type { CommandNode } from '../commandTypes.ts';

function buildFilterBinding(): readonly CommandNode[] {
  return [
    {
      keyword: 'input',
      help: 'Filter applied to incoming packets',
      cardinality: 'single',
      syntaxKind: 'leaf-statement',
      children: [{ keyword: '<filter-name>', help: 'Firewall filter name', isArg: true, argType: 'string', dynamicSource: 'filter', executable: true }],
    },
    {
      keyword: 'output',
      help: 'Filter applied to outgoing packets',
      cardinality: 'single',
      syntaxKind: 'leaf-statement',
      children: [{ keyword: '<filter-name>', help: 'Firewall filter name', isArg: true, argType: 'string', dynamicSource: 'filter', executable: true }],
    },
  ];
}

function buildRpfCheckNode(): CommandNode {
  return {
    keyword: 'rpf-check',
    help: 'Enable Unicast Reverse Path Forwarding (uRPF)',
    cliExplorerPath: '[edit interfaces <name> unit <n> family inet rpf-check]',
    executable: true,
    children: [
      {
        keyword: 'mode',
        help: 'uRPF check mode',
        cardinality: 'single',
        syntaxKind: 'leaf-statement',
        children: [{ keyword: 'loose', help: 'Loose uRPF mode (any route to source)', executable: true }],
      },
    ],
  };
}

function buildUnitChildren(): readonly CommandNode[] {
  return [
    {
      keyword: 'description',
      help: 'Text description of logical unit',
      cardinality: 'single',
      syntaxKind: 'leaf-statement',
      children: [{ keyword: '<text>', help: 'Unit description', isArg: true, argType: 'string', executable: true }],
    },
    {
      keyword: 'disable',
      help: 'Administratively disable logical unit',
      syntaxKind: 'flag',
      executable: true,
    },
    {
      keyword: 'vlan-id',
      help: 'IEEE 802.1Q VLAN tag ID for tagged sub-interface (ROAS)',
      cliExplorerPath: '[edit interfaces <name> unit <n> vlan-id]',
      cardinality: 'single',
      syntaxKind: 'leaf-statement',
      children: [{ keyword: '<1..4094>', help: 'VLAN ID (1..4094)', isArg: true, argType: 'vlan-id', executable: true }],
    },
    {
      keyword: 'family',
      help: 'Protocol family',
      syntaxKind: 'named-block',
      children: [
        {
          keyword: 'inet',
          help: 'IPv4 protocol parameters',
          executable: true,
          children: [
            {
              keyword: 'address',
              help: 'Interface IPv4 address/prefix',
              cardinality: 'multi',
              syntaxKind: 'leaf-statement',
              children: [
                {
                  keyword: '<ipv4-cidr>',
                  help: 'IPv4 address with prefix (e.g. 10.0.1.1/24)',
                  isArg: true,
                  argType: 'ipv4-cidr',
                  executable: true,
                  children: [
                    { keyword: 'primary', help: 'Candidate primary address', executable: true },
                    { keyword: 'preferred', help: 'Preferred source address', executable: true },
                  ],
                },
              ],
            },
            {
              keyword: 'mtu',
              help: 'Protocol family inet MTU',
              cardinality: 'single',
              syntaxKind: 'leaf-statement',
              children: [{ keyword: '<256..9192>', help: 'MTU in bytes', isArg: true, argType: 'mtu', executable: true }],
            },
            buildRpfCheckNode(),
            {
              keyword: 'filter',
              help: 'Stateless IPv4 firewall filter binding',
              children: buildFilterBinding(),
            },
          ],
        },
        {
          keyword: 'inet6',
          help: 'IPv6 protocol parameters',
          executable: true,
          children: [
            {
              keyword: 'address',
              help: 'Interface IPv6 address/prefix',
              cardinality: 'multi',
              syntaxKind: 'leaf-statement',
              children: [
                { keyword: '<ipv6-cidr>', help: 'IPv6 address with prefix (e.g. 2001:db8:1::1/64)', isArg: true, argType: 'ipv6-cidr', executable: true },
              ],
            },
            buildRpfCheckNode(),
            {
              keyword: 'filter',
              help: 'Stateless IPv6 firewall filter binding',
              children: buildFilterBinding(),
            },
          ],
        },
        {
          keyword: 'ethernet-switching',
          help: 'Layer 2 Ethernet switching parameters (ELS)',
          cliExplorerPath: '[edit interfaces <name> unit 0 family ethernet-switching]',
          roles: ['switch'],
          executable: true,
          children: [
            {
              keyword: 'interface-mode',
              help: 'Switch port mode (access or trunk)',
              cardinality: 'single',
              syntaxKind: 'leaf-statement',
              children: [
                { keyword: 'access', help: 'Single-VLAN untagged access port', executable: true },
                { keyword: 'trunk', help: 'Multi-VLAN 802.1Q trunk port', executable: true },
              ],
            },
            {
              keyword: 'vlan',
              help: 'VLAN membership',
              children: [
                {
                  keyword: 'members',
                  help: 'VLAN name, ID, or all (supports [ v1 v2 ])',
                  cardinality: 'multi',
                  syntaxKind: 'leaf-statement',
                  children: [{ keyword: '<vlan-name>', help: 'VLAN name, ID, or all', isArg: true, argType: 'string', dynamicSource: 'vlan', executable: true }],
                },
              ],
            },
            {
              keyword: 'storm-control',
              help: 'Storm control profile',
              cardinality: 'single',
              syntaxKind: 'leaf-statement',
              children: [{ keyword: '<profile>', help: 'Storm control profile name', isArg: true, argType: 'string', executable: true }],
            },
            {
              keyword: 'filter',
              help: 'Layer 2 stateless firewall filter binding',
              children: buildFilterBinding(),
            },
          ],
        },
      ],
    },
  ];
}

function buildPhysicalInterfaceBody(): readonly CommandNode[] {
  const etherLagChild: readonly CommandNode[] = [
    {
      keyword: '802.3ad',
      help: 'Bind member interface to Aggregated Ethernet bundle (e.g. ae0)',
      cardinality: 'single',
      syntaxKind: 'leaf-statement',
      children: [{ keyword: '<aeX>', help: 'Aggregated Ethernet name (ae0..ae7)', isArg: true, argType: 'interface', executable: true }],
    },
  ];

  return [
    {
      keyword: 'description',
      help: 'Text description of interface',
      cardinality: 'single',
      syntaxKind: 'leaf-statement',
      children: [{ keyword: '<text>', help: 'Interface description', isArg: true, argType: 'string', executable: true }],
    },
    {
      keyword: 'disable',
      help: 'Administratively disable this interface',
      syntaxKind: 'flag',
      executable: true,
    },
    {
      keyword: 'mtu',
      help: 'Maximum transmission unit (bytes, 256..9192)',
      cliExplorerPath: '[edit interfaces <name> mtu]',
      cardinality: 'single',
      syntaxKind: 'leaf-statement',
      children: [{ keyword: '<256..9192>', help: 'MTU in bytes', isArg: true, argType: 'mtu', executable: true }],
    },
    {
      keyword: 'speed',
      help: 'Link speed (e.g. 1g, 100m, auto)',
      cardinality: 'single',
      syntaxKind: 'leaf-statement',
      children: [
        { keyword: '10m', help: '10 Mbps', executable: true },
        { keyword: '100m', help: '100 Mbps', executable: true },
        { keyword: '1g', help: '1 Gbps', executable: true },
        { keyword: '10g', help: '10 Gbps', executable: true },
        { keyword: 'auto', help: 'Auto-negotiate speed', executable: true },
      ],
    },
    {
      keyword: 'link-mode',
      help: 'Link duplex mode',
      cardinality: 'single',
      syntaxKind: 'leaf-statement',
      children: [
        { keyword: 'full-duplex', help: 'Full duplex', executable: true },
        { keyword: 'half-duplex', help: 'Half duplex', executable: true },
        { keyword: 'automatic', help: 'Auto duplex', executable: true },
      ],
    },
    {
      keyword: 'vlan-tagging',
      help: 'Enable IEEE 802.1Q VLAN tagging for multi-unit sub-interfaces',
      cliExplorerPath: '[edit interfaces <name> vlan-tagging]',
      syntaxKind: 'flag',
      executable: true,
    },
    {
      keyword: 'flexible-vlan-tagging',
      help: 'Enable single and dual 802.1Q VLAN tagging',
      syntaxKind: 'flag',
      executable: true,
    },
    {
      keyword: 'encapsulation',
      help: 'Physical link-layer encapsulation',
      cardinality: 'single',
      syntaxKind: 'leaf-statement',
      children: [
        { keyword: 'flexible-ethernet-services', help: 'Flexible Ethernet services', executable: true },
        { keyword: 'ethernet-vlan', help: '802.1Q VLAN encapsulation', executable: true },
      ],
    },
    {
      keyword: 'native-vlan-id',
      help: 'Native VLAN ID for untagged frames on trunk',
      cliExplorerPath: '[edit interfaces <name> native-vlan-id]',
      cardinality: 'single',
      syntaxKind: 'leaf-statement',
      children: [{ keyword: '<1..4094>', help: 'VLAN ID (1..4094)', isArg: true, argType: 'vlan-id', executable: true }],
    },
    {
      keyword: 'ether-options',
      help: 'Ethernet interface options (EX/QFX ELS)',
      cliExplorerPath: '[edit interfaces <name> ether-options]',
      children: etherLagChild,
    },
    {
      keyword: 'gigether-options',
      help: 'Gigabit Ethernet interface options (MX Router)',
      cliExplorerPath: '[edit interfaces <name> gigether-options]',
      children: etherLagChild,
    },
    {
      keyword: 'aggregated-ether-options',
      help: 'Aggregated Ethernet (LAG/LACP) options',
      cliExplorerPath: '[edit interfaces aeX aggregated-ether-options]',
      children: [
        {
          keyword: 'lacp',
          help: 'Link Aggregation Control Protocol (802.3ad)',
          children: [
            { keyword: 'active', help: 'Initiate LACP negotiation', executable: true },
            { keyword: 'passive', help: 'Respond to LACP negotiation', executable: true },
            {
              keyword: 'periodic',
              help: 'LACP PDU transmission interval',
              cardinality: 'single',
              syntaxKind: 'leaf-statement',
              children: [
                { keyword: 'fast', help: 'Every 1 second', executable: true },
                { keyword: 'slow', help: 'Every 30 seconds', executable: true },
              ],
            },
          ],
        },
        {
          keyword: 'minimum-links',
          help: 'Minimum number of active member links for bundle up',
          cardinality: 'single',
          syntaxKind: 'leaf-statement',
          children: [{ keyword: '<1..64>', help: 'Minimum active links', isArg: true, argType: 'integer', executable: true }],
        },
        {
          keyword: 'link-speed',
          help: 'Member link speed',
          cardinality: 'single',
          syntaxKind: 'leaf-statement',
          children: [
            { keyword: '1g', help: '1 Gbps links', executable: true },
            { keyword: '10g', help: '10 Gbps links', executable: true },
            { keyword: 'mixed', help: 'Mixed link speeds', executable: true },
          ],
        },
      ],
    },
    {
      keyword: 'unit',
      help: 'Logical interface unit',
      syntaxKind: 'named-block',
      children: [
        {
          keyword: '<unit-number>',
          help: 'Logical unit number (e.g. 0, 10, 20)',
          isArg: true,
          argType: 'integer',
          children: buildUnitChildren(),
        },
      ],
    },
  ];
}

export const INTERFACES_SCHEMA: CommandNode = {
  keyword: 'interfaces',
  help: 'Interface configuration',
  cliExplorerPath: '[edit interfaces]',
  syntaxKind: 'container',
  children: [
    {
      keyword: 'interface-range',
      help: 'Define a group of interfaces sharing common configuration',
      cliExplorerPath: '[edit interfaces interface-range]',
      syntaxKind: 'named-block',
      children: [
        {
          keyword: '<range-name>',
          help: 'Interface range name',
          isArg: true,
          argType: 'string',
          children: [
            {
              keyword: 'member',
              help: 'Add interface or wildcard pattern to range',
              cardinality: 'multi',
              syntaxKind: 'leaf-statement',
              children: [{ keyword: '<interface>', help: 'Interface name or pattern', isArg: true, argType: 'string', executable: true }],
            },
            {
              keyword: 'member-range',
              help: 'Add contiguous range of interfaces',
              children: [
                {
                  keyword: '<start-interface>',
                  help: 'Start interface (e.g. ge-0/0/0)',
                  isArg: true,
                  argType: 'interface',
                  children: [
                    {
                      keyword: 'to',
                      help: 'End of interface range',
                      children: [
                        { keyword: '<end-interface>', help: 'End interface (e.g. ge-0/0/5)', isArg: true, argType: 'interface', executable: true },
                      ],
                    },
                  ],
                },
              ],
            },
            ...buildPhysicalInterfaceBody(),
          ],
        },
      ],
    },
    {
      keyword: '<interface-name>',
      help: 'Physical or logical interface (e.g. ge-0/0/0, ae0, lo0, irb)',
      isArg: true,
      argType: 'interface',
      dynamicSource: 'interface',
      children: buildPhysicalInterfaceBody(),
    },
  ],
};
