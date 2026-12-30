import { setConfigPath } from '../engine/configTree.ts';
import {
  createEmptyConfigNode,
  createEmptyDeviceConfig,
  getDefaultInterfaces,
  type ConfigNode,
  type DeviceNode,
  type LabPreset,
} from '../engine/types.ts';

function buildCfg(lines: readonly (string | readonly string[])[]): ConfigNode {
  let tree = createEmptyConfigNode();
  for (const line of lines) {
    tree = setConfigPath(tree, typeof line === 'string' ? line.split(' ') : line);
  }
  return tree;
}

function makeRouter(
  id: string,
  name: string,
  x: number,
  y: number,
  active: ConfigNode = createEmptyConfigNode(),
): DeviceNode {
  return {
    id,
    role: 'router',
    name,
    position: { x, y },
    interfaces: getDefaultInterfaces('router'),
    config: {
      ...createEmptyDeviceConfig(),
      active,
      candidate: active,
    },
  };
}

function makeSwitch(
  id: string,
  name: string,
  x: number,
  y: number,
  active: ConfigNode = createEmptyConfigNode(),
): DeviceNode {
  return {
    id,
    role: 'switch',
    name,
    position: { x, y },
    interfaces: getDefaultInterfaces('switch'),
    config: {
      ...createEmptyDeviceConfig(),
      active,
      candidate: active,
    },
  };
}

function makeHost(
  id: string,
  name: string,
  x: number,
  y: number,
  ipv4: string,
  gateway: string,
): DeviceNode {
  return {
    id,
    role: 'host',
    name,
    position: { x, y },
    interfaces: getDefaultInterfaces('host'),
    config: createEmptyDeviceConfig(),
    hostState: {
      ipv4,
      gateway,
      adminUp: true,
    },
  };
}

// Lab 1: Initial Setup & Local Login Users
const lab1: LabPreset = {
  id: 'lab-1-initial-setup',
  title: 'Lab 1: Initial Setup & Login Users',
  jnciaSection: 'JN0-106 Sec 3–4',
  difficulty: 'Beginner',
  summary:
    'Bootstrap a fresh vMX-style router from scratch: set hostname, mandatory root-authentication, a local super-user login account, and loopback lo0.',
  objectives: [
    'Enter configuration mode on R1 (`configure`)',
    'Set `system host-name CORE-R1` and `system root-authentication plain-text-password` (press Enter to prompt or pass `<pw>`)',
    'Create user `netops` with `class super-user`',
    'Configure `interfaces lo0 unit 0 family inet address 1.1.1.1/32` and `commit`',
  ],
  document: {
    schemaVersion: 1,
    id: 'lab-1-initial-setup',
    name: 'Lab 1: Initial Setup & Login Users',
    activeLabId: 'lab-1-initial-setup',
    nodes: [makeRouter('r1', 'R1', 260, 150)],
    links: [],
  },
  assertions: [
    {
      id: 'l1-host',
      description: 'R1 active hostname is CORE-R1',
      hint: 'Run: set system host-name CORE-R1 (then commit)',
      type: 'config-exists',
      nodeId: 'r1',
      path: ['system', 'host-name', 'CORE-R1'],
    },
    {
      id: 'l1-root',
      description: 'R1 has mandatory root-authentication configured',
      hint: 'Run: set system root-authentication plain-text-password (press Enter to prompt or pass password inline), then commit',
      type: 'config-exists',
      nodeId: 'r1',
      path: ['system', 'root-authentication'],
    },
    {
      id: 'l1-user',
      description: 'Local user netops exists with super-user class',
      hint: 'Run: set system login user netops class super-user',
      type: 'config-exists',
      nodeId: 'r1',
      path: ['system', 'login', 'user', 'netops', 'class', 'super-user'],
    },
    {
      id: 'l1-lo0',
      description: 'Loopback lo0.0 has IPv4 address 1.1.1.1/32',
      hint: 'Run: set interfaces lo0 unit 0 family inet address 1.1.1.1/32',
      type: 'config-exists',
      nodeId: 'r1',
      path: ['interfaces', 'lo0', 'unit', '0', 'family', 'inet', 'address', '1.1.1.1/32'],
    },
  ],
};

// Lab 2: Candidate, Compare, Rollback & Rescue
const lab2BaselineCfg = buildCfg([
  ['system', 'host-name', 'R1-PROD'],
  ['system', 'root-authentication', 'plain-text-password', 'Juniper123!'],
  ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'address', '10.0.1.1/24'],
]);

const lab2BrokenCfg = buildCfg([
  ['system', 'host-name', 'R1-BROKEN'],
  ['system', 'root-authentication', 'plain-text-password', 'Juniper123!'],
  ['interfaces', 'ge-0/0/0', 'disable'],
  ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'address', '10.0.1.1/24'],
]);

const lab2: LabPreset = {
  id: 'lab-2-commit-rollback-rescue',
  title: 'Lab 2: Compare, Rollback & Rescue',
  jnciaSection: 'JN0-106 Sec 2 & 5',
  difficulty: 'Beginner',
  summary:
    'A bad commit renamed R1 to R1-BROKEN and disabled ge-0/0/0. Inspect rollback 1, restore the known-good baseline, commit, and save a rescue config.',
  objectives: [
    'Open R1 and inspect `show system rollback 1` or `show | compare rollback 1`',
    'Load rollback 1 (`rollback 1`) and `commit` so `R1-PROD` is restored and `ge-0/0/0` is active',
    'Exit to operational mode and run `request system configuration rescue save`',
  ],
  document: {
    schemaVersion: 1,
    id: 'lab-2-commit-rollback-rescue',
    name: 'Lab 2: Compare, Rollback & Rescue',
    activeLabId: 'lab-2-commit-rollback-rescue',
    nodes: [
      {
        id: 'r1',
        role: 'router',
        name: 'R1',
        position: { x: 260, y: 150 },
        interfaces: getDefaultInterfaces('router'),
        config: {
          active: lab2BrokenCfg,
          candidate: lab2BrokenCfg,
          rollbacks: [
            {
              index: 1,
              timestamp: 1700000000000,
              user: 'ops',
              comment: 'known good baseline',
              tree: lab2BaselineCfg,
            },
          ],
          syslog: [
            {
              timestamp: 1700000060000,
              facility: 'mgd',
              severity: 'warning',
              message: 'UI_COMMIT: User ops committed broken maintenance edit',
            },
          ],
        },
      },
    ],
    links: [],
  },
  assertions: [
    {
      id: 'l2-host',
      description: 'R1 active hostname restored to R1-PROD',
      hint: 'In config mode run: rollback 1, then commit',
      type: 'config-exists',
      nodeId: 'r1',
      path: ['system', 'host-name', 'R1-PROD'],
    },
    {
      id: 'l2-if-up',
      description: 'ge-0/0/0 is no longer administratively disabled',
      hint: 'Restoring rollback 1 removes interfaces ge-0/0/0 disable',
      type: 'config-absent',
      nodeId: 'r1',
      path: ['interfaces', 'ge-0/0/0', 'disable'],
    },
    {
      id: 'l2-rescue',
      description: 'Rescue configuration is saved on R1',
      hint: 'In operational mode (>) run: request system configuration rescue save',
      type: 'has-rescue',
      nodeId: 'r1',
    },
  ],
};

