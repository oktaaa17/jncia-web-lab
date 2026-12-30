import type { CommandNode } from '../commandTypes.ts';

export const VLANS_SCHEMA: CommandNode = {
  keyword: 'vlans',
  help: 'VLAN configuration (EX/QFX ELS)',
  cliExplorerPath: '[edit vlans]',
  roles: ['switch'],
  syntaxKind: 'container',
  children: [
    {
      keyword: '<vlan-name>',
      help: 'VLAN name',
      isArg: true,
      argType: 'string',
      dynamicSource: 'vlan',
      children: [
        {
          keyword: 'description',
          help: 'Text description of VLAN',
          cardinality: 'single',
          syntaxKind: 'leaf-statement',
          children: [{ keyword: '<text>', help: 'VLAN description', isArg: true, argType: 'string', executable: true }],
        },
        {
          keyword: 'vlan-id',
          help: 'IEEE 802.1Q VLAN identifier (1..4094 or none)',
          cliExplorerPath: '[edit vlans <name> vlan-id]',
          cardinality: 'single',
          syntaxKind: 'leaf-statement',
          children: [
            { keyword: 'none', help: 'No VLAN tag ID', executable: true },
            { keyword: '<1..4094>', help: 'VLAN ID', isArg: true, argType: 'vlan-id', executable: true },
          ],
        },
        {
          keyword: 'l3-interface',
          help: 'Layer 3 IRB interface (e.g. irb.10)',
          cliExplorerPath: '[edit vlans <name> l3-interface]',
          cardinality: 'single',
          syntaxKind: 'leaf-statement',
          children: [{ keyword: '<irb.unit>', help: 'IRB logical interface', isArg: true, argType: 'interface', executable: true }],
        },
        {
          keyword: 'interface',
          help: 'Explicit member interface binding',
          cardinality: 'multi',
          syntaxKind: 'leaf-statement',
          children: [{ keyword: '<interface>', help: 'Logical interface (e.g. ge-0/0/0.0)', isArg: true, argType: 'interface', dynamicSource: 'interface', executable: true }],
        },
      ],
    },
  ],
};

