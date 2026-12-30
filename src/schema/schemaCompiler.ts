import type {
  CommandMode,
  CommandNode,
  CompiledSchemaNode,
  DeviceRole,
  SchemaSearchEntry,
  SchemaSyntaxMeta,
} from './commandTypes.ts';

const ROLE_ALL: readonly DeviceRole[] = ['router', 'switch', 'host'];

export function isCompiledNodeAllowed(
  node: CompiledSchemaNode,
  role: DeviceRole,
  mode: CommandMode,
): boolean {
  if (node.roles !== undefined && !node.roles.includes(role)) return false;
  if (node.modes !== undefined && !node.modes.includes(mode)) return false;
  return true;
}

function compileSingleNode(raw: CommandNode, memo: WeakMap<CommandNode, CompiledSchemaNode>): CompiledSchemaNode {
  const cached = memo.get(raw);
  if (cached) return cached;

  const exactChildren = new Map<string, CompiledSchemaNode>();
  const orderedChildren: CompiledSchemaNode[] = [];
  const keywords: string[] = [];
  let argChild: CompiledSchemaNode | undefined;

  // Placeholder stored first to safely break potential shared-reference cycles
  const compiled: {
    keyword: string;
    help: string;
    roles?: readonly DeviceRole[];
    modes?: readonly CommandMode[];
    isArg: boolean;
    argType?: CompiledSchemaNode['argType'];
    argPlaceholder?: string;
    executable: boolean;
    cliExplorerPath?: string;
    cardinality?: 'single' | 'multi';
    syntaxKind?: CompiledSchemaNode['syntaxKind'];
    dynamicSource?: CompiledSchemaNode['dynamicSource'];
    legacyHint?: string;
    exactChildren: ReadonlyMap<string, CompiledSchemaNode>;
    sortedKeywords: readonly string[];
    orderedChildren: readonly CompiledSchemaNode[];
    argChild?: CompiledSchemaNode;
  } = {
    keyword: raw.keyword,
    help: raw.help,
    ...(raw.roles ? { roles: raw.roles } : {}),
    ...(raw.modes ? { modes: raw.modes } : {}),
    isArg: Boolean(raw.isArg),
    ...(raw.argType ? { argType: raw.argType } : {}),
    ...(raw.argPlaceholder ? { argPlaceholder: raw.argPlaceholder } : {}),
    executable: Boolean(raw.executable),
    ...(raw.cliExplorerPath ? { cliExplorerPath: raw.cliExplorerPath } : {}),
    ...(raw.cardinality ? { cardinality: raw.cardinality } : {}),
    ...(raw.syntaxKind ? { syntaxKind: raw.syntaxKind } : {}),
    ...(raw.dynamicSource ? { dynamicSource: raw.dynamicSource } : {}),
    ...(raw.legacyHint ? { legacyHint: raw.legacyHint } : {}),
    exactChildren,
    sortedKeywords: keywords,
    orderedChildren,
  };
  memo.set(raw, compiled);

  if (raw.children) {
    for (const childRaw of raw.children) {
      const child = compileSingleNode(childRaw, memo);
      orderedChildren.push(child);
      if (child.isArg) {
        if (!argChild) argChild = child;
      } else if (!exactChildren.has(child.keyword)) {
        exactChildren.set(child.keyword, child);
        keywords.push(child.keyword);
      }
    }
  }

  keywords.sort();
  if (argChild) {
    compiled.argChild = argChild;
  }
  return compiled;
}

export function compileSchema(nodes: readonly CommandNode[]): CompiledSchemaNode {
  const memo = new WeakMap<CommandNode, CompiledSchemaNode>();
  const rootRaw: CommandNode = {
    keyword: '<root>',
    help: 'Schema root',
    children: nodes,
  };
  return compileSingleNode(rootRaw, memo);
}

/**
 * Binary-search prefix range lookup on sorted keywords.
 * Avoids O(N) full scans and unnecessary intermediate arrays on large Junos trees.
 */
export function findPrefixMatches(
  parent: CompiledSchemaNode,
  prefix: string,
  role: DeviceRole,
  mode: CommandMode,
): CompiledSchemaNode[] {
  const keys = parent.sortedKeywords;
  const len = keys.length;
  if (len === 0) return [];

  const matches: CompiledSchemaNode[] = [];
  if (prefix.length === 0) {
    for (let i = 0; i < parent.orderedChildren.length; i += 1) {
      const child = parent.orderedChildren[i]!;
      if (!child.isArg && isCompiledNodeAllowed(child, role, mode)) {
        matches.push(child);
      }
    }
    return matches;
  }

  // Lower bound binary search for first keyword >= prefix
  let lo = 0;
  let hi = len;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (keys[mid]! < prefix) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }

  for (let i = lo; i < len; i += 1) {
    const kw = keys[i]!;
    if (!kw.startsWith(prefix)) break;
    const child = parent.exactChildren.get(kw);
    if (child && isCompiledNodeAllowed(child, role, mode)) {
      matches.push(child);
    }
  }
  return matches;
}

export interface AdvanceCompiledResult {
  readonly ok: boolean;
  readonly node?: CompiledSchemaNode;
  readonly resolvedTokens: readonly string[];
  readonly failedIndex?: number;
  readonly failedToken?: string;
  readonly ambiguousMatches?: readonly string[];
}