// Lab 3: Interfaces & Static/Default Routing
const lab3R1Cfg = buildCfg([
  ['system', 'host-name', 'R1'],
  ['system', 'root-authentication', 'plain-text-password', 'Juniper123!'],
  ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'address', '10.1.1.1/24'],
  ['interfaces', 'ge-0/0/1', 'unit', '0', 'family', 'inet', 'address', '10.0.12.1/30'],
]);

const lab3R2Cfg = buildCfg([
  ['system', 'host-name', 'R2'],
  ['system', 'root-authentication', 'plain-text-password', 'Juniper123!'],
  ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'address', '10.0.12.2/30'],
  ['interfaces', 'ge-0/0/1', 'unit', '0', 'family', 'inet', 'address', '10.2.2.1/24'],
]);

const lab3: LabPreset = {
  id: 'lab-3-static-routing',
  title: 'Lab 3: Interfaces & Static Routing',
  jnciaSection: 'JN0-106 Sec 6',
  difficulty: 'Beginner',
  summary:
    'PC1 (10.1.1.10/24) and PC2 (10.2.2.20/24) sit behind R1 and R2. Interfaces are addressed, but static routes are missing in both directions.',
  objectives: [
    'On R1, add static route `10.2.2.0/24` with `next-hop 10.0.12.2` and `commit`',
    'On R2, add static route `10.1.1.0/24` with `next-hop 10.0.12.1` and `commit`',
    'Verify `show route` on R1/R2 and confirm `ping 10.2.2.20` from PC1 succeeds',
  ],
  document: {
    schemaVersion: 1,
    id: 'lab-3-static-routing',
    name: 'Lab 3: Interfaces & Static Routing',
    activeLabId: 'lab-3-static-routing',
    nodes: [
      makeHost('pc1', 'PC1', 60, 160, '10.1.1.10/24', '10.1.1.1'),
      makeRouter('r1', 'R1', 260, 160, lab3R1Cfg),
      makeRouter('r2', 'R2', 480, 160, lab3R2Cfg),
      makeHost('pc2', 'PC2', 680, 160, '10.2.2.20/24', '10.2.2.1'),
    ],
    links: [
      { id: 'l3-1', a: { nodeId: 'pc1', ifName: 'eth0' }, b: { nodeId: 'r1', ifName: 'ge-0/0/0' } },
      { id: 'l3-2', a: { nodeId: 'r1', ifName: 'ge-0/0/1' }, b: { nodeId: 'r2', ifName: 'ge-0/0/0' } },
      { id: 'l3-3', a: { nodeId: 'r2', ifName: 'ge-0/0/1' }, b: { nodeId: 'pc2', ifName: 'eth0' } },
    ],
  },
  assertions: [
    {
      id: 'l3-r1-route',
      description: 'R1 has active static route to 10.2.2.0/24 via 10.0.12.2',
      hint: 'On R1: set routing-options static route 10.2.2.0/24 next-hop 10.0.12.2 && commit',
      type: 'route-exists',
      nodeId: 'r1',
      table: 'inet.0',
      prefix: '10.2.2.0/24',
      protocol: 'Static',
      nextHop: '10.0.12.2',
    },
    {
      id: 'l3-r2-route',
      description: 'R2 has active static route to 10.1.1.0/24 via 10.0.12.1',
      hint: 'On R2: set routing-options static route 10.1.1.0/24 next-hop 10.0.12.1 && commit',
      type: 'route-exists',
      nodeId: 'r2',
      table: 'inet.0',
      prefix: '10.1.1.0/24',
      protocol: 'Static',
      nextHop: '10.0.12.1',
    },
    {
      id: 'l3-ping',
      description: 'End-to-end ping from PC1 (10.1.1.10) to PC2 (10.2.2.20) succeeds',
      hint: 'Ensure both R1 and R2 have committed bidirectional static routes',
      type: 'ping',
      fromNodeId: 'pc1',
      destinationIp: '10.2.2.20',
      expectReachable: true,
    },
  ],
};

// Lab 4: Switch VLANs, Trunks & IRB Inter-VLAN Routing
const lab4Sw1Cfg = buildCfg([
  ['system', 'host-name', 'SW1'],
  ['system', 'root-authentication', 'plain-text-password', 'Juniper123!'],
  ['vlans', 'SALES', 'vlan-id', '10'],
  ['vlans', 'SALES', 'l3-interface', 'irb.10'],
  ['vlans', 'ENG', 'vlan-id', '20'],
  ['vlans', 'ENG', 'l3-interface', 'irb.20'],
  ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'ethernet-switching', 'interface-mode', 'access'],
  ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'ethernet-switching', 'vlan', 'members', 'SALES'],
  ['interfaces', 'ge-0/0/1', 'unit', '0', 'family', 'ethernet-switching', 'interface-mode', 'trunk'],
  ['interfaces', 'ge-0/0/1', 'unit', '0', 'family', 'ethernet-switching', 'vlan', 'members', 'SALES'],
  ['interfaces', 'irb', 'unit', '10', 'family', 'inet', 'address', '10.10.10.1/24'],
  ['interfaces', 'irb', 'unit', '20', 'family', 'inet', 'address', '10.20.20.1/24'],
]);