export const SWITCH_OPTIONS_SCHEMA: CommandNode = {
  keyword: 'switch-options',
  help: 'Global Layer 2 Ethernet switching options (EX/QFX ELS)',
  cliExplorerPath: '[edit switch-options]',
  roles: ['switch'],
  syntaxKind: 'container',
  children: [
    {
      keyword: 'interface',
      help: 'Per-interface switching options',
      syntaxKind: 'named-block',
      children: [
        {
          keyword: '<interface-name>',
          help: 'Switch interface (e.g. ge-0/0/0.0)',
          isArg: true,
          argType: 'interface',
          dynamicSource: 'interface',
          children: [
            {
              keyword: 'interface-mac-limit',
              help: 'Maximum number of MAC addresses learned on interface',
              cliExplorerPath: '[edit switch-options interface <if> interface-mac-limit]',
              children: [
                {
                  keyword: '<limit>',
                  help: 'Maximum MAC count (1..65535)',
                  isArg: true,
                  argType: 'integer',
                  executable: true,
                  children: [
                    {
                      keyword: 'packet-action',
                      help: 'Action when MAC limit is exceeded',
                      cardinality: 'single',
                      syntaxKind: 'leaf-statement',
                      children: [
                        { keyword: 'drop', help: 'Drop packets from new MACs', executable: true },
                        { keyword: 'drop-and-log', help: 'Drop packets and write syslog warning', executable: true },
                        { keyword: 'shutdown', help: 'Disable interface on violation', executable: true },
                      ],
                    },
                  ],
                },
              ],
            },
            { keyword: 'persistent-mac', help: 'Enable sticky/persistent MAC learning', executable: true },
          ],
        },
      ],
    },
    {
      keyword: 'mac-table-size',
      help: 'Global MAC table limit',
      children: [{ keyword: '<limit>', help: 'Global MAC entry limit', isArg: true, argType: 'integer', executable: true }],
    },
    {
      keyword: 'voip',
      help: 'VoIP VLAN options',
      children: [
        {
          keyword: 'interface',
          help: 'VoIP interface',
          syntaxKind: 'named-block',
          children: [
            {
              keyword: '<interface-name>',
              help: 'Access interface',
              isArg: true,
              argType: 'interface',
              children: [
                {
                  keyword: 'vlan',
                  help: 'Voice VLAN name',
                  cardinality: 'single',
                  syntaxKind: 'leaf-statement',
                  children: [{ keyword: '<vlan-name>', help: 'VLAN name', isArg: true, argType: 'string', dynamicSource: 'vlan', executable: true }],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
};

export const RSTP_PROTOCOL_SCHEMA: CommandNode = {
  keyword: 'rstp',
  help: 'Rapid Spanning Tree Protocol (IEEE 802.1w)',
  cliExplorerPath: '[edit protocols rstp]',
  roles: ['switch'],
  executable: true,
  children: [
    {
      keyword: 'bridge-priority',
      help: 'Bridge priority (0..61440 in increments of 4096)',
      cliExplorerPath: '[edit protocols rstp bridge-priority]',
      cardinality: 'single',
      syntaxKind: 'leaf-statement',
      children: [{ keyword: '<0..61440>', help: 'Bridge priority (e.g. 4k, 8k, 4096, 32768)', isArg: true, argType: 'string', executable: true }],
    },
    {
      keyword: 'max-age',
      help: 'Maximum age of BPDU information (6..40 seconds)',
      cardinality: 'single',
      syntaxKind: 'leaf-statement',
      children: [{ keyword: '<6..40>', help: 'Seconds', isArg: true, argType: 'integer', executable: true }],
    },
    {
      keyword: 'hello-time',
      help: 'BPDU hello interval (1..10 seconds)',
      cardinality: 'single',
      syntaxKind: 'leaf-statement',
      children: [{ keyword: '<1..10>', help: 'Seconds', isArg: true, argType: 'integer', executable: true }],
    },
    {
      keyword: 'forward-delay',
      help: 'Forwarding state delay (4..30 seconds)',
      cardinality: 'single',
      syntaxKind: 'leaf-statement',
      children: [{ keyword: '<4..30>', help: 'Seconds', isArg: true, argType: 'integer', executable: true }],
    },
    { keyword: 'bpdu-block-on-edge', help: 'Block edge ports that receive BPDUs', executable: true },
    {
      keyword: 'interface',
      help: 'RSTP interface configuration',
      syntaxKind: 'named-block',
      children: [
        {
          keyword: '<interface-name>',
          help: 'Interface name or all',
          isArg: true,
          argType: 'interface',
          dynamicSource: 'interface',
          executable: true,
          children: [
            {
              keyword: 'cost',
              help: 'Port path cost (1..200000000)',
              cardinality: 'single',
              syntaxKind: 'leaf-statement',
              children: [{ keyword: '<cost>', help: 'Path cost', isArg: true, argType: 'integer', executable: true }],
            },
            {
              keyword: 'priority',
              help: 'Port priority (0..240)',
              cardinality: 'single',
              syntaxKind: 'leaf-statement',
              children: [{ keyword: '<priority>', help: 'Port priority', isArg: true, argType: 'integer', executable: true }],
            },
            {
              keyword: 'mode',
              help: 'Link type',
              cardinality: 'single',
              syntaxKind: 'leaf-statement',
              children: [
                { keyword: 'point-to-point', help: 'Point-to-point link', executable: true },
                { keyword: 'shared', help: 'Shared media link', executable: true },
              ],
            },
            { keyword: 'edge', help: 'Mark port as RSTP edge (PortFast)', executable: true },
            { keyword: 'disable', help: 'Disable RSTP on this interface', executable: true },
          ],
        },
      ],
    },
  ],
};

export const LLDP_PROTOCOL_SCHEMA: CommandNode = {
  keyword: 'lldp',
  help: 'Link Layer Discovery Protocol (IEEE 802.1AB)',
  cliExplorerPath: '[edit protocols lldp]',
  executable: true,
  children: [
    {
      keyword: 'advertisement-interval',
      help: 'Interval between LLDP advertisements (5..32768 sec)',
      cardinality: 'single',
      syntaxKind: 'leaf-statement',
      children: [{ keyword: '<seconds>', help: 'Advertisement interval', isArg: true, argType: 'integer', executable: true }],
    },
    {
      keyword: 'hold-multiplier',
      help: 'TTL hold multiplier (2..10)',
      cardinality: 'single',
      syntaxKind: 'leaf-statement',
      children: [{ keyword: '<2..10>', help: 'Hold multiplier', isArg: true, argType: 'integer', executable: true }],
    },
    {
      keyword: 'interface',
      help: 'Enable or disable LLDP on interfaces',
      syntaxKind: 'named-block',
      children: [
        {
          keyword: 'all',
          help: 'All physical interfaces',
          executable: true,
          children: [{ keyword: 'disable', help: 'Disable LLDP on all interfaces', executable: true }],
        },
        {
          keyword: '<interface-name>',
          help: 'Interface name',
          isArg: true,
          argType: 'interface',
          dynamicSource: 'interface',
          executable: true,
          children: [{ keyword: 'disable', help: 'Disable LLDP on this interface', executable: true }],
        },
      ],
    },
  ],
};
