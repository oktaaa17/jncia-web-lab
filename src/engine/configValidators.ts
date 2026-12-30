import { getConfigNode, getOrderedKeys } from './configTree.ts';
import type { ConfigNode, DeviceRole } from './types.ts';

export function isValidIpv4Address(value: string): boolean {
  const parts = value.split('.');
  if (parts.length !== 4) return false;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return false;
    if (part.length > 1 && part.startsWith('0')) return false;
    const num = Number(part);
    if (!Number.isInteger(num) || num < 0 || num > 255) return false;
  }
  return true;
}

export function isValidIpv4Cidr(value: string): boolean {
  const slash = value.indexOf('/');
  if (slash <= 0) return false;
  const ip = value.slice(0, slash);
  const prefixStr = value.slice(slash + 1);
  if (!/^\d{1,2}$/.test(prefixStr)) return false;
  const prefix = Number(prefixStr);
  return isValidIpv4Address(ip) && prefix >= 0 && prefix <= 32;
}

export function isValidIpv6Address(value: string): boolean {
  if (value.length === 0 || value.includes(':::')) return false;
  const doubleColonParts = value.split('::');
  if (doubleColonParts.length > 2) return false;

  const left = doubleColonParts[0] ? doubleColonParts[0].split(':') : [];
  const right =
    doubleColonParts.length === 2 && doubleColonParts[1] ? doubleColonParts[1].split(':') : [];

  const allGroups = [...left, ...right];
  if (doubleColonParts.length === 1 && allGroups.length !== 8) return false;
  if (doubleColonParts.length === 2 && allGroups.length >= 8) return false;

  return allGroups.every((g) => /^[0-9a-fA-F]{1,4}$/.test(g));
}

export function isValidIpv6Cidr(value: string): boolean {
  const slash = value.indexOf('/');
  if (slash <= 0) return false;
  const ip = value.slice(0, slash);
  const prefixStr = value.slice(slash + 1);
  if (!/^\d{1,3}$/.test(prefixStr)) return false;
  const prefix = Number(prefixStr);
  return isValidIpv6Address(ip) && prefix >= 0 && prefix <= 128;
}

function collectDefinedFilters(tree: ConfigNode, family: 'inet' | 'inet6'): Set<string> {
  const filterContainer = getConfigNode(tree, ['firewall', 'family', family, 'filter']);
  return new Set(filterContainer ? getOrderedKeys(filterContainer) : []);
}

function collectDefinedPolicies(tree: ConfigNode): Set<string> {
  const policyContainer = getConfigNode(tree, ['policy-options', 'policy-statement']);
  return new Set(policyContainer ? getOrderedKeys(policyContainer) : []);
}

function validateVlans(tree: ConfigNode, errors: string[]): Set<string> {
  const vlanNames = new Set<string>();
  const vlanIds = new Map<number, string>();
  const vlansNode = getConfigNode(tree, ['vlans']);
  if (!vlansNode) return vlanNames;

  for (const vlanName of getOrderedKeys(vlansNode)) {
    vlanNames.add(vlanName);
    const vlanNode = vlansNode.children[vlanName]!;
    const idNode = vlanNode.children['vlan-id'];
    if (idNode) {
      for (const rawId of getOrderedKeys(idNode)) {
        const parsed = Number(rawId);
        if (!/^\d+$/.test(rawId) || parsed < 1 || parsed > 4094) {
          errors.push(`error: vlans ${vlanName}: invalid vlan-id '${rawId}' (must be 1..4094)`);
        } else {
          const existingName = vlanIds.get(parsed);
          if (existingName && existingName !== vlanName) {
            errors.push(
              `error: vlans ${vlanName}: Duplicate VLAN ID ${parsed} (already assigned to '${existingName}')`,
            );
          } else {
            vlanIds.set(parsed, vlanName);
          }
        }
      }
    }

    const l3Node = vlanNode.children['l3-interface'];
    if (l3Node) {
      for (const l3If of getOrderedKeys(l3Node)) {
        if (!/^irb\.\d+$/.test(l3If)) {
          errors.push(`error: vlans ${vlanName}: invalid l3-interface '${l3If}' (expected irb.<unit>)`);
        }
      }
    }
  }

  return vlanNames;
}