const lab4Sw2Cfg = buildCfg([
  ['system', 'host-name', 'SW2'],
  ['system', 'root-authentication', 'plain-text-password', 'Juniper123!'],
  ['vlans', 'SALES', 'vlan-id', '10'],
  ['vlans', 'ENG', 'vlan-id', '20'],
  ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'ethernet-switching', 'interface-mode', 'access'],
  ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'ethernet-switching', 'vlan', 'members', 'SALES'],
  ['interfaces', 'ge-0/0/1', 'unit', '0', 'family', 'ethernet-switching', 'interface-mode', 'trunk'],
  ['interfaces', 'ge-0/0/1', 'unit', '0', 'family', 'ethernet-switching', 'vlan', 'members', 'SALES'],
  ['interfaces', 'ge-0/0/1', 'unit', '0', 'family', 'ethernet-switching', 'vlan', 'members', 'ENG'],
]);

const lab4: LabPreset = {
  id: 'lab-4-vlans-trunk-irb',
  title: 'Lab 4: Switch VLANs, Trunks & IRB',
  jnciaSection: 'JN0-106 Sec 1 & 4',
  difficulty: 'Intermediate',
  summary:
    'SW1 routes between SALES (VLAN 10, irb.10) and ENG (VLAN 20, irb.20), but PC2 cannot reach PC1 due to a missing trunk VLAN member on SW1 and wrong access VLAN on SW2.',
  objectives: [
    'On SW1, allow VLAN `ENG` on trunk port `ge-0/0/1` and `commit`',
    'On SW2, move access port `ge-0/0/0` (facing PC2) from `SALES` to `ENG` and `commit`',
    'Inspect `show vlans` and confirm `ping 10.20.20.20` from PC1 succeeds via IRB',
  ],
  document: {
    schemaVersion: 1,
    id: 'lab-4-vlans-trunk-irb',
    name: 'Lab 4: Switch VLANs, Trunks & IRB',
    activeLabId: 'lab-4-vlans-trunk-irb',
    nodes: [
      makeHost('pc1', 'PC1', 60, 160, '10.10.10.10/24', '10.10.10.1'),
      makeSwitch('sw1', 'SW1', 260, 160, lab4Sw1Cfg),
      makeSwitch('sw2', 'SW2', 480, 160, lab4Sw2Cfg),
      makeHost('pc2', 'PC2', 680, 160, '10.20.20.20/24', '10.20.20.1'),
    ],
    links: [
      { id: 'l4-1', a: { nodeId: 'pc1', ifName: 'eth0' }, b: { nodeId: 'sw1', ifName: 'ge-0/0/0' } },
      { id: 'l4-2', a: { nodeId: 'sw1', ifName: 'ge-0/0/1' }, b: { nodeId: 'sw2', ifName: 'ge-0/0/1' } },
      { id: 'l4-3', a: { nodeId: 'sw2', ifName: 'ge-0/0/0' }, b: { nodeId: 'pc2', ifName: 'eth0' } },
    ],
  },
  assertions: [
    {
      id: 'l4-sw1-trunk',
      description: 'SW1 trunk ge-0/0/1 carries VLAN 20 (ENG)',
      hint: 'On SW1: set interfaces ge-0/0/1 unit 0 family ethernet-switching vlan members ENG && commit',
      type: 'vlan-member',
      nodeId: 'sw1',
      vlanId: 20,
      interfaceName: 'ge-0/0/1',
    },
    {
      id: 'l4-sw2-access',
      description: 'SW2 access port ge-0/0/0 belongs to VLAN 20 (ENG)',
      hint: 'On SW2: delete ... vlan members SALES; set ... vlan members ENG; commit',
      type: 'vlan-member',
      nodeId: 'sw2',
      vlanId: 20,
      interfaceName: 'ge-0/0/0',
    },
    {
      id: 'l4-ping',
      description: 'Inter-VLAN ping from PC1 (10.10.10.10) to PC2 (10.20.20.20) succeeds',
      hint: 'Verify `show vlans` shows ge-0/0/1.0* and irb.20* on SW1',
      type: 'ping',
      fromNodeId: 'pc1',
      destinationIp: '10.20.20.20',
      expectReachable: true,
    },
  ],
};

// Lab 5: Stateless Firewall Filter & Routing Policy
const lab5R1Cfg = buildCfg([
  ['system', 'host-name', 'R1'],
  ['system', 'root-authentication', 'plain-text-password', 'Juniper123!'],
  ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'address', '10.1.1.1/24'],
  ['interfaces', 'ge-0/0/1', 'unit', '0', 'family', 'inet', 'address', '10.0.12.1/30'],
  ['routing-options', 'static', 'route', '10.2.2.0/24', 'next-hop', '10.0.12.2'],
  ['routing-options', 'static', 'route', '192.168.99.0/24', 'next-hop', '10.0.12.2'],
]);

const lab5R2Cfg = buildCfg([
  ['system', 'host-name', 'R2'],
  ['system', 'root-authentication', 'plain-text-password', 'Juniper123!'],
  ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'address', '10.0.12.2/30'],
  ['interfaces', 'ge-0/0/1', 'unit', '0', 'family', 'inet', 'address', '10.2.2.1/24'],
  ['routing-options', 'static', 'route', '10.1.1.0/24', 'next-hop', '10.0.12.1'],
]);

