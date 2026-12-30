import { createEmptyConfigNode, type ConfigNode } from './types.ts';

export interface ConfigSyntaxHint {
  readonly cardinality?: 'single' | 'multi';
  readonly syntaxKind?: 'container' | 'named-block' | 'leaf-statement' | 'flag';
}

type SyntaxLookupFn = (path: readonly string[]) => ConfigSyntaxHint | undefined;

let externalSyntaxLookup: SyntaxLookupFn | undefined;

/**
 * Optional hook registered by junosSchema.ts when chunk-junos-cli loads.
 * Keeps configTree.ts free of eager schema imports so entry bundle stays small.
 */
export function registerConfigSyntaxLookup(fn: SyntaxLookupFn): void {
  externalSyntaxLookup = fn;
}

export const SINGLE_VALUE_KEYWORDS = new Set([
  'host-name',
  'domain-name',
  'time-zone',
  'plain-text-password',
  'encrypted-password',
  'class',
  'uid',
  'full-name',
  'message',
  'device-count',
  'description',
  'mtu',
  'speed',
  'link-mode',
  'native-vlan-id',
  'vlan-id',
  'interface-mode',
  '802.3ad',
  'minimum-links',
  'link-speed',
  'periodic',
  'mode',
  'input',
  'output',
  'l3-interface',
  'interface-mac-limit',
  'packet-action',
  'bridge-priority',
  'max-age',
  'hello-time',
  'forward-delay',
  'cost',
  'priority',
  'advertisement-interval',
  'hold-multiplier',
  'router-id',
  'autonomous-system',
  'next-hop',
  'preference',
  'metric',
  'local-preference',
  'reference-bandwidth',
  'hello-interval',
  'dead-interval',
  'interface-type',
  'simple-password',
  'type',
  'local-address',
  'local-as',
  'peer-as',
  'ttl',
  'instance-type',
  'route-distinguisher',
  'vrf-target',
  'count',
  'as-path-prepend',
]);

const TERMINATING_ACTIONS = new Set(['accept', 'discard', 'reject']);

export function getSyntaxHint(path: readonly string[]): ConfigSyntaxHint | undefined {
  return externalSyntaxLookup?.(path);
}

export function isSingleValueParent(path: readonly string[]): boolean {
  const hint = getSyntaxHint(path);
  if (hint?.cardinality !== undefined) {
    return hint.cardinality === 'single';
  }
  const last = path[path.length - 1];
  if (!last) return false;
  if (last === 'next-hop' && path.includes('static')) return true;
  return SINGLE_VALUE_KEYWORDS.has(last);
}

function isMutuallyExclusiveThenParent(path: readonly string[]): boolean {
  const last = path[path.length - 1];
  return last === 'then';
}

export function getOrderedKeys(node: ConfigNode): string[] {
  const keysInChildren = Object.keys(node.children);
  if (!node.order || node.order.length === 0) {
    return keysInChildren;
  }
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const key of node.order) {
    if (Object.prototype.hasOwnProperty.call(node.children, key) && !seen.has(key)) {
      seen.add(key);
      ordered.push(key);
    }
  }
  for (const key of keysInChildren) {
    if (!seen.has(key)) {
      ordered.push(key);
    }
  }
  return ordered;
}

export function getConfigNode(root: ConfigNode, path: readonly string[]): ConfigNode | undefined {
  let current: ConfigNode | undefined = root;
  for (const segment of path) {
    if (!current) return undefined;
    current = current.children[segment];
  }
  return current;
}

export function hasConfigPath(root: ConfigNode, path: readonly string[]): boolean {
  return getConfigNode(root, path) !== undefined;
}