function validateInterfaces(
  tree: ConfigNode,
  role: DeviceRole,
  vlanNames: Set<string>,
  filtersV4: Set<string>,
  filtersV6: Set<string>,
  errors: string[],
): void {
  const interfacesNode = getConfigNode(tree, ['interfaces']);
  if (!interfacesNode) return;

  const devCountNode = getConfigNode(tree, ['chassis', 'aggregated-devices', 'ethernet', 'device-count']);
  const devCountStr = devCountNode ? getOrderedKeys(devCountNode)[0] : undefined;
  const maxAeCount = devCountStr && /^\d+$/.test(devCountStr) ? Number(devCountStr) : 0;

  for (const ifName of getOrderedKeys(interfacesNode)) {
    if (ifName === 'interface-range') continue;
    const ifNode = interfacesNode.children[ifName]!;

    const mtuNode = ifNode.children['mtu'];
    if (mtuNode) {
      for (const m of getOrderedKeys(mtuNode)) {
        const n = Number(m);
        if (!/^\d+$/.test(m) || n < 256 || n > 9192) {
          errors.push(`error: interfaces ${ifName}: invalid mtu '${m}' (must be 256..9192)`);
        }
      }
    }

    const lagTarget =
      (ifNode.children['ether-options']?.children['802.3ad']
        ? getOrderedKeys(ifNode.children['ether-options']!.children['802.3ad']!)[0]
        : undefined) ??
      (ifNode.children['gigether-options']?.children['802.3ad']
        ? getOrderedKeys(ifNode.children['gigether-options']!.children['802.3ad']!)[0]
        : undefined);
    if (lagTarget && /^ae(\d+)$/.test(lagTarget)) {
      const aeIdx = Number(/^ae(\d+)$/.exec(lagTarget)![1]);
      if (maxAeCount === 0 || aeIdx >= maxAeCount) {
        errors.push(
          `error: interfaces ${ifName}: 802.3ad '${lagTarget}' requires 'chassis aggregated-devices ethernet device-count ${aeIdx + 1}' or higher`,
        );
      }
    }

    const hasVlanTagging = Boolean(
      ifNode.children['vlan-tagging'] || ifNode.children['flexible-vlan-tagging'],
    );
    const unitContainer = ifNode.children['unit'];
    if (!unitContainer) continue;

    for (const unitKey of getOrderedKeys(unitContainer)) {
      if (!/^\d+$/.test(unitKey)) {
        errors.push(`error: interfaces ${ifName}: invalid unit '${unitKey}' (must be a non-negative integer)`);
        continue;
      }

      const unitNode = unitContainer.children[unitKey]!;
      if (unitNode.children['vlan-id'] && !hasVlanTagging && ifName !== 'irb') {
        errors.push(
          `error: interfaces ${ifName} unit ${unitKey}: vlan-id requires 'vlan-tagging' on physical interface ${ifName}`,
        );
      }
      const familyContainer = unitNode.children['family'];
      if (!familyContainer) continue;

      const hasEthSwitching = Boolean(familyContainer.children['ethernet-switching']);
      const hasInet = Boolean(familyContainer.children['inet']);
      const hasInet6 = Boolean(familyContainer.children['inet6']);

      if (hasEthSwitching && role === 'router') {
        errors.push(
          `error: interfaces ${ifName} unit ${unitKey}: family ethernet-switching is not supported on router role`,
        );
      }

      if (hasEthSwitching && (hasInet || hasInet6) && ifName !== 'irb') {
        errors.push(
          `error: interfaces ${ifName} unit ${unitKey}: cannot mix family ethernet-switching with family inet/inet6`,
        );
      }

      const inetNode = familyContainer.children['inet'];
      if (inetNode) {
        const addrNode = inetNode.children['address'];
        if (addrNode) {
          for (const cidr of getOrderedKeys(addrNode)) {
            if (!isValidIpv4Cidr(cidr)) {
              errors.push(`error: interfaces ${ifName} unit ${unitKey}: invalid IPv4 CIDR '${cidr}'`);
            }
          }
        }
        validateInterfaceFilterRef(inetNode, ifName, unitKey, 'inet', filtersV4, errors);
      }

      const inet6Node = familyContainer.children['inet6'];
      if (inet6Node) {
        const addrNode = inet6Node.children['address'];
        if (addrNode) {
          for (const cidr of getOrderedKeys(addrNode)) {
            if (!isValidIpv6Cidr(cidr)) {
              errors.push(`error: interfaces ${ifName} unit ${unitKey}: invalid IPv6 CIDR '${cidr}'`);
            }
          }
        }
        validateInterfaceFilterRef(inet6Node, ifName, unitKey, 'inet6', filtersV6, errors);
      }

      const ethNode = familyContainer.children['ethernet-switching'];
      if (ethNode) {
        const modeNode = ethNode.children['interface-mode'];
        if (modeNode) {
          for (const mode of getOrderedKeys(modeNode)) {
            if (mode !== 'access' && mode !== 'trunk') {
              errors.push(
                `error: interfaces ${ifName} unit ${unitKey}: invalid interface-mode '${mode}' (expected access or trunk)`,
              );
            }
          }
        }

        const membersNode = getConfigNode(ethNode, ['vlan', 'members']);
        if (membersNode) {
          for (const member of getOrderedKeys(membersNode)) {
            if (member === 'all') continue;
            if (/^\d+$/.test(member)) {
              const id = Number(member);
              if (id < 1 || id > 4094) {
                errors.push(`error: interfaces ${ifName} unit ${unitKey}: VLAN ID '${member}' out of range`);
              }
            } else if (!vlanNames.has(member)) {
              errors.push(
                `error: interfaces ${ifName} unit ${unitKey}: referenced VLAN '${member}' is not defined under [edit vlans]`,
              );
            }
          }
        }
      }
    }
  }
}