const lab5: LabPreset = {
  id: 'lab-5-firewall-and-policy',
  title: 'Lab 5: Firewall Filter & Routing Policy',
  jnciaSection: 'JN0-106 Sec 7',
  difficulty: 'Intermediate',
  summary:
    'Block ICMP from PC1 on R2 using a stateless firewall filter (while permitting TCP/other traffic via an explicit accept term), and filter bogon route 192.168.99.0/24 on R1 via routing policy.',
  objectives: [
    'On R2, create `firewall family inet filter EDGE-IN`: term `BLOCK-ICMP` matching `source-address 10.1.1.0/24` + `protocol icmp` with `then count blocked-icmp` and `then discard`; term `ALLOW-ALL` with `then accept`',
    'Apply `EDGE-IN` as `input` filter on `R2 ge-0/0/0 unit 0 family inet` and `commit`',
    'On R1, create `policy-options policy-statement BLOCK-BOGON` rejecting `route-filter 192.168.99.0/24 exact` (default `then accept`) and apply under `routing-options forwarding-table export BLOCK-BOGON` and `commit`',
  ],
  document: {
    schemaVersion: 1,
    id: 'lab-5-firewall-and-policy',
    name: 'Lab 5: Firewall Filter & Routing Policy',
    activeLabId: 'lab-5-firewall-and-policy',
    nodes: [
      makeHost('pc1', 'PC1', 60, 160, '10.1.1.10/24', '10.1.1.1'),
      makeRouter('r1', 'R1', 260, 160, lab5R1Cfg),
      makeRouter('r2', 'R2', 480, 160, lab5R2Cfg),
      makeHost('pc2', 'PC2', 680, 160, '10.2.2.20/24', '10.2.2.1'),
    ],
    links: [
      { id: 'l5-1', a: { nodeId: 'pc1', ifName: 'eth0' }, b: { nodeId: 'r1', ifName: 'ge-0/0/0' } },
      { id: 'l5-2', a: { nodeId: 'r1', ifName: 'ge-0/0/1' }, b: { nodeId: 'r2', ifName: 'ge-0/0/0' } },
      { id: 'l5-3', a: { nodeId: 'r2', ifName: 'ge-0/0/1' }, b: { nodeId: 'pc2', ifName: 'eth0' } },
    ],
  },
  assertions: [
    {
      id: 'l5-fw-applied',
      description: 'Firewall filter EDGE-IN is bound to R2 ge-0/0/0 input',
      hint: 'On R2: set interfaces ge-0/0/0 unit 0 family inet filter input EDGE-IN',
      type: 'config-exists',
      nodeId: 'r2',
      path: ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'filter', 'input', 'EDGE-IN'],
    },
    {
      id: 'l5-icmp-blocked',
      description: 'ICMP from PC1 to PC2 is blocked by R2 stateless firewall filter',
      hint: 'Ensure term BLOCK-ICMP matches source-address 10.1.1.0/24 and protocol icmp with then discard',
      type: 'ping',
      fromNodeId: 'pc1',
      destinationIp: '10.2.2.20',
      protocol: 'icmp',
      expectReachable: false,
    },
    {
      id: 'l5-tcp-allowed',
      description: 'TCP/443 from PC1 to PC2 still passes (explicit accept term avoids implicit discard)',
      hint: 'Add a final term (e.g. ALLOW-ALL) with `then accept` so non-ICMP traffic is not dropped by implicit discard',
      type: 'ping',
      fromNodeId: 'pc1',
      destinationIp: '10.2.2.20',
      protocol: 'tcp',
      dstPort: 443,
      expectReachable: true,
    },
    {
      id: 'l5-policy-bogon',
      description: 'Routing policy BLOCK-BOGON filters 192.168.99.0/24 out of R1 inet.0',
      hint: 'On R1: define BLOCK-BOGON rejecting 192.168.99.0/24 exact (default accept) and apply forwarding-table export BLOCK-BOGON',
      type: 'route-absent',
      nodeId: 'r1',
      table: 'inet.0',
      prefix: '192.168.99.0/24',
    },
  ],
};

// Lab 6: Router-on-a-Stick (vlan-tagging), LACP (ae0) & LLDP
const lab6R1Cfg = buildCfg([
  'system host-name R1-ROAS',
  'system root-authentication plain-text-password Juniper123!',
  'chassis aggregated-devices ethernet device-count 2',
  'protocols lldp interface all',
  'interfaces ge-0/0/0 gigether-options 802.3ad ae0',
  'interfaces ge-0/0/1 gigether-options 802.3ad ae0',
  'interfaces ae0 vlan-tagging',
  'interfaces ae0 aggregated-ether-options lacp passive',
  'interfaces ae0 unit 10 vlan-id 10',
  'interfaces ae0 unit 10 family inet address 10.10.10.1/24',
]);

const lab6Sw1Cfg = buildCfg([
  'system host-name SW1-ELS',
  'system root-authentication plain-text-password Juniper123!',
  'chassis aggregated-devices ethernet device-count 2',
  'protocols lldp interface all',
  'vlans USERS vlan-id 10',
  'vlans SERVERS vlan-id 20',
  'interfaces ge-0/0/0 ether-options 802.3ad ae0',
  'interfaces ge-0/0/1 ether-options 802.3ad ae0',
  'interfaces ae0 aggregated-ether-options lacp passive',
  'interfaces ae0 unit 0 family ethernet-switching interface-mode trunk',
  'interfaces ae0 unit 0 family ethernet-switching vlan members USERS',
  'interfaces ae0 unit 0 family ethernet-switching vlan members SERVERS',
  'interfaces ge-0/0/2 unit 0 family ethernet-switching interface-mode access',
  'interfaces ge-0/0/2 unit 0 family ethernet-switching vlan members USERS',
  'interfaces ge-0/0/3 unit 0 family ethernet-switching interface-mode access',
  'interfaces ge-0/0/3 unit 0 family ethernet-switching vlan members SERVERS',
]);