export function advanceCompiled(
  root: CompiledSchemaNode,
  tokens: readonly string[],
  role: DeviceRole,
  mode: CommandMode,
): AdvanceCompiledResult {
  let current: CompiledSchemaNode = root;
  const resolved: string[] = [];

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!;

    const exact = current.exactChildren.get(token);
    if (exact && isCompiledNodeAllowed(exact, role, mode)) {
      resolved.push(exact.keyword);
      current = exact;
      continue;
    }

    const prefixMatches = findPrefixMatches(current, token, role, mode);
    if (prefixMatches.length === 1) {
      const match = prefixMatches[0]!;
      resolved.push(match.keyword);
      current = match;
      continue;
    }

    if (prefixMatches.length > 1 && !current.argChild) {
      return {
        ok: false,
        resolvedTokens: resolved,
        failedIndex: i,
        failedToken: token,
        ambiguousMatches: prefixMatches.map((m) => m.keyword),
      };
    }

    if (current.argChild && isCompiledNodeAllowed(current.argChild, role, mode)) {
      resolved.push(token);
      current = current.argChild;
      continue;
    }

    return {
      ok: false,
      resolvedTokens: resolved,
      failedIndex: i,
      failedToken: token,
      ...(prefixMatches.length > 1
        ? { ambiguousMatches: prefixMatches.map((m) => m.keyword) }
        : {}),
    };
  }

  return { ok: true, node: current, resolvedTokens: resolved };
}

export function lookupConfigSyntaxMeta(
  configRoot: CompiledSchemaNode,
  path: readonly string[],
): SchemaSyntaxMeta | undefined {
  let current: CompiledSchemaNode = configRoot;
  for (let i = 0; i < path.length; i += 1) {
    const seg = path[i]!;
    const exact = current.exactChildren.get(seg);
    if (exact) {
      current = exact;
    } else if (current.argChild) {
      current = current.argChild;
    } else {
      return undefined;
    }
  }
  return {
    keyword: current.keyword,
    ...(current.cardinality ? { cardinality: current.cardinality } : {}),
    ...(current.syntaxKind ? { syntaxKind: current.syntaxKind } : {}),
    ...(current.cliExplorerPath ? { cliExplorerPath: current.cliExplorerPath } : {}),
  };
}

/**
 * Strict EX/QFX ELS migration hints when a learner types legacy non-ELS Junos switch syntax.
 */
export function getLegacyElsHint(
  tokens: readonly string[],
  role: DeviceRole,
): string | undefined {
  if (role !== 'switch' || tokens.length === 0) return undefined;

  if (tokens[0] === 'ethernet-switching-options') {
    return "ELS hint: Legacy 'ethernet-switching-options' is replaced by 'switch-options' in modern EX/QFX ELS Junos.";
  }

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i]!;
    if (tok === 'port-mode') {
      return "ELS hint: Legacy 'port-mode' is replaced by 'interface-mode' (access | trunk) under [edit interfaces <if> unit 0 family ethernet-switching].";
    }
    if (tok === 'vlan' && tokens[i - 1] === 'interfaces') {
      return "ELS hint: Legacy 'interfaces vlan unit <id>' is replaced by 'interfaces irb unit <id>' in EX/QFX ELS Junos.";
    }
    if (tok === 'l3-interface' && tokens[i + 1] && /^vlan\.(\d+)$/.test(tokens[i + 1]!)) {
      const unit = /^vlan\.(\d+)$/.exec(tokens[i + 1]!)![1]!;
      return `ELS hint: Legacy 'l3-interface vlan.${unit}' is replaced by 'l3-interface irb.${unit}' in EX/QFX ELS Junos.`;
    }
    if (tok === 'native-vlan-id' && tokens[i - 1] === 'ethernet-switching') {
      return "ELS hint: In EX/QFX ELS Junos, configure 'native-vlan-id <id>' at the physical interface level [edit interfaces <if> native-vlan-id <id>].";
    }
  }
  return undefined;
}

export function searchSchemaEntries(
  root: CompiledSchemaNode,
  query: string,
  role: DeviceRole,
  maxResults = 40,
): SchemaSearchEntry[] {
  const needle = query.trim().toLowerCase();
  const results: SchemaSearchEntry[] = [];
  const visited = new Set<CompiledSchemaNode>();

  const walk = (node: CompiledSchemaNode, pathPrefix: string[], depth: number): void => {
    if (results.length >= maxResults || depth > 8) return;
    for (const child of node.orderedChildren) {
      if (results.length >= maxResults) return;
      if (child.roles && !child.roles.includes(role)) continue;
      if (visited.has(child)) continue;

      const nextPath = [...pathPrefix, child.keyword];
      const fullPath = nextPath.join(' ');
      const haystack = `${fullPath} ${child.help} ${child.cliExplorerPath ?? ''}`.toLowerCase();
      if (needle.length === 0 || haystack.includes(needle)) {
        if (!child.isArg) {
          results.push({
            path: fullPath,
            keyword: child.keyword,
            help: child.help,
            ...(child.cliExplorerPath ? { cliExplorerPath: child.cliExplorerPath } : {}),
            ...(child.roles ? { roles: child.roles } : { roles: ROLE_ALL }),
          });
        }
      }
      visited.add(child);
      walk(child, nextPath, depth + 1);
      visited.delete(child);
    }
  };

  walk(root, [], 0);
  return results;
}