function validateInterfaceFilterRef(
  familyNode: ConfigNode,
  ifName: string,
  unitKey: string,
  family: 'inet' | 'inet6',
  definedFilters: Set<string>,
  errors: string[],
): void {
  const filterNode = familyNode.children['filter'];
  if (!filterNode) return;

  for (const dir of ['input', 'output'] as const) {
    const dirNode = filterNode.children[dir];
    if (!dirNode) continue;
    for (const filterName of getOrderedKeys(dirNode)) {
      if (!definedFilters.has(filterName)) {
        errors.push(
          `error: interfaces ${ifName} unit ${unitKey} family ${family} filter ${dir}: filter '${filterName}' is not defined`,
        );
      }
    }
  }
}

function validateRoutingOptions(
  tree: ConfigNode,
  definedPolicies: Set<string>,
  errors: string[],
): void {
  const staticRoutesV4 = getConfigNode(tree, ['routing-options', 'static', 'route']);
  if (staticRoutesV4) {
    for (const prefix of getOrderedKeys(staticRoutesV4)) {
      if (!isValidIpv4Cidr(prefix)) {
        errors.push(`error: routing-options static route '${prefix}': invalid IPv4 CIDR`);
      }
      const routeNode = staticRoutesV4.children[prefix]!;
      const nhNode = routeNode.children['next-hop'];
      if (nhNode) {
        for (const nh of getOrderedKeys(nhNode)) {
          if (!isValidIpv4Address(nh)) {
            errors.push(`error: routing-options static route '${prefix}': invalid next-hop '${nh}'`);
          }
        }
      }
      const prefNode = routeNode.children['preference'];
      if (prefNode) {
        for (const pref of getOrderedKeys(prefNode)) {
          const num = Number(pref);
          if (!/^\d+$/.test(pref) || num < 0 || num > 4294967295) {
            errors.push(`error: routing-options static route '${prefix}': invalid preference '${pref}'`);
          }
        }
      }
    }
  }

  const staticRoutesV6 = getConfigNode(tree, ['routing-options', 'rib', 'inet6.0', 'static', 'route']);
  if (staticRoutesV6) {
    for (const prefix of getOrderedKeys(staticRoutesV6)) {
      if (!isValidIpv6Cidr(prefix)) {
        errors.push(`error: routing-options rib inet6.0 static route '${prefix}': invalid IPv6 CIDR`);
      }
      const routeNode = staticRoutesV6.children[prefix]!;
      const nhNode = routeNode.children['next-hop'];
      if (nhNode) {
        for (const nh of getOrderedKeys(nhNode)) {
          if (!isValidIpv6Address(nh)) {
            errors.push(`error: routing-options rib inet6.0 static route '${prefix}': invalid next-hop '${nh}'`);
          }
        }
      }
    }
  }

  const forwardingExport = getConfigNode(tree, ['routing-options', 'forwarding-table', 'export']);
  if (forwardingExport) {
    for (const pol of getOrderedKeys(forwardingExport)) {
      if (!definedPolicies.has(pol)) {
        errors.push(
          `error: routing-options forwarding-table export: policy '${pol}' is not defined under [edit policy-options]`,
        );
      }
    }
  }
}

export function validateConfigTree(tree: ConfigNode, role: DeviceRole): string[] {
  if (role === 'host') return [];

  const errors: string[] = [];

  const rootAuth = getConfigNode(tree, ['system', 'root-authentication']);
  const hasPlain = Boolean(
    rootAuth?.children['plain-text-password'] &&
      getOrderedKeys(rootAuth.children['plain-text-password']).length > 0,
  );
  const hasEncrypted = Boolean(
    rootAuth?.children['encrypted-password'] &&
      getOrderedKeys(rootAuth.children['encrypted-password']).length > 0,
  );
  if (!hasPlain && !hasEncrypted) {
    errors.push("error: Missing mandatory statement: 'root-authentication' under [edit system]");
  }

  const vlanNames = validateVlans(tree, errors);
  const filtersV4 = collectDefinedFilters(tree, 'inet');
  const filtersV6 = collectDefinedFilters(tree, 'inet6');
  const policies = collectDefinedPolicies(tree);

  validateInterfaces(tree, role, vlanNames, filtersV4, filtersV6, errors);
  validateRoutingOptions(tree, policies, errors);

  return errors;
}