const lab6: LabPreset = {
  id: 'lab-6-roas-lacp-lldp',
  title: 'Lab 6: ROAS, LACP (ae0) & LLDP',
  jnciaSection: 'EX ELS + MX Real-Case',
  difficulty: 'Intermediate',
  summary:
    'R1 and SW1 are dual-cabled into LACP bundle ae0, but both sides are LACP passive (bundle down) and R1 is missing unit 20 (VLAN 20) for inter-VLAN routing.',
  objectives: [
    'On SW1 (or R1), set `interfaces ae0 aggregated-ether-options lacp active` and `commit` so `show lacp interfaces` reaches `Collecting/Distributing`',
    'On R1, add `set interfaces ae0 unit 20 vlan-id 20` and `set interfaces ae0 unit 20 family inet address 10.20.20.1/24` then `commit`',
    'Verify `show lldp neighbors`, `show lacp interfaces`, and `ping 10.20.20.20` from PC1',
  ],
  document: {
    schemaVersion: 1,
    id: 'lab-6-roas-lacp-lldp',
    name: 'Lab 6: ROAS, LACP (ae0) & LLDP',
    activeLabId: 'lab-6-roas-lacp-lldp',
    nodes: [
      makeRouter('r1', 'R1', 260, 80, lab6R1Cfg),
      makeSwitch('sw1', 'SW1', 260, 220, lab6Sw1Cfg),
      makeHost('pc1', 'PC1', 100, 340, '10.10.10.10/24', '10.10.10.1'),
      makeHost('pc2', 'PC2', 420, 340, '10.20.20.20/24', '10.20.20.1'),
    ],
    links: [
      { id: 'l6-1', a: { nodeId: 'r1', ifName: 'ge-0/0/0' }, b: { nodeId: 'sw1', ifName: 'ge-0/0/0' } },
      { id: 'l6-2', a: { nodeId: 'r1', ifName: 'ge-0/0/1' }, b: { nodeId: 'sw1', ifName: 'ge-0/0/1' } },
      { id: 'l6-3', a: { nodeId: 'sw1', ifName: 'ge-0/0/2' }, b: { nodeId: 'pc1', ifName: 'eth0' } },
      { id: 'l6-4', a: { nodeId: 'sw1', ifName: 'ge-0/0/3' }, b: { nodeId: 'pc2', ifName: 'eth0' } },
    ],
  },
  assertions: [
    {
      id: 'l6-lacp',
      description: 'LACP bundle ae0 is Up with 2 active member links on SW1',
      hint: 'On SW1: delete interfaces ae0 aggregated-ether-options lacp passive; set interfaces ae0 aggregated-ether-options lacp active; commit',
      type: 'lacp-up',
      nodeId: 'sw1',
      bundleName: 'ae0',
      minActiveLinks: 2,
    },
    {
      id: 'l6-lldp',
      description: 'LLDP neighbor R1-ROAS discovered on SW1 ge-0/0/0',
      hint: 'Verify `show lldp neighbors` on SW1',
      type: 'lldp-neighbor',
      nodeId: 'sw1',
      localInterface: 'ge-0/0/0',
      remoteSystemName: 'R1-ROAS',
    },
    {
      id: 'l6-ping',
      description: 'Inter-VLAN ROAS ping PC1 (VLAN 10) -> PC2 (VLAN 20) succeeds over ae0',
      hint: 'On R1: set interfaces ae0 unit 20 vlan-id 20; set interfaces ae0 unit 20 family inet address 10.20.20.1/24; commit',
      type: 'ping',
      fromNodeId: 'pc1',
      destinationIp: '10.20.20.20',
      expectReachable: true,
    },
  ],
};

// Lab 7: RSTP Root Bridge & L2 Loop Redundancy
const makeLab7Sw = (name: string, priority: string) =>
  buildCfg([
    `system host-name ${name}`,
    'system root-authentication plain-text-password Juniper123!',
    'vlans CORP vlan-id 10',
    `protocols rstp bridge-priority ${priority}`,
    'interfaces ge-0/0/0 unit 0 family ethernet-switching interface-mode trunk',
    'interfaces ge-0/0/0 unit 0 family ethernet-switching vlan members CORP',
    'interfaces ge-0/0/1 unit 0 family ethernet-switching interface-mode trunk',
    'interfaces ge-0/0/1 unit 0 family ethernet-switching vlan members CORP',
    'interfaces ge-0/0/2 unit 0 family ethernet-switching interface-mode access',
    'interfaces ge-0/0/2 unit 0 family ethernet-switching vlan members CORP',
  ]);

const lab7: LabPreset = {
  id: 'lab-7-rstp-redundancy',
  title: 'Lab 7: RSTP Root Bridge & Failover',
  jnciaSection: 'EX ELS RSTP (802.1w)',
  difficulty: 'Intermediate',
  summary:
    'A 3-switch triangle currently has SW3 as Root Bridge (priority 8k). Configure SW1 as primary Root Bridge (`bridge-priority 4k`) so SW3 blocks the redundant SW2↔SW3 link.',
  objectives: [
    'Inspect `show spanning-tree bridge` and `show spanning-tree interface` on SW1/SW2/SW3',
    'On SW1, set `protocols rstp bridge-priority 4k` (and `16k` on SW3) then `commit`',
    'Confirm SW1 is Root Bridge, SW3 `ge-0/0/1` is `ALT`/`BLK`, and PC1 ↔ PC2 ping stays green',
  ],
  document: {
    schemaVersion: 1,
    id: 'lab-7-rstp-redundancy',
    name: 'Lab 7: RSTP Root Bridge & Failover',
    activeLabId: 'lab-7-rstp-redundancy',
    nodes: [
      makeSwitch('sw1', 'SW1', 320, 60, makeLab7Sw('SW1', '32k')),
      makeSwitch('sw2', 'SW2', 160, 210, makeLab7Sw('SW2', '12k')),
      makeSwitch('sw3', 'SW3', 480, 210, makeLab7Sw('SW3', '8k')),
      makeHost('pc1', 'PC1', 80, 340, '10.10.0.10/24', '10.10.0.1'),
      makeHost('pc2', 'PC2', 560, 340, '10.10.0.20/24', '10.10.0.1'),
    ],
    links: [
      { id: 'l7-12', a: { nodeId: 'sw1', ifName: 'ge-0/0/0' }, b: { nodeId: 'sw2', ifName: 'ge-0/0/0' } },
      { id: 'l7-13', a: { nodeId: 'sw1', ifName: 'ge-0/0/1' }, b: { nodeId: 'sw3', ifName: 'ge-0/0/0' } },
      { id: 'l7-23', a: { nodeId: 'sw2', ifName: 'ge-0/0/1' }, b: { nodeId: 'sw3', ifName: 'ge-0/0/1' } },
      { id: 'l7-p1', a: { nodeId: 'sw2', ifName: 'ge-0/0/2' }, b: { nodeId: 'pc1', ifName: 'eth0' } },
      { id: 'l7-p2', a: { nodeId: 'sw3', ifName: 'ge-0/0/2' }, b: { nodeId: 'pc2', ifName: 'eth0' } },
    ],
  },
  assertions: [
    {
      id: 'l7-sw1-root',
      description: 'SW1 is elected as the RSTP Root Bridge',
      hint: 'On SW1: set protocols rstp bridge-priority 4k && commit',
      type: 'stp-role',
      nodeId: 'sw1',
      isRoot: true,
    },
    {
      id: 'l7-sw3-blk',
      description: 'SW3 ge-0/0/1 (facing SW2) is Alternate/Blocking to prevent L2 loops',
      hint: 'Ensure SW3 priority is higher than SW2 (e.g. set protocols rstp bridge-priority 16k on SW3 && commit)',
      type: 'stp-role',
      nodeId: 'sw3',
      interfaceName: 'ge-0/0/1',
      expectedRole: 'ALT',
      expectedState: 'BLK',
    },
    {
      id: 'l7-ping',
      description: 'PC1 -> PC2 ping succeeds over the loop-free RSTP topology',
      hint: 'Verify all trunk links allow VLAN CORP and run ping 10.10.0.20 from PC1',
      type: 'ping',
      fromNodeId: 'pc1',
      destinationIp: '10.10.0.20',
      expectReachable: true,
    },
  ],
};