export function cloneConfigNode(node: ConfigNode): ConfigNode {
  const nextChildren: Record<string, ConfigNode> = {};
  for (const [k, v] of Object.entries(node.children)) {
    nextChildren[k] = cloneConfigNode(v);
  }
  return {
    children: nextChildren,
    ...(node.order ? { order: [...node.order] } : {}),
    ...(node.isLeaf !== undefined ? { isLeaf: node.isLeaf } : {}),
    ...(node.annotation !== undefined ? { annotation: node.annotation } : {}),
    ...(node.inactive ? { inactive: true } : {}),
    ...(node.protected ? { protected: true } : {}),
  };
}

function setRecursive(
  node: ConfigNode,
  tokens: readonly string[],
  depth: number,
  prefix: readonly string[],
): ConfigNode {
  const key = tokens[depth];
  if (key === undefined) return node;

  const isTerminal = depth === tokens.length - 1;
  const currentKeys = getOrderedKeys(node);
  const nextChildren: Record<string, ConfigNode> = { ...node.children };
  let nextOrder = [...currentKeys];

  if (isTerminal && isSingleValueParent(prefix)) {
    for (const existingKey of currentKeys) {
      delete nextChildren[existingKey];
    }
    nextOrder = [key];
  } else if (isTerminal && isMutuallyExclusiveThenParent(prefix) && TERMINATING_ACTIONS.has(key)) {
    for (const action of TERMINATING_ACTIONS) {
      if (action !== key && Object.prototype.hasOwnProperty.call(nextChildren, action)) {
        delete nextChildren[action];
        nextOrder = nextOrder.filter((k) => k !== action);
      }
    }
    if (!nextOrder.includes(key)) {
      nextOrder.push(key);
    }
  } else if (!nextOrder.includes(key)) {
    nextOrder.push(key);
  }

  const existingChild = nextChildren[key] ?? createEmptyConfigNode();
  nextChildren[key] = isTerminal
    ? { ...existingChild, isLeaf: true }
    : setRecursive(existingChild, tokens, depth + 1, [...prefix, key]);

  return {
    ...node,
    children: nextChildren,
    order: nextOrder,
  };
}

export function setConfigPath(root: ConfigNode, tokens: readonly string[]): ConfigNode {
  if (tokens.length === 0) return root;
  return setRecursive(root, tokens, 0, []);
}

// --- Effective Config Resolution (WeakMap-cached: strips inactive + resolves apply-groups) ---

const EFFECTIVE_CONFIG_CACHE = new WeakMap<ConfigNode, ConfigNode>();

function stripInactiveNodes(node: ConfigNode): ConfigNode {
  const nextChildren: Record<string, ConfigNode> = {};
  const nextOrder: string[] = [];

  for (const key of getOrderedKeys(node)) {
    const child = node.children[key]!;
    if (child.inactive) continue;
    const stripped = stripInactiveNodes(child);
    if (Object.keys(stripped.children).length === 0 && !child.isLeaf && Object.keys(child.children).length > 0) {
      continue;
    }
    nextChildren[key] = stripped;
    nextOrder.push(key);
  }

  return {
    children: nextChildren,
    ...(nextOrder.length > 0 ? { order: nextOrder } : {}),
    ...(node.isLeaf !== undefined ? { isLeaf: node.isLeaf } : {}),
    ...(node.annotation !== undefined ? { annotation: node.annotation } : {}),
  };
}

