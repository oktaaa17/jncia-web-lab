import type { CommandNode } from '../commandTypes.ts';

export function buildOperationalSchema(configHierarchy: readonly CommandNode[]): readonly CommandNode[] {
  return [
    {
      keyword: 'configure',
      help: 'Manipulate software configuration information',
      cliExplorerPath: 'configure',
      executable: true,
      children: [
        { keyword: 'exclusive', help: 'Obtain an exclusive configuration lock', executable: true },
        { keyword: 'private', help: 'Work in a private candidate configuration', executable: true },
      ],
    },
    {
      keyword: 'edit',
      help: 'Enter configuration mode (alias for configure)',
      executable: true,
    },
    {
      keyword: 'show',
      help: 'Show information about the system',
      cliExplorerPath: 'show',
      children: [
        {
          keyword: 'configuration',
          help: 'Show active configuration',
          cliExplorerPath: 'show configuration',
          executable: true,
          children: configHierarchy,
        },
        {
          keyword: 'interfaces',
          help: 'Show interface information',
          cliExplorerPath: 'show interfaces',
          executable: true,
          children: [
            { keyword: 'terse', help: 'Display brief interface summary', executable: true },
            { keyword: 'brief', help: 'Display concise interface status', executable: true },
            { keyword: 'descriptions', help: 'Display interface descriptions', executable: true },
            { keyword: 'extensive', help: 'Display extensive interface details', executable: true },
            { keyword: 'detail', help: 'Display detailed interface info', executable: true },
            {
              keyword: '<interface-name>',
              help: 'Show specific interface',
              isArg: true,
              argType: 'interface',
              dynamicSource: 'interface',
              executable: true,
              children: [
                { keyword: 'terse', help: 'Brief output', executable: true },
                { keyword: 'extensive', help: 'Extensive output', executable: true },
              ],
            },
          ],
        },
        {
          keyword: 'route',
          help: 'Show routing table information',
          cliExplorerPath: 'show route',
          executable: true,
          children: [
            {
              keyword: 'table',
              help: 'Filter by routing table (inet.0, inet6.0, <vrf>.inet.0)',
              children: [
                { keyword: 'inet.0', help: 'IPv4 unicast routing table', executable: true },
                { keyword: 'inet6.0', help: 'IPv6 unicast routing table', executable: true },
                { keyword: '<table-name>', help: 'Routing instance table (e.g. CUST-A.inet.0)', isArg: true, argType: 'string', executable: true },
              ],
            },
            {
              keyword: 'protocol',
              help: 'Filter by route protocol',
              children: [
                { keyword: 'direct', help: 'Directly connected routes', executable: true },
                { keyword: 'local', help: 'Local interface routes', executable: true },
                { keyword: 'static', help: 'Static routes', executable: true },
                { keyword: 'ospf', help: 'OSPF routes', executable: true },
                { keyword: 'bgp', help: 'BGP routes', executable: true },
                { keyword: 'aggregate', help: 'Aggregate routes', executable: true },
              ],
            },
            {
              keyword: 'forwarding-table',
              help: 'Show Packet Forwarding Engine (FIB) table',
              cliExplorerPath: 'show route forwarding-table',
              executable: true,
              children: [
                {
                  keyword: 'table',
                  help: 'Routing instance table name',
                  children: [{ keyword: '<table-name>', help: 'Table name', isArg: true, argType: 'string', executable: true }],
                },
                {
                  keyword: 'destination',
                  help: 'Lookup specific destination prefix',
                  children: [{ keyword: '<prefix>', help: 'Destination prefix or IP', isArg: true, argType: 'string', executable: true }],
                },
              ],
            },
            {
              keyword: 'instance',
              help: 'Show routing instances summary',
              cliExplorerPath: 'show route instance',
              executable: true,
              children: [{ keyword: 'detail', help: 'Detailed instance view', executable: true }],
            },
            {
              keyword: 'advertising-protocol',
              help: 'Show routes advertised to a protocol neighbor',
              children: [
                {
                  keyword: 'bgp',
                  help: 'BGP protocol',
                  children: [{ keyword: '<neighbor-ip>', help: 'BGP neighbor IP', isArg: true, argType: 'ip-address', executable: true }],
                },
              ],
            },
            {
              keyword: 'receive-protocol',
              help: 'Show routes received from a protocol neighbor',
              children: [
                {
                  keyword: 'bgp',
                  help: 'BGP protocol',
                  children: [{ keyword: '<neighbor-ip>', help: 'BGP neighbor IP', isArg: true, argType: 'ip-address', executable: true }],
                },
              ],
            },
            { keyword: 'summary', help: 'Show routing table summary counts', executable: true },
            { keyword: 'terse', help: 'Show terse route table', executable: true },
            { keyword: 'detail', help: 'Show detailed route attributes', executable: true },
            { keyword: 'extensive', help: 'Show extensive route attributes', executable: true },
            { keyword: 'hidden', help: 'Show hidden/inactive routes', executable: true },
            { keyword: '<prefix>', help: 'Lookup specific IP or CIDR prefix', isArg: true, argType: 'string', executable: true },
          ],
        },
        {
          keyword: 'ospf',
          help: 'Show OSPF protocol status and tables',
          cliExplorerPath: 'show ospf',
          children: [
            {
              keyword: 'neighbor',
              help: 'Show OSPF neighbor adjacencies',
              cliExplorerPath: 'show ospf neighbor',
              executable: true,
              children: [
                { keyword: 'detail', help: 'Detailed neighbor view', executable: true },
                { keyword: 'extensive', help: 'Extensive neighbor view', executable: true },
              ],
            },
            {
              keyword: 'interface',
              help: 'Show OSPF-enabled interfaces',
              cliExplorerPath: 'show ospf interface',
              executable: true,
              children: [
                { keyword: 'brief', help: 'Brief interface summary', executable: true },
                { keyword: 'detail', help: 'Detailed interface info', executable: true },
              ],
            },
            {
              keyword: 'database',
              help: 'Show OSPF Link-State Database (LSDB)',
              cliExplorerPath: 'show ospf database',
              executable: true,
              children: [
                { keyword: 'brief', help: 'Brief LSDB', executable: true },
                { keyword: 'detail', help: 'Detailed LSDB', executable: true },
              ],
            },
            { keyword: 'route', help: 'Show OSPF internal routing table', executable: true },
            { keyword: 'overview', help: 'Show OSPF global overview', executable: true },
          ],
        },
        {
          keyword: 'bgp',
          help: 'Show BGP protocol status and peers',
          cliExplorerPath: 'show bgp',
          children: [
            { keyword: 'summary', help: 'Show summary of all BGP peers', cliExplorerPath: 'show bgp summary', executable: true },
            {
              keyword: 'neighbor',
              help: 'Show detailed BGP neighbor state',
              cliExplorerPath: 'show bgp neighbor',
              executable: true,
              children: [{ keyword: '<peer-ip>', help: 'Neighbor IP address', isArg: true, argType: 'ip-address', executable: true }],
            },
          ],
        },
        {
          keyword: 'policy',
          help: 'Show configured routing policies',
          cliExplorerPath: 'show policy',
          executable: true,
          children: [{ keyword: '<policy-name>', help: 'Policy name', isArg: true, argType: 'string', dynamicSource: 'policy', executable: true }],
        },
        {
          keyword: 'vlans',
          help: 'Show configured VLANs and member interfaces (EX ELS)',
          cliExplorerPath: 'show vlans',
          roles: ['switch'],
          executable: true,
          children: [
            { keyword: 'brief', help: 'Brief VLAN list', executable: true },
            { keyword: 'detail', help: 'Detailed VLAN info', executable: true },
            { keyword: '<vlan-name>', help: 'Specific VLAN name', isArg: true, argType: 'string', dynamicSource: 'vlan', executable: true },
          ],
        },
        {
          keyword: 'ethernet-switching',
          help: 'Show Layer 2 switching information (EX ELS)',
          cliExplorerPath: 'show ethernet-switching',
          roles: ['switch'],
          children: [
            {
              keyword: 'table',
              help: 'Show learned MAC address table',
              executable: true,
              children: [
                { keyword: 'brief', help: 'Brief MAC table', executable: true },
                {
                  keyword: 'vlan',
                  help: 'Filter by VLAN name',
                  children: [{ keyword: '<vlan-name>', help: 'VLAN name', isArg: true, argType: 'string', dynamicSource: 'vlan', executable: true }],
                },
                {
                  keyword: 'interface',
                  help: 'Filter by interface',
                  children: [{ keyword: '<interface>', help: 'Interface name', isArg: true, argType: 'interface', dynamicSource: 'interface', executable: true }],
                },
              ],
            },
            {
              keyword: 'interface',
              help: 'Show switching port modes and VLAN memberships',
              executable: true,
              children: [{ keyword: '<interface>', help: 'Specific interface', isArg: true, argType: 'interface', dynamicSource: 'interface', executable: true }],
            },
          ],
        },
        {
          keyword: 'spanning-tree',
          help: 'Show Rapid Spanning Tree (RSTP) status',
          cliExplorerPath: 'show spanning-tree',
          roles: ['switch'],
          children: [
            { keyword: 'bridge', help: 'Show RSTP bridge parameters and Root Bridge ID', executable: true },
            { keyword: 'interface', help: 'Show RSTP port roles and forwarding/blocking states', executable: true },
          ],
        },
        {
          keyword: 'lacp',
          help: 'Show Link Aggregation Control Protocol (802.3ad) status',
          cliExplorerPath: 'show lacp interfaces',
          children: [
            {
              keyword: 'interfaces',
              help: 'Show LACP bundle and member states',
              executable: true,
              children: [{ keyword: '<aeX>', help: 'Aggregated Ethernet interface', isArg: true, argType: 'interface', executable: true }],
            },
          ],
        },
        {
          keyword: 'lldp',
          help: 'Show Link Layer Discovery Protocol neighbors',
          cliExplorerPath: 'show lldp neighbors',
          children: [
            { keyword: 'neighbors', help: 'Show discovered adjacent devices', executable: true },
            { keyword: 'local-information', help: 'Show local LLDP system info', executable: true },
          ],
        },
        {
          keyword: 'arp',
          help: 'Show system Address Resolution Protocol table',
          cliExplorerPath: 'show arp',
          executable: true,
          children: [
            { keyword: 'no-resolve', help: 'Do not resolve IP addresses to hostnames', executable: true },
            {
              keyword: 'interface',
              help: 'Filter by interface',
              children: [{ keyword: '<interface>', help: 'Interface name', isArg: true, argType: 'interface', dynamicSource: 'interface', executable: true }],
            },
          ],
        },
        {
          keyword: 'ipv6',
          help: 'Show IPv6 information',
          children: [{ keyword: 'neighbors', help: 'Show IPv6 Neighbor Discovery (NDP) table', executable: true }],
        },
        {
          keyword: 'firewall',
          help: 'Show stateless firewall filter counters',
          cliExplorerPath: 'show firewall',
          executable: true,
          children: [
            {
              keyword: 'filter',
              help: 'Show counters for specific filter',
              children: [{ keyword: '<filter-name>', help: 'Filter name', isArg: true, argType: 'string', dynamicSource: 'filter', executable: true }],
            },
          ],
        },
        {
          keyword: 'chassis',
          help: 'Show chassis hardware and FPC status',
          cliExplorerPath: 'show chassis',
          children: [
            { keyword: 'hardware', help: 'Show hardware inventory', executable: true },
            { keyword: 'fpc', help: 'Show Flexible PIC Concentrator status', executable: true },
            { keyword: 'routing-engine', help: 'Show Routing Engine status', executable: true },
          ],
        },
        {
          keyword: 'system',
          help: 'Show system information',
          cliExplorerPath: 'show system',
          children: [
            { keyword: 'uptime', help: 'Show system uptime and boot time', executable: true },
            { keyword: 'users', help: 'Show currently logged in users', executable: true },
            { keyword: 'commit', help: 'Show recent commit history', executable: true },
            { keyword: 'storage', help: 'Show filesystem disk usage', executable: true },
            { keyword: 'processes', help: 'Show running Junos daemons', executable: true },
            { keyword: 'connections', help: 'Show active network sockets', executable: true },
            { keyword: 'alarms', help: 'Show active system alarms', executable: true },
            {
              keyword: 'rollback',
              help: 'Show a historical rollback configuration',
              children: [
                {
                  keyword: '<0..50>',
                  help: 'Rollback index',
                  isArg: true,
                  argType: 'integer',
                  executable: true,
                  children: [
                    {
                      keyword: 'compare',
                      help: 'Compare rollback against another rollback or active (0)',
                      children: [
                        { keyword: '<0..50>', help: 'Target rollback index (0 = active)', isArg: true, argType: 'integer', executable: true },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
        {
          keyword: 'log',
          help: 'Show contents of log files',
          children: [{ keyword: 'messages', help: 'Show simulated system syslog messages', executable: true }],
        },
        {
          keyword: 'version',
          help: 'Show simulated Junos software version',
          cliExplorerPath: 'show version',
          executable: true,
        },
      ],
    },
    {
      keyword: 'ping',
      help: 'Ping remote target (simulated hop-by-hop)',
      cliExplorerPath: 'ping',
      children: [
        {
          keyword: '<ip-address>',
          help: 'Destination IPv4 or IPv6 address',
          isArg: true,
          argType: 'ip-address',
          executable: true,
          children: [
            {
              keyword: 'count',
              help: 'Number of echo requests to send',
              children: [{ keyword: '<count>', help: 'Packet count', isArg: true, argType: 'integer', executable: true }],
            },
            {
              keyword: 'source',
              help: 'Source IP address for ping packets',
              children: [{ keyword: '<source-ip>', help: 'Source IP', isArg: true, argType: 'ip-address', executable: true }],
            },
            {
              keyword: 'size',
              help: 'ICMP payload size in bytes',
              children: [{ keyword: '<bytes>', help: 'Payload bytes', isArg: true, argType: 'integer', executable: true }],
            },
            {
              keyword: 'ttl',
              help: 'IP Time-To-Live value',
              children: [{ keyword: '<1..255>', help: 'TTL', isArg: true, argType: 'integer', executable: true }],
            },
            { keyword: 'do-not-fragment', help: 'Set DF bit to test path MTU', executable: true },
            { keyword: 'rapid', help: 'Send rapid echo requests', executable: true },
            {
              keyword: 'routing-instance',
              help: 'Ping inside named VRF / virtual-router',
              children: [{ keyword: '<instance-name>', help: 'Routing instance name', isArg: true, argType: 'string', dynamicSource: 'routing-instance', executable: true }],
            },
          ],
        },
      ],
    },
    {
      keyword: 'traceroute',
      help: 'Trace route to remote host (simulated hop-by-hop)',
      cliExplorerPath: 'traceroute',
      children: [
        {
          keyword: '<ip-address>',
          help: 'Destination IPv4 or IPv6 address',
          isArg: true,
          argType: 'ip-address',
          executable: true,
          children: [
            {
              keyword: 'source',
              help: 'Source IP address',
              children: [{ keyword: '<source-ip>', help: 'Source IP', isArg: true, argType: 'ip-address', executable: true }],
            },
            {
              keyword: 'routing-instance',
              help: 'Traceroute inside named VRF / virtual-router',
              children: [{ keyword: '<instance-name>', help: 'Routing instance name', isArg: true, argType: 'string', dynamicSource: 'routing-instance', executable: true }],
            },
            { keyword: 'no-resolve', help: 'Do not resolve hostnames', executable: true },
          ],
        },
      ],
    },
    {
      keyword: 'test',
      help: 'Perform diagnostic tests',
      children: [
        {
          keyword: 'policy',
          help: 'Test a routing policy against a route prefix',
          cliExplorerPath: 'test policy',
          children: [
            {
              keyword: '<policy-name>',
              help: 'Routing policy name',
              isArg: true,
              argType: 'string',
              dynamicSource: 'policy',
              children: [{ keyword: '<prefix>', help: 'Route prefix (e.g. 10.0.0.0/24)', isArg: true, argType: 'ip-cidr', executable: true }],
            },
          ],
        },
      ],
    },
    {
      keyword: 'monitor',
      help: 'Show real-time debugging and interface statistics',
      children: [
        {
          keyword: 'interface',
          help: 'Monitor interface traffic',
          children: [{ keyword: 'traffic', help: 'Display periodic interface packet counters', executable: true }],
        },
      ],
    },
    {
      keyword: 'file',
      help: 'Perform file operations on virtual device filesystem',
      cliExplorerPath: 'file',
      children: [
        { keyword: 'list', help: 'List saved files in /var/home/lab', executable: true },
        {
          keyword: 'show',
          help: 'Display contents of a saved file',
          children: [{ keyword: '<filename>', help: 'Filename', isArg: true, argType: 'filename', dynamicSource: 'file', executable: true }],
        },
        {
          keyword: 'delete',
          help: 'Delete a saved file',
          children: [{ keyword: '<filename>', help: 'Filename', isArg: true, argType: 'filename', dynamicSource: 'file', executable: true }],
        },
        {
          keyword: 'compare',
          help: 'Compare two saved files',
          children: [
            {
              keyword: 'files',
              help: 'Specify files to compare',
              children: [
                {
                  keyword: '<file1>',
                  help: 'First file',
                  isArg: true,
                  argType: 'filename',
                  dynamicSource: 'file',
                  children: [{ keyword: '<file2>', help: 'Second file', isArg: true, argType: 'filename', dynamicSource: 'file', executable: true }],
                },
              ],
            },
          ],
        },
      ],
    },
    {
      keyword: 'request',
      help: 'Make system-level requests',
      children: [
        {
          keyword: 'system',
          help: 'Perform system-level operations',
          children: [
            {
              keyword: 'configuration',
              help: 'System configuration operations',
              children: [
                {
                  keyword: 'rescue',
                  help: 'Manage rescue configuration',
                  children: [
                    { keyword: 'save', help: 'Save active config as rescue configuration', executable: true },
                    { keyword: 'delete', help: 'Delete saved rescue configuration', executable: true },
                  ],
                },
              ],
            },
            { keyword: 'reboot', help: 'Reboot simulated device (preserves active config)', executable: true },
            { keyword: 'zeroize', help: 'Remove all configurations and reset to factory defaults', executable: true },
          ],
        },
      ],
    },
    {
      keyword: 'clear',
      help: 'Clear information in the system',
      children: [
        {
          keyword: 'firewall',
          help: 'Clear firewall filter counters',
          executable: true,
          children: [{ keyword: 'all', help: 'Clear all firewall counters', executable: true }],
        },
        { keyword: 'arp', help: 'Clear dynamic ARP table', executable: true },
        {
          keyword: 'interfaces',
          help: 'Clear interface counters',
          children: [
            {
              keyword: 'statistics',
              help: 'Clear packet statistics',
              executable: true,
              children: [
                { keyword: 'all', help: 'All interfaces', executable: true },
                { keyword: '<interface>', help: 'Specific interface', isArg: true, argType: 'interface', dynamicSource: 'interface', executable: true },
              ],
            },
          ],
        },
        {
          keyword: 'ethernet-switching',
          help: 'Clear L2 switching tables',
          roles: ['switch'],
          children: [{ keyword: 'table', help: 'Clear learned MAC addresses', executable: true }],
        },
        {
          keyword: 'ospf',
          help: 'Clear OSPF state',
          children: [{ keyword: 'neighbor', help: 'Reset OSPF neighbor adjacencies', executable: true }],
        },
        {
          keyword: 'bgp',
          help: 'Clear BGP sessions',
          children: [
            {
              keyword: 'neighbor',
              help: 'Reset BGP neighbor session',
              executable: true,
              children: [
                { keyword: 'all', help: 'All BGP peers', executable: true },
                { keyword: '<peer-ip>', help: 'Specific BGP peer IP', isArg: true, argType: 'ip-address', executable: true },
              ],
            },
          ],
        },
      ],
    },
    {
      keyword: 'help',
      help: 'Show command reference summary or search CLI Explorer',
      executable: true,
      children: [
        {
          keyword: 'apropos',
          help: 'Search official CLI Explorer commands by keyword',
          children: [{ keyword: '<keyword>', help: 'Search term', isArg: true, argType: 'string', executable: true }],
        },
        {
          keyword: 'topic',
          help: 'Show CLI Explorer help topic',
          children: [{ keyword: '<topic>', help: 'Topic keyword', isArg: true, argType: 'string', executable: true }],
        },
      ],
    },
    { keyword: 'exit', help: 'Exit this level', executable: true },
    { keyword: 'quit', help: 'Exit this level', executable: true },
  ];
}

export function buildConfigRootSchema(
  configHierarchy: readonly CommandNode[],
  operationalSchema: readonly CommandNode[],
): readonly CommandNode[] {
  const loadSourceChildren: readonly CommandNode[] = [
    { keyword: 'terminal', help: 'Paste lines interactively (end with Ctrl+D)', executable: true },
    { keyword: '<filename>', help: 'Load from saved file in /var/home/lab', isArg: true, argType: 'filename', dynamicSource: 'file', executable: true },
  ];

  return [
    { keyword: 'set', help: 'Set a parameter', children: configHierarchy },
    { keyword: 'delete', help: 'Delete a data element', children: configHierarchy },
    { keyword: 'edit', help: 'Edit a sub-element', children: configHierarchy },
    { keyword: 'show', help: 'Show a parameter', executable: true, children: configHierarchy },
    { keyword: 'deactivate', help: 'Remove a tag from a statement (mark inactive:)', children: configHierarchy },
    { keyword: 'activate', help: 'Remove the inactive tag from a statement', children: configHierarchy },
    { keyword: 'protect', help: 'Protect a statement from modification or deletion', children: configHierarchy },
    { keyword: 'unprotect', help: 'Remove protect tag from a statement', children: configHierarchy },
    { keyword: 'copy', help: 'Copy a statement (copy <src> to <dst>)', children: configHierarchy },
    { keyword: 'insert', help: 'Reorder ordered statements (insert <item> before|after <target>)', children: configHierarchy },
    { keyword: 'rename', help: 'Rename a statement (rename <old> to <new>)', executable: true },
    { keyword: 'annotate', help: 'Annotate statement with comment', executable: true },
    {
      keyword: 'wildcard',
      help: 'Perform wildcard range operations',
      children: [
        {
          keyword: 'range',
          help: 'Expand numeric range (e.g. ge-0/0/[0-5])',
          children: [
            { keyword: 'set', help: 'Wildcard range set', children: configHierarchy },
            { keyword: 'delete', help: 'Wildcard range delete', children: configHierarchy },
          ],
        },
      ],
    },
    {
      keyword: 'load',
      help: 'Override, merge, replace, patch, or set configuration from terminal or file',
      children: [
        { keyword: 'factory-default', help: 'Override candidate with factory default config', executable: true },
        { keyword: 'set', help: 'Load Junos set/delete/deactivate lines', executable: true, children: loadSourceChildren },
        { keyword: 'merge', help: 'Merge curly-brace configuration', executable: true, children: loadSourceChildren },
        { keyword: 'override', help: 'Replace entire candidate configuration', executable: true, children: loadSourceChildren },
        { keyword: 'replace', help: 'Replace stanzas marked with replace:', executable: true, children: loadSourceChildren },
        { keyword: 'patch', help: 'Apply unified [edit] +/- diff patch', executable: true, children: loadSourceChildren },
      ],
    },
    {
      keyword: 'commit',
      help: 'Commit current candidate configuration',
      executable: true,
      children: [
        { keyword: 'check', help: 'Check syntax (also confirms pending commit confirmed)', executable: true },
        {
          keyword: 'confirmed',
          help: 'Automatically rollback if not confirmed within timeout',
          executable: true,
          children: [{ keyword: '<minutes>', help: 'Timeout in minutes (default 10)', isArg: true, argType: 'integer', executable: true }],
        },
        {
          keyword: 'comment',
          help: 'Message describing commit',
          children: [{ keyword: '<text>', help: 'Commit comment', isArg: true, argType: 'string', executable: true }],
        },
        { keyword: 'synchronize', help: 'Commit and synchronize Routing Engines', executable: true },
        { keyword: 'and-quit', help: 'Commit and exit configuration mode', executable: true },
      ],
    },
    {
      keyword: 'rollback',
      help: 'Roll back database to last committed version',
      executable: true,
      children: [
        { keyword: 'rescue', help: 'Load saved rescue configuration', executable: true },
        { keyword: '<0..50>', help: 'Rollback number (0 discards uncommitted edits)', isArg: true, argType: 'integer', executable: true },
      ],
    },
    {
      keyword: 'up',
      help: 'Exit one level of statement hierarchy',
      executable: true,
      children: [{ keyword: '<levels>', help: 'Number of levels to move up', isArg: true, argType: 'integer', executable: true }],
    },
    { keyword: 'top', help: 'Exit to top level of configuration', executable: true },
    { keyword: 'run', help: 'Run an operational-mode command', children: operationalSchema },
    { keyword: 'status', help: 'Display users currently editing configuration', executable: true },
    { keyword: 'exit', help: 'Exit from this level', executable: true },
    { keyword: 'quit', help: 'Quit from this level', executable: true },
  ];
}

export const PIPE_SCHEMA: readonly CommandNode[] = [
  {
    keyword: 'match',
    help: 'Show only lines matching regular expression',
    children: [{ keyword: '<pattern>', help: 'Regex or substring', isArg: true, argType: 'string', executable: true }],
  },
  {
    keyword: 'except',
    help: 'Show only lines not matching regular expression',
    children: [{ keyword: '<pattern>', help: 'Regex or substring', isArg: true, argType: 'string', executable: true }],
  },
  {
    keyword: 'find',
    help: 'Search for first occurrence of pattern and display remainder',
    children: [{ keyword: '<pattern>', help: 'Regex or substring', isArg: true, argType: 'string', executable: true }],
  },
  {
    keyword: 'trim',
    help: 'Trim specified number of columns from start of each line',
    children: [{ keyword: '<columns>', help: 'Columns to trim', isArg: true, argType: 'integer', executable: true }],
  },
  { keyword: 'count', help: 'Count occurrences of output lines', executable: true },
  {
    keyword: 'last',
    help: 'Display end of output only',
    executable: true,
    children: [{ keyword: '<lines>', help: 'Number of trailing lines (default 10)', isArg: true, argType: 'integer', executable: true }],
  },
  {
    keyword: 'display',
    help: 'Show additional kinds of information',
    children: [
      { keyword: 'set', help: 'Show configuration as set commands', executable: true },
      { keyword: 'xml', help: 'Show configuration as XML', executable: true },
      { keyword: 'json', help: 'Show configuration as JSON', executable: true },
      { keyword: 'inheritance', help: 'Show configuration with apply-groups expanded', executable: true },
      { keyword: 'omit', help: 'Hide omit statements', executable: true },
    ],
  },
  {
    keyword: 'compare',
    help: 'Compare candidate configuration with active or rollback',
    modes: ['configuration'],
    executable: true,
    children: [
      {
        keyword: 'rollback',
        help: 'Compare against rollback number',
        children: [{ keyword: '<0..50>', help: 'Rollback index', isArg: true, argType: 'integer', executable: true }],
      },
    ],
  },
  {
    keyword: 'save',
    help: 'Save output to virtual device file (/var/home/lab/<file>)',
    children: [{ keyword: '<filename>', help: 'Output filename', isArg: true, argType: 'filename', executable: true }],
  },
  {
    keyword: 'refresh',
    help: 'Refresh output periodically',
    executable: true,
    children: [{ keyword: '<seconds>', help: 'Interval in seconds', isArg: true, argType: 'integer', executable: true }],
  },
  { keyword: 'no-more', help: "Don't paginate output", executable: true },
  { keyword: 'hold', help: 'Hold text without exiting the --More-- prompt', executable: true },
];