// Lab 8: Multi-Area OSPFv2 Troubleshooting
const lab8R1Cfg = buildCfg([
  'system host-name R1',
  'system root-authentication plain-text-password Juniper123!',
  'interfaces lo0 unit 0 family inet address 1.1.1.1/32',
  'interfaces ge-0/0/0 unit 0 family inet address 10.0.12.1/30',
  'protocols ospf area 0.0.0.0 interface ge-0/0/0.0',
  'protocols ospf area 0.0.0.0 interface lo0.0 passive',
]);

const lab8R2Cfg = buildCfg([
  'system host-name R2-ABR',
  'system root-authentication plain-text-password Juniper123!',
  'interfaces lo0 unit 0 family inet address 2.2.2.2/32',
  'interfaces ge-0/0/0 unit 0 family inet address 10.0.12.2/30',
  'interfaces ge-0/0/1 unit 0 family inet address 10.0.23.1/30',
  'protocols ospf area 0.0.0.0 interface ge-0/0/0.0',
  'protocols ospf area 0.0.0.0 interface lo0.0 passive',
  'protocols ospf area 0.0.0.1 interface ge-0/0/1.0',
]);

const lab8R3Cfg = buildCfg([
  'system host-name R3',
  'system root-authentication plain-text-password Juniper123!',
  'interfaces lo0 unit 0 family inet address 3.3.3.3/32',
  'interfaces ge-0/0/0 unit 0 family inet address 10.0.23.2/30',
  'protocols ospf area 0.0.0.2 interface ge-0/0/0.0',
]);

const lab8: LabPreset = {
  id: 'lab-8-ospf-multi-area',
  title: 'Lab 8: Multi-Area OSPFv2',
  jnciaSection: 'JN0-106 Sec 6 (OSPF)',
  difficulty: 'Intermediate',
  summary:
    'R2 acts as an ABR between Area 0.0.0.0 (R1) and Area 0.0.0.1 (R3), but R3 is misconfigured in Area 0.0.0.2 and does not advertise lo0.0.',
  objectives: [
    'Run `show ospf neighbor` on R3 to diagnose the Area mismatch',
    'Move R3 `ge-0/0/0.0` to `area 0.0.0.1`, add `lo0.0 passive` to `area 0.0.0.1`, and `commit`',
    'Verify `show route protocol ospf` on R1 shows `3.3.3.3/32` and `ping 3.3.3.3 source 1.1.1.1` succeeds',
  ],
  document: {
    schemaVersion: 1,
    id: 'lab-8-ospf-multi-area',
    name: 'Lab 8: Multi-Area OSPFv2',
    activeLabId: 'lab-8-ospf-multi-area',
    nodes: [
      makeRouter('r1', 'R1', 120, 160, lab8R1Cfg),
      makeRouter('r2', 'R2', 340, 160, lab8R2Cfg),
      makeRouter('r3', 'R3', 560, 160, lab8R3Cfg),
    ],
    links: [
      { id: 'l8-12', a: { nodeId: 'r1', ifName: 'ge-0/0/0' }, b: { nodeId: 'r2', ifName: 'ge-0/0/0' } },
      { id: 'l8-23', a: { nodeId: 'r2', ifName: 'ge-0/0/1' }, b: { nodeId: 'r3', ifName: 'ge-0/0/0' } },
    ],
  },
  assertions: [
    {
      id: 'l8-r3-full',
      description: 'R3 forms Full OSPF adjacency with R2-ABR in Area 0.0.0.1',
      hint: 'On R3: delete protocols ospf area 0.0.0.2; set protocols ospf area 0.0.0.1 interface ge-0/0/0.0; set protocols ospf area 0.0.0.1 interface lo0.0 passive; commit',
      type: 'ospf-neighbor',
      nodeId: 'r3',
      expectedFullCount: 1,
    },
    {
      id: 'l8-r1-route',
      description: 'R1 learns R3 loopback 3.3.3.3/32 via OSPF Type-3 summary',
      hint: 'Ensure R3 advertises lo0.0 passive in area 0.0.0.1',
      type: 'route-exists',
      nodeId: 'r1',
      table: 'inet.0',
      prefix: '3.3.3.3/32',
      protocol: 'OSPF',
    },
    {
      id: 'l8-ping',
      description: 'End-to-end loopback ping R1 (1.1.1.1) -> R3 (3.3.3.3) succeeds',
      hint: 'Verify `show ospf neighbor` on R2 shows 2 Full neighbors',
      type: 'ping',
      fromNodeId: 'r1',
      sourceIp: '1.1.1.1',
      destinationIp: '3.3.3.3',
      expectReachable: true,
    },
  ],
};

// Lab 9: eBGP & iBGP Peering + Policy (next-hop self)
const lab9R1Cfg = buildCfg([
  'system host-name AS65001-R1',
  'system root-authentication plain-text-password Juniper123!',
  'routing-options autonomous-system 65001',
  'interfaces lo0 unit 0 family inet address 1.1.1.1/32',
  'interfaces ge-0/0/0 unit 0 family inet address 10.0.12.1/30',
  'policy-options policy-statement ADV-LO0 term T1 from route-filter 1.1.1.1/32 exact',
  'policy-options policy-statement ADV-LO0 term T1 then accept',
  'protocols bgp group EBGP type external',
  'protocols bgp group EBGP export ADV-LO0',
  'protocols bgp group EBGP neighbor 10.0.12.2 peer-as 65999',
]);

const lab9R2Cfg = buildCfg([
  'system host-name AS65002-EDGE',
  'system root-authentication plain-text-password Juniper123!',
  'routing-options autonomous-system 65002',
  'interfaces lo0 unit 0 family inet address 2.2.2.2/32',
  'interfaces ge-0/0/0 unit 0 family inet address 10.0.12.2/30',
  'interfaces ge-0/0/1 unit 0 family inet address 10.0.23.1/30',
  'policy-options policy-statement NHS then next-hop self',
  'policy-options policy-statement NHS then local-preference 200',
  'policy-options policy-statement NHS then accept',
  'policy-options policy-statement ADV-CORE term T1 from route-filter 3.3.3.3/32 exact',
  'policy-options policy-statement ADV-CORE term T1 then accept',
  'protocols ospf area 0.0.0.0 interface ge-0/0/1.0',
  'protocols ospf area 0.0.0.0 interface lo0.0 passive',
  'protocols bgp group EBGP type external',
  'protocols bgp group EBGP export ADV-CORE',
  'protocols bgp group EBGP neighbor 10.0.12.1 peer-as 65001',
  'protocols bgp group IBGP type internal',
  'protocols bgp group IBGP local-address 2.2.2.2',
  'protocols bgp group IBGP neighbor 3.3.3.3',
]);

