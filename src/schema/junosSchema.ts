import { registerConfigSyntaxLookup } from '../engine/configTree.ts';
import {
  isValidIpv4Address,
  isValidIpv4Cidr,
  isValidIpv6Address,
  isValidIpv6Cidr,
} from '../engine/configValidators.ts';
import type {
  ArgType,
  CommandMode,
  CommandNode,
  CompiledSchemaNode,
  CompletionCandidate,
  CompletionResult,
  DeviceRole,
  HelpEntry,
  SchemaContext,
} from './commandTypes.ts';
import {
  advanceCompiled,
  compileSchema,
  findPrefixMatches,
  getLegacyElsHint,
  isCompiledNodeAllowed,
  lookupConfigSyntaxMeta,
} from './schemaCompiler.ts';
import { INTERFACES_SCHEMA } from './trees/interfaces.ts';
import {
  buildConfigRootSchema,
  buildOperationalSchema,
  PIPE_SCHEMA,
} from './trees/operational.ts';
import { FIREWALL_SCHEMA, POLICY_OPTIONS_SCHEMA } from './trees/policyFirewall.ts';
import {
  PROTOCOLS_SCHEMA,
  ROUTING_INSTANCES_SCHEMA,
  ROUTING_OPTIONS_SCHEMA,
} from './trees/routingProtocols.ts';
import { SWITCH_OPTIONS_SCHEMA, VLANS_SCHEMA } from './trees/switching.ts';
import { buildGroupsSchema, CHASSIS_SCHEMA, SYSTEM_SCHEMA } from './trees/systemChassis.ts';

export { PIPE_SCHEMA };

const CORE_CONFIG_TOP_LEVEL: readonly CommandNode[] = [
  SYSTEM_SCHEMA,
  CHASSIS_SCHEMA,
  INTERFACES_SCHEMA,
  VLANS_SCHEMA,
  SWITCH_OPTIONS_SCHEMA,
  ROUTING_OPTIONS_SCHEMA,
  PROTOCOLS_SCHEMA,
  ROUTING_INSTANCES_SCHEMA,
  POLICY_OPTIONS_SCHEMA,
  FIREWALL_SCHEMA,
];

export const CONFIG_HIERARCHY_SCHEMA: readonly CommandNode[] = [
  ...CORE_CONFIG_TOP_LEVEL,
  ...buildGroupsSchema(CORE_CONFIG_TOP_LEVEL),
];

export const OPERATIONAL_SCHEMA: readonly CommandNode[] = buildOperationalSchema(CONFIG_HIERARCHY_SCHEMA);

export const CONFIGURATION_ROOT_SCHEMA: readonly CommandNode[] = buildConfigRootSchema(
  CONFIG_HIERARCHY_SCHEMA,
  OPERATIONAL_SCHEMA,
);