function globMatch(pattern: string, value: string): boolean {
  const inner = pattern.startsWith('<') && pattern.endsWith('>') ? pattern.slice(1, -1) : pattern;
  const escaped = inner.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`).test(value);
}

function isWildcardKey(key: string): boolean {
  return key.startsWith('<') && key.endsWith('>');
}

function mergeGroupTemplate(
  target: ConfigNode,
  template: ConfigNode,
  pathPrefix: readonly string[],
  groupName?: string,
  annotateSource = false,
): ConfigNode {
  let nextChildren: Record<string, ConfigNode> | undefined;
  let nextOrder: string[] | undefined;

  const ensureMutable = () => {
    if (!nextChildren) {
      nextChildren = { ...target.children };
      nextOrder = [...getOrderedKeys(target)];
    }
  };

  for (const tKey of getOrderedKeys(template)) {
    const tChild = template.children[tKey]!;
    if (isWildcardKey(tKey)) {
      const existingKeys = getOrderedKeys(target);
      for (const eKey of existingKeys) {
        if (!globMatch(tKey, eKey)) continue;
        const merged = mergeGroupTemplate(
          target.children[eKey]!,
          tChild,
          [...pathPrefix, eKey],
          groupName,
          annotateSource,
        );
        if (merged !== target.children[eKey]) {
          ensureMutable();
          nextChildren![eKey] = merged;
        }
      }
      continue;
    }

    const childPath = [...pathPrefix, tKey];
    const existing = (nextChildren ?? target.children)[tKey];

    if (!existing) {
      if (Object.keys(tChild.children).length === 0 && isSingleValueParent(pathPrefix)) {
        if (getOrderedKeys(target).length > 0) continue;
      }
      ensureMutable();
      let inherited = cloneConfigNode(tChild);
      if (annotateSource && groupName) {
        inherited = { ...inherited, annotation: `## '${tKey}' was inherited from group '${groupName}'` };
      }
      nextChildren![tKey] = inherited;
      if (!nextOrder!.includes(tKey)) nextOrder!.push(tKey);
    } else if (Object.keys(tChild.children).length > 0) {
      if (isSingleValueParent(childPath) && getOrderedKeys(existing).length > 0) {
        continue;
      }
      const merged = mergeGroupTemplate(existing, tChild, childPath, groupName, annotateSource);
      if (merged !== existing) {
        ensureMutable();
        nextChildren![tKey] = merged;
      }
    }
  }

  if (!nextChildren) return target;
  return {
    ...target,
    children: nextChildren,
    order: nextOrder!,
  };
}

function resolveGroups(stripped: ConfigNode, annotateSource: boolean): ConfigNode {
  const groupsRoot = stripped.children['groups'];
  const applyGroupsNode = stripped.children['apply-groups'];
  if (!groupsRoot || !applyGroupsNode) return stripped;

  const exceptNode = stripped.children['apply-groups-except'];
  const excluded = new Set(exceptNode ? getOrderedKeys(exceptNode) : []);

  let result = stripped;
  for (const groupName of getOrderedKeys(applyGroupsNode)) {
    if (excluded.has(groupName)) continue;
    const groupTree = groupsRoot.children[groupName];
    if (!groupTree) continue;
    result = mergeGroupTemplate(result, groupTree, [], groupName, annotateSource);
  }
  return result;
}

/**
 * Returns the WeakMap-cached operational effective configuration:
 * - Drops all `inactive:` statements/blocks
 * - Merges `groups` referenced by `apply-groups` (explicit config always takes precedence)
 */
export function resolveEffectiveConfig(root: ConfigNode): ConfigNode {
  const cached = EFFECTIVE_CONFIG_CACHE.get(root);
  if (cached) return cached;

  const stripped = stripInactiveNodes(root);
  const effective = resolveGroups(stripped, false);
  EFFECTIVE_CONFIG_CACHE.set(root, effective);
  return effective;
}

export function resolveEffectiveConfigWithAnnotations(root: ConfigNode): ConfigNode {
  const stripped = stripInactiveNodes(root);
  return resolveGroups(stripped, true);
}

export function configsEqual(a: ConfigNode | undefined, b: ConfigNode | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.annotation !== b.annotation) return false;
  if (Boolean(a.inactive) !== Boolean(b.inactive)) return false;
  if (Boolean(a.protected) !== Boolean(b.protected)) return false;
  const aKeys = getOrderedKeys(a);
  const bKeys = getOrderedKeys(b);
  if (aKeys.length !== bKeys.length) return false;
  for (let i = 0; i < aKeys.length; i += 1) {
    if (aKeys[i] !== bKeys[i]) return false;
    const key = aKeys[i]!;
    if (!configsEqual(a.children[key], b.children[key])) return false;
  }
  return true;
}