const lab9R3Cfg = buildCfg([
  'system host-name AS65002-CORE',
  'system root-authentication plain-text-password Juniper123!',
  'routing-options autonomous-system 65002',
  'interfaces lo0 unit 0 family inet address 3.3.3.3/32',
  'interfaces ge-0/0/0 unit 0 family inet address 10.0.23.2/30',
  'protocols ospf area 0.0.0.0 interface ge-0/0/0.0',
  'protocols ospf area 0.0.0.0 interface lo0.0 passive',
  'protocols bgp group IBGP type internal',
  'protocols bgp group IBGP local-address 3.3.3.3',
  'protocols bgp group IBGP neighbor 2.2.2.2',
]);

const lab9: LabPreset = {
  id: 'lab-9-bgp-peering-policy',
  title: 'Lab 9: eBGP/iBGP & next-hop self',
  jnciaSection: 'ISP BGP + Policy',
  difficulty: 'Advanced',
  summary:
    'R1 (AS 65001) has a wrong peer-as (65999) for R2 (AS 65002), and R2 is missing `export NHS` (`next-hop self`) on its iBGP group toward R3 so R3 cannot resolve 1.1.1.1/32.',
  objectives: [
    'On R1, fix `protocols bgp group EBGP neighbor 10.0.12.2 peer-as 65002` and `commit`',
    'On R2, apply `set protocols bgp group IBGP export NHS` (next-hop self) and `commit`',
    'Verify `show bgp summary` is Established on all routers and `ping 1.1.1.1 source 3.3.3.3` from R3 succeeds',
  ],
  document: {
    schemaVersion: 1,
    id: 'lab-9-bgp-peering-policy',
    name: 'Lab 9: eBGP/iBGP & next-hop self',
    activeLabId: 'lab-9-bgp-peering-policy',
    nodes: [
      makeRouter('r1', 'R1', 120, 160, lab9R1Cfg),
      makeRouter('r2', 'R2', 340, 160, lab9R2Cfg),
      makeRouter('r3', 'R3', 560, 160, lab9R3Cfg),
    ],
    links: [
      { id: 'l9-12', a: { nodeId: 'r1', ifName: 'ge-0/0/0' }, b: { nodeId: 'r2', ifName: 'ge-0/0/0' } },
      { id: 'l9-23', a: { nodeId: 'r2', ifName: 'ge-0/0/1' }, b: { nodeId: 'r3', ifName: 'ge-0/0/0' } },
    ],
  },
  assertions: [
    {
      id: 'l9-ebgp',
      description: 'R1 eBGP peer 10.0.12.2 reaches Established state',
      hint: 'On R1: set protocols bgp group EBGP neighbor 10.0.12.2 peer-as 65002 && commit',
      type: 'bgp-peer',
      nodeId: 'r1',
      peerIp: '10.0.12.2',
      expectedState: 'Established',
    },
    {
      id: 'l9-r3-bgp',
      description: 'R3 installs active BGP route 1.1.1.1/32 via next-hop self',
      hint: 'On R2: set protocols bgp group IBGP export NHS && commit',
      type: 'route-exists',
      nodeId: 'r3',
      table: 'inet.0',
      prefix: '1.1.1.1/32',
      protocol: 'BGP',
    },
    {
      id: 'l9-ping',
      description: 'End-to-end ping R3 (3.3.3.3) -> R1 (1.1.1.1) succeeds via BGP over OSPF',
      hint: 'Check `show route 1.1.1.1` on R3',
      type: 'ping',
      fromNodeId: 'r3',
      sourceIp: '3.3.3.3',
      destinationIp: '1.1.1.1',
      expectReachable: true,
    },
  ],
};

// Lab 10: uRPF (rpf-check), Protect-RE (lo0) & deactivate
const lab10R1Cfg = buildCfg([
  'system host-name R1',
  'system root-authentication plain-text-password Juniper123!',
  'interfaces lo0 unit 0 family inet address 1.1.1.1/32',
  'interfaces ge-0/0/0 unit 0 family inet address 10.0.12.1/30',
  'routing-options static route 2.2.2.2/32 next-hop 10.0.12.2',
]);

const lab10R2Cfg = buildCfg([
  'system host-name R2-SEC',
  'system root-authentication plain-text-password Juniper123!',
  'interfaces lo0 unit 0 family inet address 2.2.2.2/32',
  'interfaces lo0 unit 0 family inet filter input PROTECT-RE',
  'interfaces ge-0/0/0 unit 0 family inet address 10.0.12.2/30',
  'firewall family inet filter PROTECT-RE term DENY-ALL then discard',
  'firewall family inet filter PROTECT-RE term ALLOW-MGMT from source-address 10.0.12.0/30',
  'firewall family inet filter PROTECT-RE term ALLOW-MGMT then accept',
]);