export const HOST_SCHEMA: readonly CommandNode[] = [
  {
    keyword: 'ip',
    help: 'Show / manipulate routing, network devices, and addresses',
    children: [
      {
        keyword: 'addr',
        help: 'Protocol address management',
        executable: true,
        children: [
          { keyword: 'show', help: 'Display IP addresses on interfaces', executable: true },
          {
            keyword: 'add',
            help: 'Add IPv4/IPv6 address (ip addr add <cidr> dev eth0)',
            children: [
              {
                keyword: '<cidr>',
                help: 'IP address with prefix',
                isArg: true,
                argType: 'ip-cidr',
                children: [
                  {
                    keyword: 'dev',
                    help: 'Target device interface',
                    children: [{ keyword: '<interface>', help: 'Interface name (eth0)', isArg: true, argType: 'interface', executable: true }],
                  },
                ],
              },
            ],
          },
          {
            keyword: 'del',
            help: 'Delete IPv4/IPv6 address',
            children: [
              {
                keyword: '<cidr>',
                help: 'IP address with prefix',
                isArg: true,
                argType: 'ip-cidr',
                children: [
                  {
                    keyword: 'dev',
                    help: 'Target device interface',
                    children: [{ keyword: '<interface>', help: 'Interface name (eth0)', isArg: true, argType: 'interface', executable: true }],
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        keyword: 'link',
        help: 'Network device admin state',
        executable: true,
        children: [
          { keyword: 'show', help: 'Show network interfaces', executable: true },
          {
            keyword: 'set',
            help: 'Change interface state (ip link set eth0 up|down)',
            children: [
              {
                keyword: '<interface>',
                help: 'Interface name (eth0)',
                isArg: true,
                argType: 'interface',
                children: [
                  { keyword: 'up', help: 'Bring interface administratively up', executable: true },
                  { keyword: 'down', help: 'Bring interface administratively down', executable: true },
                ],
              },
            ],
          },
        ],
      },
      {
        keyword: 'route',
        help: 'Routing table management',
        executable: true,
        children: [
          { keyword: 'show', help: 'Display host routing table', executable: true },
          {
            keyword: 'add',
            help: 'Add route (ip route add default via <ip>)',
            children: [
              {
                keyword: 'default',
                help: 'Default gateway route',
                children: [
                  {
                    keyword: 'via',
                    help: 'Gateway IP address',
                    children: [{ keyword: '<ip-address>', help: 'Next-hop IP', isArg: true, argType: 'ip-address', executable: true }],
                  },
                ],
              },
              {
                keyword: '<cidr>',
                help: 'Destination prefix',
                isArg: true,
                argType: 'ip-cidr',
                children: [
                  {
                    keyword: 'via',
                    help: 'Next-hop IP address',
                    children: [{ keyword: '<ip-address>', help: 'Next-hop IP', isArg: true, argType: 'ip-address', executable: true }],
                  },
                ],
              },
            ],
          },
          {
            keyword: 'del',
            help: 'Delete route (ip route del default|<cidr>)',
            children: [
              { keyword: 'default', help: 'Delete default gateway', executable: true },
              { keyword: '<cidr>', help: 'Destination prefix', isArg: true, argType: 'ip-cidr', executable: true },
            ],
          },
        ],
      },
    ],
  },
  {
    keyword: 'arp',
    help: 'Display host ARP cache',
    executable: true,
    children: [{ keyword: '-n', help: 'Numeric output (no hostname resolution)', executable: true }],
  },
  {
    keyword: 'ping',
    help: 'Send ICMP echo requests to host',
    children: [
      {
        keyword: '<ip-address>',
        help: 'Destination IP address',
        isArg: true,
        argType: 'ip-address',
        executable: true,
      },
    ],
  },
  {
    keyword: 'traceroute',
    help: 'Print route packets trace to network host',
    children: [
      {
        keyword: '<ip-address>',
        help: 'Destination IP address',
        isArg: true,
        argType: 'ip-address',
        executable: true,
      },
    ],
  },
  {
    keyword: 'hostname',
    help: 'Show or set host system name',
    executable: true,
    children: [{ keyword: '<name>', help: 'New hostname', isArg: true, argType: 'string', executable: true }],
  },
  { keyword: 'ifconfig', help: 'Show network interface addresses', executable: true },
  { keyword: 'clear', help: 'Clear terminal screen', executable: true },
  { keyword: 'help', help: 'List available Linux-style host commands', executable: true },
];

export function validateArgToken(argType: ArgType, token: string): boolean {
  if (token.length === 0) return false;
  switch (argType) {
    case 'string':
      return true;
    case 'ipv4-cidr':
      return isValidIpv4Cidr(token);
    case 'ipv6-cidr':
      return isValidIpv6Cidr(token);
    case 'ip-cidr':
      return isValidIpv4Cidr(token) || isValidIpv6Cidr(token);
    case 'ip-address':
      return isValidIpv4Address(token) || isValidIpv6Address(token);
    case 'interface':
      return /^(ge-\d+\/\d+\/\d+|xe-\d+\/\d+\/\d+|et-\d+\/\d+\/\d+|ae\d+|lo0|irb|eth\d+)(\.\d+)?$/.test(token);
    case 'vlan-id': {
      if (!/^\d+$/.test(token)) return false;
      const n = Number(token);
      return n >= 1 && n <= 4094;
    }
    case 'integer':
      return /^\d+$/.test(token);
    case 'port': {
      if (/^(http|https|ssh|telnet|dns|bgp|ntp|snmp|syslog|ldp|ospf)$/i.test(token)) return true;
      if (!/^\d+$/.test(token)) return false;
      const p = Number(token);
      return p >= 1 && p <= 65535;
    }
    case 'protocol':
      return ['icmp', 'icmpv6', 'tcp', 'udp', 'ospf', 'gre', 'esp', 'ah'].includes(token.toLowerCase());
    case 'asn': {
      if (!/^\d+$/.test(token)) return false;
      const asn = Number(token);
      return asn >= 1 && asn <= 4294967295;
    }
    case 'area-id':
      return isValidIpv4Address(token) || /^\d+$/.test(token);
    case 'mtu': {
      if (!/^\d+$/.test(token)) return false;
      const mtu = Number(token);
      return mtu >= 256 && mtu <= 9192;
    }
    case 'mac-address':
      return /^([0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}$/.test(token);
    case 'filename':
      return /^[a-zA-Z0-9._/-]+$/.test(token) && !token.includes('..');
    case 'range':
      return token.length > 0;
  }
}

let compiledConfigCache: CompiledSchemaNode | undefined;
let compiledOpCache: CompiledSchemaNode | undefined;
let compiledConfigRootCache: CompiledSchemaNode | undefined;
let compiledHostCache: CompiledSchemaNode | undefined;
let compiledPipeCache: CompiledSchemaNode | undefined;

export function getCompiledConfigSchema(): CompiledSchemaNode {
  if (!compiledConfigCache) compiledConfigCache = compileSchema(CONFIG_HIERARCHY_SCHEMA);
  return compiledConfigCache;
}

registerConfigSyntaxLookup((path) => lookupConfigSyntaxMeta(getCompiledConfigSchema(), path));

export function getCompiledOperationalSchema(): CompiledSchemaNode {
  if (!compiledOpCache) compiledOpCache = compileSchema(OPERATIONAL_SCHEMA);
  return compiledOpCache;
}

export function getCompiledConfigRootSchema(): CompiledSchemaNode {
  if (!compiledConfigRootCache) compiledConfigRootCache = compileSchema(CONFIGURATION_ROOT_SCHEMA);
  return compiledConfigRootCache;
}

export function getCompiledHostSchema(): CompiledSchemaNode {
  if (!compiledHostCache) compiledHostCache = compileSchema(HOST_SCHEMA);
  return compiledHostCache;
}

export function getCompiledPipeSchema(): CompiledSchemaNode {
  if (!compiledPipeCache) compiledPipeCache = compileSchema(PIPE_SCHEMA);
  return compiledPipeCache;
}

function resolveStartNodes(
  mode: CommandMode,
  role: DeviceRole,
  tokens: readonly string[],
  context: SchemaContext,
): { readonly parent?: CompiledSchemaNode; readonly prefix: string; readonly prefixTokens: string[] } {
  const lastPipeIdx = tokens.lastIndexOf('|');
  if (lastPipeIdx !== -1 && mode !== 'host') {
    const afterPipe = tokens.slice(lastPipeIdx + 1);
    const partial = afterPipe[afterPipe.length - 1] ?? '';
    const consumed = afterPipe.slice(0, -1);
    const adv = advanceCompiled(getCompiledPipeSchema(), consumed, role, mode);
    return {
      ...(adv.ok && adv.node ? { parent: adv.node } : {}),
      prefix: partial,
      prefixTokens: [...tokens.slice(0, lastPipeIdx + 1), ...adv.resolvedTokens],
    };
  }

  const partial = tokens[tokens.length - 1] ?? '';
  const consumed = tokens.slice(0, -1);

  if (mode === 'host') {
    const adv = advanceCompiled(getCompiledHostSchema(), consumed, role, mode);
    return {
      ...(adv.ok && adv.node ? { parent: adv.node } : {}),
      prefix: partial,
      prefixTokens: [...adv.resolvedTokens],
    };
  }

  if (mode === 'operational') {
    const adv = advanceCompiled(getCompiledOperationalSchema(), consumed, role, mode);
    return {
      ...(adv.ok && adv.node ? { parent: adv.node } : {}),
      prefix: partial,
      prefixTokens: [...adv.resolvedTokens],
    };
  }

  // Configuration mode
  const cfgRoot = getCompiledConfigRootSchema();
  if (consumed.length === 0) {
    return {
      parent: cfgRoot,
      prefix: partial,
      prefixTokens: [],
    };
  }

  const first = consumed[0]!;
  const exactRoot = cfgRoot.exactChildren.get(first);
  const rootMatch =
    exactRoot && isCompiledNodeAllowed(exactRoot, role, mode)
      ? exactRoot
      : (() => {
          const m = findPrefixMatches(cfgRoot, first, role, mode);
          return m.length === 1 ? m[0] : undefined;
        })();

  if (!rootMatch) {
    return { prefix: partial, prefixTokens: [...consumed] };
  }

  const usesEditPath = [
    'set',
    'delete',
    'edit',
    'show',
    'deactivate',
    'activate',
    'protect',
    'unprotect',
    'copy',
    'insert',
  ].includes(rootMatch.keyword);
  if (usesEditPath) {
    const editPath = context.editPath ?? [];
    const baseAdv = advanceCompiled(getCompiledConfigSchema(), editPath, role, mode);
    if (!baseAdv.ok || !baseAdv.node) {
      return { prefix: partial, prefixTokens: [rootMatch.keyword, ...consumed.slice(1)] };
    }
    const adv = advanceCompiled(baseAdv.node, consumed.slice(1), role, mode);
    return {
      ...(adv.ok && adv.node ? { parent: adv.node } : {}),
      prefix: partial,
      prefixTokens: [rootMatch.keyword, ...adv.resolvedTokens],
    };
  }

  const adv = advanceCompiled(rootMatch, consumed.slice(1), role, mode);
  return {
    ...(adv.ok && adv.node ? { parent: adv.node } : {}),
    prefix: partial,
    prefixTokens: [rootMatch.keyword, ...adv.resolvedTokens],
  };
}

function resolveDynamicPool(
  node: CompiledSchemaNode,
  context: SchemaContext,
): readonly string[] | undefined {
  const source = node.dynamicSource ?? (node.argType === 'interface' ? 'interface' : undefined);
  switch (source) {
    case 'interface':
      return context.interfaces;
    case 'vlan':
      return context.vlans;
    case 'filter':
      return context.filters;
    case 'policy':
      return context.policies;
    case 'prefix-list':
      return context.prefixLists;
    case 'routing-instance':
      return context.routingInstances;
    case 'ospf-area':
      return context.ospfAreas;
    case 'bgp-group':
      return context.bgpGroups;
    case 'file':
      return context.files;
    case 'group':
      return context.groups;
    default:
      return undefined;
  }
}

function expandDynamicCandidates(
  parent: CompiledSchemaNode | undefined,
  prefix: string,
  role: DeviceRole,
  mode: CommandMode,
  context: SchemaContext,
): CompletionCandidate[] {
  if (!parent) return [];
  const candidates: CompletionCandidate[] = [];

  const kwMatches = findPrefixMatches(parent, prefix, role, mode);
  for (const node of kwMatches) {
    candidates.push({ text: node.keyword, help: node.help });
  }

  const arg = parent.argChild;
  if (arg && isCompiledNodeAllowed(arg, role, mode)) {
    const pool = resolveDynamicPool(arg, context);
    if (pool && pool.length > 0) {
      for (const item of pool) {
        if (item.startsWith(prefix)) {
          candidates.push({ text: item, help: arg.help });
        }
      }
    } else {
      candidates.push({
        text: arg.keyword,
        help: arg.help,
        isArg: true,
      });
    }
  }

  return candidates;
}

export function getCommandHelp(
  mode: CommandMode,
  role: DeviceRole,
  tokens: readonly string[],
  context: SchemaContext = {},
): HelpEntry[] {
  const effectiveTokens = tokens.length === 0 ? [''] : tokens;
  const { parent, prefix } = resolveStartNodes(mode, role, effectiveTokens, context);
  const candidates = expandDynamicCandidates(parent, prefix, role, mode, context);
  const entries: HelpEntry[] = candidates.map((c) => ({
    keyword: c.text,
    help: c.help,
  }));
  if (parent?.executable && prefix.length === 0 && !entries.some((e) => e.keyword === '<Enter>')) {
    entries.push({ keyword: '<Enter>', help: 'Execute this command' });
  }
  return entries;
}

function longestCommonPrefix(values: readonly string[]): string {
  if (values.length === 0) return '';
  let prefix = values[0]!;
  for (let i = 1; i < values.length; i += 1) {
    const v = values[i]!;
    let j = 0;
    while (j < prefix.length && j < v.length && prefix[j] === v[j]) {
      j += 1;
    }
    prefix = prefix.slice(0, j);
    if (prefix.length === 0) break;
  }
  return prefix;
}

export function completeCommand(
  mode: CommandMode,
  role: DeviceRole,
  line: string,
  context: SchemaContext = {},
): CompletionResult {
  const endsWithSpace = /\s$/.test(line);
  const trimmed = line.trim();
  const rawTokens = trimmed.length === 0 ? [] : trimmed.split(/\s+/);
  const tokens = endsWithSpace ? [...rawTokens, ''] : rawTokens.length === 0 ? [''] : rawTokens;

  const { parent, prefix, prefixTokens } = resolveStartNodes(mode, role, tokens, context);
  const candidates = expandDynamicCandidates(parent, prefix, role, mode, context);

  const concreteCandidates = candidates.filter((c) => !c.isArg);
  if (concreteCandidates.length === 1) {
    const match = concreteCandidates[0]!;
    const completed = [...prefixTokens, match.text].join(' ') + ' ';
    return {
      completedLine: completed,
      candidates: concreteCandidates,
    };
  }

  if (concreteCandidates.length > 1) {
    const lcp = longestCommonPrefix(concreteCandidates.map((c) => c.text));
    const completedLine =
      lcp.length > prefix.length ? [...prefixTokens, lcp].join(' ') : undefined;
    return {
      ...(completedLine !== undefined ? { completedLine } : {}),
      candidates: concreteCandidates,
    };
  }

  return {
    candidates,
    ...(candidates.length === 0 ? { error: 'no matching completion' } : {}),
  };
}

export type NormalizedConfigPath =
  | { readonly ok: true; readonly tokens: readonly string[] }
  | { readonly ok: false; readonly error: string; readonly failedToken?: string };

const DOT_UNIT_INTERFACE_RE = /^(ge-\d+\/\d+\/\d+|xe-\d+\/\d+\/\d+|et-\d+\/\d+\/\d+|ae\d+|lo0|irb)\.(\d+)$/;

export function normalizeConfigPath(
  rawTokens: readonly string[],
  role: DeviceRole,
): NormalizedConfigPath {
  const elsHint = getLegacyElsHint(rawTokens, role);
  const expanded: string[] = [];
  for (let i = 0; i < rawTokens.length; i += 1) {
    const token = rawTokens[i]!;
    if (expanded.length === 1 && (expanded[0] === 'interfaces' || 'interfaces'.startsWith(expanded[0]!))) {
      const dotMatch = DOT_UNIT_INTERFACE_RE.exec(token);
      if (dotMatch) {
        expanded.push(dotMatch[1]!, 'unit', dotMatch[2]!);
        continue;
      }
    }
    expanded.push(token);
  }

  const adv = advanceCompiled(getCompiledConfigSchema(), expanded, role, 'configuration');
  if (adv.ok) {
    return { ok: true, tokens: adv.resolvedTokens };
  }

  const loc = adv.resolvedTokens.length === 0 ? '[edit]' : `[edit ${adv.resolvedTokens.join(' ')}]`;
  const failed = adv.failedToken ?? '';
  const suffix = elsHint ? `\n${elsHint}` : '';

  if (adv.ambiguousMatches && adv.ambiguousMatches.length > 1) {
    return {
      ok: false,
      failedToken: failed,
      error: `syntax error: ambiguous statement '${failed}' under ${loc} (matches: ${adv.ambiguousMatches.join(', ')})${suffix}`,
    };
  }

  return {
    ok: false,
    failedToken: failed,
    error: `syntax error: unknown statement '${failed}' under ${loc}${suffix}`,
  };
}
