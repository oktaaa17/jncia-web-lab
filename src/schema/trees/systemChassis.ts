import type { CommandNode } from '../commandTypes.ts';

export const SYSTEM_SCHEMA: CommandNode = {
  keyword: 'system',
  help: 'System parameters',
  cliExplorerPath: '[edit system]',
  syntaxKind: 'container',
  children: [
    {
      keyword: 'host-name',
      help: 'Hostname for this router or switch',
      cliExplorerPath: '[edit system host-name]',
      cardinality: 'single',
      syntaxKind: 'leaf-statement',
      children: [{ keyword: '<host-name>', help: 'System hostname', isArg: true, argType: 'string', executable: true }],
    },
    {
      keyword: 'domain-name',
      help: 'Domain name for this device',
      cliExplorerPath: '[edit system domain-name]',
      cardinality: 'single',
      syntaxKind: 'leaf-statement',
      children: [{ keyword: '<domain>', help: 'DNS domain name', isArg: true, argType: 'string', executable: true }],
    },
    {
      keyword: 'time-zone',
      help: 'Time zone name (e.g. UTC, Asia/Jakarta)',
      cliExplorerPath: '[edit system time-zone]',
      cardinality: 'single',
      syntaxKind: 'leaf-statement',
      children: [{ keyword: '<time-zone>', help: 'IANA time zone', isArg: true, argType: 'string', executable: true }],
    },
    {
      keyword: 'name-server',
      help: 'Domain name servers',
      cliExplorerPath: '[edit system name-server]',
      cardinality: 'multi',
      syntaxKind: 'leaf-statement',
      children: [{ keyword: '<ip-address>', help: 'DNS server IP', isArg: true, argType: 'ip-address', executable: true }],
    },
    {
      keyword: 'ntp',
      help: 'Network Time Protocol services',
      cliExplorerPath: '[edit system ntp]',
      children: [
        {
          keyword: 'server',
          help: 'NTP server address',
          cardinality: 'multi',
          syntaxKind: 'leaf-statement',
          children: [
            {
              keyword: '<ip-address>',
              help: 'NTP server IP',
              isArg: true,
              argType: 'ip-address',
              executable: true,
              children: [{ keyword: 'prefer', help: 'Prefer this server', executable: true }],
            },
          ],
        },
      ],
    },
    {
      keyword: 'root-authentication',
      help: 'Authentication information for root login',
      cliExplorerPath: '[edit system root-authentication]',
      children: [
        {
          keyword: 'plain-text-password',
          help: 'Plain text root password (press Enter to prompt, or pass inline)',
          cardinality: 'single',
          syntaxKind: 'leaf-statement',
          executable: true,
          children: [{ keyword: '<password>', help: 'Password string', isArg: true, argType: 'string', executable: true }],
        },
        {
          keyword: 'encrypted-password',
          help: 'Encrypted password hash',
          cardinality: 'single',
          syntaxKind: 'leaf-statement',
          children: [{ keyword: '<hash>', help: 'Encrypted password hash', isArg: true, argType: 'string', executable: true }],
        },
        {
          keyword: 'ssh-ed25519',
          help: 'SSH Ed25519 public key',
          cardinality: 'multi',
          syntaxKind: 'leaf-statement',
          children: [{ keyword: '<key>', help: 'SSH public key string', isArg: true, argType: 'string', executable: true }],
        },
      ],
    },
    {
      keyword: 'login',
      help: 'Names, login classes, and passwords for users',
      cliExplorerPath: '[edit system login]',
      children: [
        {
          keyword: 'message',
          help: 'System login banner message',
          cardinality: 'single',
          syntaxKind: 'leaf-statement',
          children: [{ keyword: '<text>', help: 'Banner text', isArg: true, argType: 'string', executable: true }],
        },
        {
          keyword: 'user',
          help: 'Define a local login user account',
          syntaxKind: 'named-block',
          children: [
            {
              keyword: '<username>',
              help: 'Login username',
              isArg: true,
              argType: 'string',
              children: [
                {
                  keyword: 'uid',
                  help: 'Numeric user ID',
                  cardinality: 'single',
                  syntaxKind: 'leaf-statement',
                  children: [{ keyword: '<uid>', help: 'User ID', isArg: true, argType: 'integer', executable: true }],
                },
                {
                  keyword: 'full-name',
                  help: 'Full name of user',
                  cardinality: 'single',
                  syntaxKind: 'leaf-statement',
                  children: [{ keyword: '<name>', help: 'Full name', isArg: true, argType: 'string', executable: true }],
                },
                {
                  keyword: 'class',
                  help: 'Login class for user',
                  cardinality: 'single',
                  syntaxKind: 'leaf-statement',
                  children: [
                    { keyword: 'super-user', help: 'Full administrative privileges', executable: true },
                    { keyword: 'operator', help: 'Clear/network/reset/trace/view permissions', executable: true },
                    { keyword: 'read-only', help: 'Read-only operational commands', executable: true },
                    { keyword: 'unauthorized', help: 'No permissions', executable: true },
                  ],
                },
                {
                  keyword: 'authentication',
                  help: 'User authentication method',
                  children: [
                    {
                      keyword: 'plain-text-password',
                      help: 'Plain text user password (press Enter to prompt, or pass inline)',
                      cardinality: 'single',
                      syntaxKind: 'leaf-statement',
                      executable: true,
                      children: [{ keyword: '<password>', help: 'Password string', isArg: true, argType: 'string', executable: true }],
                    },
                    {
                      keyword: 'encrypted-password',
                      help: 'Encrypted password hash',
                      cardinality: 'single',
                      syntaxKind: 'leaf-statement',
                      children: [{ keyword: '<hash>', help: 'Password hash', isArg: true, argType: 'string', executable: true }],
                    },
                    {
                      keyword: 'ssh-ed25519',
                      help: 'SSH Ed25519 public key',
                      cardinality: 'multi',
                      syntaxKind: 'leaf-statement',
                      children: [{ keyword: '<key>', help: 'SSH public key', isArg: true, argType: 'string', executable: true }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
    {
      keyword: 'services',
      help: 'System management services',
      cliExplorerPath: '[edit system services]',
      children: [
        {
          keyword: 'ssh',
          help: 'Allow SSH access',
          executable: true,
          children: [
            {
              keyword: 'root-login',
              help: 'Root login policy over SSH',
              cardinality: 'single',
              syntaxKind: 'leaf-statement',
              children: [
                { keyword: 'allow', help: 'Allow root SSH login', executable: true },
                { keyword: 'deny', help: 'Deny root SSH login', executable: true },
                { keyword: 'deny-password', help: 'Allow root SSH key-only login', executable: true },
              ],
            },
          ],
        },
        {
          keyword: 'netconf',
          help: 'NETCONF management service',
          children: [{ keyword: 'ssh', help: 'NETCONF over SSH', executable: true }],
        },
        { keyword: 'telnet', help: 'Allow Telnet access (insecure)', executable: true },
      ],
    },
    {
      keyword: 'syslog',
      help: 'System logging facility',
      cliExplorerPath: '[edit system syslog]',
      children: [
        {
          keyword: 'user',
          help: 'Send log messages to logged-in users',
          syntaxKind: 'named-block',
          children: [
            {
              keyword: '<user>',
              help: 'Username or *',
              isArg: true,
              argType: 'string',
              children: [
                {
                  keyword: 'any',
                  help: 'All facilities',
                  children: [
                    { keyword: 'emergency', help: 'Emergency severity', executable: true },
                    { keyword: 'error', help: 'Error severity', executable: true },
                    { keyword: 'warning', help: 'Warning severity', executable: true },
                    { keyword: 'notice', help: 'Notice severity', executable: true },
                    { keyword: 'info', help: 'Info severity', executable: true },
                  ],
                },
              ],
            },
          ],
        },
        {
          keyword: 'file',
          help: 'Log file in /var/log',
          syntaxKind: 'named-block',
          children: [
            {
              keyword: '<filename>',
              help: 'Log file name (e.g. messages)',
              isArg: true,
              argType: 'filename',
              children: [
                {
                  keyword: 'any',
                  help: 'All facilities',
                  children: [
                    { keyword: 'any', help: 'All severities', executable: true },
                    { keyword: 'notice', help: 'Notice and higher', executable: true },
                    { keyword: 'info', help: 'Info and higher', executable: true },
                    { keyword: 'warning', help: 'Warning and higher', executable: true },
                    { keyword: 'error', help: 'Error and higher', executable: true },
                  ],
                },
                {
                  keyword: 'authorization',
                  help: 'Authorization facility',
                  children: [
                    { keyword: 'info', help: 'Info severity', executable: true },
                    { keyword: 'notice', help: 'Notice severity', executable: true },
                  ],
                },
              ],
            },
          ],
        },
        {
          keyword: 'host',
          help: 'Remote syslog host',
          syntaxKind: 'named-block',
          children: [
            {
              keyword: '<ip-address>',
              help: 'Syslog server IP',
              isArg: true,
              argType: 'ip-address',
              executable: true,
              children: [
                {
                  keyword: 'any',
                  help: 'All facilities',
                  children: [
                    { keyword: 'info', help: 'Info severity', executable: true },
                    { keyword: 'notice', help: 'Notice severity', executable: true },
                    { keyword: 'warning', help: 'Warning severity', executable: true },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
    {
      keyword: 'commit',
      help: 'Commit options',
      children: [{ keyword: 'persist-groups-inheritance', help: 'Persist groups inheritance metadata', executable: true }],
    },
    {
      keyword: 'archival',
      help: 'Configuration archival options',
      children: [{ keyword: 'configuration', help: 'Archive configuration on commit', executable: true }],
    },
  ],
};

export const CHASSIS_SCHEMA: CommandNode = {
  keyword: 'chassis',
  help: 'Chassis configuration',
  cliExplorerPath: '[edit chassis]',
  syntaxKind: 'container',
  children: [
    {
      keyword: 'aggregated-devices',
      help: 'Aggregated device options',
      cliExplorerPath: '[edit chassis aggregated-devices]',
      children: [
        {
          keyword: 'ethernet',
          help: 'Aggregated Ethernet options',
          children: [
            {
              keyword: 'device-count',
              help: 'Number of aggregated Ethernet devices (ae0..aeN)',
              cardinality: 'single',
              syntaxKind: 'leaf-statement',
              children: [{ keyword: '<1..128>', help: 'Device count', isArg: true, argType: 'integer', executable: true }],
            },
          ],
        },
      ],
    },
    {
      keyword: 'network-services',
      help: 'Chassis network services mode',
      roles: ['router'],
      children: [
        { keyword: 'enhanced-ip', help: 'Enhanced IP network services', executable: true },
        { keyword: 'ip', help: 'Standard IP network services', executable: true },
      ],
    },
  ],
};

export function buildGroupsSchema(allTopLevel: readonly CommandNode[]): readonly CommandNode[] {
  return [
    {
      keyword: 'groups',
      help: 'Configuration groups (templates)',
      cliExplorerPath: '[edit groups]',
      children: [
        {
          keyword: '<group-name>',
          help: 'Configuration group name',
          isArg: true,
          argType: 'string',
          dynamicSource: 'group',
          children: allTopLevel,
        },
      ],
    },
    {
      keyword: 'apply-groups',
      help: 'Groups from which to inherit configuration data',
      cliExplorerPath: '[edit apply-groups]',
      cardinality: 'multi',
      syntaxKind: 'leaf-statement',
      children: [
        { keyword: '<group-name>', help: 'Group name', isArg: true, argType: 'string', dynamicSource: 'group', executable: true },
      ],
    },
    {
      keyword: 'apply-groups-except',
      help: 'Do not inherit configuration data from these groups',
      cliExplorerPath: '[edit apply-groups-except]',
      cardinality: 'multi',
      syntaxKind: 'leaf-statement',
      children: [
        { keyword: '<group-name>', help: 'Group name to exclude', isArg: true, argType: 'string', dynamicSource: 'group', executable: true },
      ],
    },
  ];
}