const lab10: LabPreset = {
  id: 'lab-10-urpf-protect-re',
  title: 'Lab 10: uRPF, Protect-RE & deactivate',
  jnciaSection: 'JN0-106 Sec 7 (Hardening)',
  difficulty: 'Intermediate',
  summary:
    'R2 has a Protect-RE filter on lo0 whose first term `DENY-ALL` blocks legitimate management pings from 10.0.12.1, while `ge-0/0/0` lacks strict uRPF protection against spoofed source 1.1.1.1.',
  objectives: [
    'On R2, run `deactivate firewall family inet filter PROTECT-RE term DENY-ALL`',
    'On R2, enable strict uRPF: `set interfaces ge-0/0/0 unit 0 family inet rpf-check` and `commit`',
    'Confirm 10.0.12.1 -> 2.2.2.2 succeeds while spoofed source 1.1.1.1 -> 2.2.2.2 is dropped by uRPF',
  ],
  document: {
    schemaVersion: 1,
    id: 'lab-10-urpf-protect-re',
    name: 'Lab 10: uRPF, Protect-RE & deactivate',
    activeLabId: 'lab-10-urpf-protect-re',
    nodes: [
      makeRouter('r1', 'R1', 200, 160, lab10R1Cfg),
      makeRouter('r2', 'R2', 460, 160, lab10R2Cfg),
    ],
    links: [
      { id: 'l10-12', a: { nodeId: 'r1', ifName: 'ge-0/0/0' }, b: { nodeId: 'r2', ifName: 'ge-0/0/0' } },
    ],
  },
  assertions: [
    {
      id: 'l10-rpf',
      description: 'Strict uRPF (rpf-check) is enabled on R2 ge-0/0/0',
      hint: 'On R2: set interfaces ge-0/0/0 unit 0 family inet rpf-check && commit',
      type: 'config-exists',
      nodeId: 'r2',
      path: ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'rpf-check'],
    },
    {
      id: 'l10-mgmt-ok',
      description: 'Legitimate management ping 10.0.12.1 -> 2.2.2.2 passes Protect-RE',
      hint: 'On R2: deactivate firewall family inet filter PROTECT-RE term DENY-ALL && commit',
      type: 'ping',
      fromNodeId: 'r1',
      sourceIp: '10.0.12.1',
      destinationIp: '2.2.2.2',
      expectReachable: true,
    },
    {
      id: 'l10-spoof-drop',
      description: 'Unrouted spoofed source 1.1.1.1 -> 2.2.2.2 is dropped',
      hint: 'Keep strict rpf-check active on R2 ge-0/0/0',
      type: 'ping',
      fromNodeId: 'r1',
      sourceIp: '1.1.1.1',
      destinationIp: '2.2.2.2',
      expectReachable: false,
    },
  ],
};

// Lab 11: Multi-Tenant routing-instances (VRF)
const lab11PeCfg = buildCfg([
  'system host-name PE1',
  'system root-authentication plain-text-password Juniper123!',
  'interfaces ge-0/0/0 unit 0 family inet address 10.0.0.1/24',
  'interfaces ge-0/0/1 unit 0 family inet address 10.0.0.1/24',
]);

const lab11CeACfg = buildCfg([
  'system host-name CE-A',
  'system root-authentication plain-text-password Juniper123!',
  'interfaces ge-0/0/0 unit 0 family inet address 10.0.0.10/24',
]);

const lab11CeBCfg = buildCfg([
  'system host-name CE-B',
  'system root-authentication plain-text-password Juniper123!',
  'interfaces ge-0/0/0 unit 0 family inet address 10.0.0.20/24',
]);

const lab11: LabPreset = {
  id: 'lab-11-vrf-routing-instances',
  title: 'Lab 11: Multi-Tenant VRF Isolation',
  jnciaSection: 'MX Routing Instances',
  difficulty: 'Advanced',
  summary:
    'CE-A (10.0.0.10/24) and CE-B (10.0.0.20/24) use overlapping 10.0.0.0/24 addressing on PE1. Isolate them into separate `routing-instances` (`CUST-A` and `CUST-B`).',
  objectives: [
    'On PE1, configure `routing-instances CUST-A instance-type virtual-router` with `interface ge-0/0/0.0`',
    'On PE1, configure `routing-instances CUST-B instance-type virtual-router` with `interface ge-0/0/1.0` and `commit`',
    'Verify `show route instance` and `ping 10.0.0.10 routing-instance CUST-A` (isolated from CE-B)',
  ],
  document: {
    schemaVersion: 1,
    id: 'lab-11-vrf-routing-instances',
    name: 'Lab 11: Multi-Tenant VRF Isolation',
    activeLabId: 'lab-11-vrf-routing-instances',
    nodes: [
      makeRouter('cea', 'CE-A', 120, 100, lab11CeACfg),
      makeRouter('pe1', 'PE1', 360, 170, lab11PeCfg),
      makeRouter('ceb', 'CE-B', 120, 240, lab11CeBCfg),
    ],
    links: [
      { id: 'l11-a', a: { nodeId: 'cea', ifName: 'ge-0/0/0' }, b: { nodeId: 'pe1', ifName: 'ge-0/0/0' } },
      { id: 'l11-b', a: { nodeId: 'ceb', ifName: 'ge-0/0/0' }, b: { nodeId: 'pe1', ifName: 'ge-0/0/1' } },
    ],
  },
  assertions: [
    {
      id: 'l11-vrf-a-route',
      description: 'PE1 has active route 10.0.0.0/24 in CUST-A.inet.0',
      hint: 'On PE1: set routing-instances CUST-A instance-type virtual-router; set routing-instances CUST-A interface ge-0/0/0.0; commit',
      type: 'route-exists',
      nodeId: 'pe1',
      table: 'CUST-A.inet.0',
      prefix: '10.0.0.0/24',
    },
    {
      id: 'l11-vrf-b-route',
      description: 'PE1 has active route 10.0.0.0/24 in CUST-B.inet.0',
      hint: 'On PE1: set routing-instances CUST-B instance-type virtual-router; set routing-instances CUST-B interface ge-0/0/1.0; commit',
      type: 'route-exists',
      nodeId: 'pe1',
      table: 'CUST-B.inet.0',
      prefix: '10.0.0.0/24',
    },
    {
      id: 'l11-ping-a',
      description: 'Ping 10.0.0.10 inside CUST-A succeeds',
      hint: 'Run: ping 10.0.0.10 routing-instance CUST-A',
      type: 'ping',
      fromNodeId: 'pe1',
      destinationIp: '10.0.0.10',
      routingInstance: 'CUST-A',
      expectReachable: true,
    },
    {
      id: 'l11-isolated',
      description: 'CE-B (10.0.0.20) is unreachable from inside CUST-A (VRF isolated)',
      hint: 'Ensure ge-0/0/1.0 is bound to CUST-B, not CUST-A',
      type: 'ping',
      fromNodeId: 'pe1',
      destinationIp: '10.0.0.20',
      routingInstance: 'CUST-A',
      expectReachable: false,
    },
  ],
};

export const JNCIA_LAB_PRESETS: readonly LabPreset[] = [
  lab1,
  lab2,
  lab3,
  lab4,
  lab5,
  lab6,
  lab7,
  lab8,
  lab9,
  lab10,
  lab11,
];

export function getPresetById(id: string): LabPreset | undefined {
  return JNCIA_LAB_PRESETS.find((p) => p.id === id);
}
