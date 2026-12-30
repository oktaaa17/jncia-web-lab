import {
  cloneConfigNode,
  configsEqual,
  getConfigNode,
  getOrderedKeys,
  getSyntaxHint,
  isSingleValueParent,
  resolveEffectiveConfigWithAnnotations,
  SINGLE_VALUE_KEYWORDS,
} from './configTree.ts';
import { createEmptyConfigNode, type ConfigNode } from './types.ts';

const STATEMENT_KEYWORDS = new Set([
  ...SINGLE_VALUE_KEYWORDS,
  'name-server',
  'server',
  'address',
  'members',
  'member',
  'member-range',
  'source-address',
  'destination-address',
  'source-prefix-list',
  'destination-prefix-list',
  'protocol',
  'source-port',
  'destination-port',
  'port',
  'icmp-type',
  'export',
  'import',
  'apply-groups',
  'apply-groups-except',
  'prefix-list',
  'as-path',
  'community',
  'neighbor',
  'interface',
]);

const NAMED_BLOCK_KEYWORDS = new Set([
  'unit',
  'family',
  'user',
  'route',
  'qualified-next-hop',
  'term',
  'filter',
  'policy-statement',
  'prefix-list',
  'rib',
  'area',
  'group',
  'neighbor',
  'interface-range',
  'file',
  'host',
]);

export function formatToken(token: string): string {
  if (token.length === 0 || /\s|[;{}]/.test(token)) {
    return `"${token.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  }
  return token;
}

export function tokenizeCommandLine(line: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let inQuotes = false;
  let escaped = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\' && inQuotes) {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (!inQuotes && /\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
      continue;
    }
    current += ch;
  }

  if (current.length > 0) {
    tokens.push(current);
  }
  return tokens;
}

/**
 * Expands Junos bracketed multi-value syntax:
 * e.g. [... 'members', '[', 'VLAN10', 'VLAN20', ']'] -> two separate token paths.
 */
export function expandBracketPaths(tokens: readonly string[]): string[][] {
  const normalized: string[] = [];
  for (const tok of tokens) {
    if (tok === '[' || tok === ']') {
      normalized.push(tok);
      continue;
    }
    if (tok.startsWith('[') && tok.length > 1) {
      normalized.push('[');
      const rest = tok.slice(1);
      if (rest.endsWith(']') && rest.length > 1) {
        normalized.push(rest.slice(0, -1), ']');
      } else {
        normalized.push(rest);
      }
      continue;
    }
    if (tok.endsWith(']') && tok.length > 1) {
      normalized.push(tok.slice(0, -1), ']');
      continue;
    }
    normalized.push(tok);
  }

  const openIdx = normalized.indexOf('[');
  if (openIdx === -1) {
    return [[...tokens]];
  }
  const closeIdx = normalized.indexOf(']', openIdx + 1);
  if (closeIdx === -1 || closeIdx <= openIdx + 1) {
    return [[...tokens]];
  }

  const before = normalized.slice(0, openIdx);
  const items = normalized.slice(openIdx + 1, closeIdx);
  const after = normalized.slice(closeIdx + 1);

  const out: string[][] = [];
  for (const item of items) {
    const expandedTail = expandBracketPaths([...before, item, ...after]);
    out.push(...expandedTail);
  }
  return out;
}

export function isPathProtected(root: ConfigNode, path: readonly string[]): boolean {
  if (root.protected) return true;
  let current: ConfigNode | undefined = root;
  for (const seg of path) {
    if (!current) return false;
    current = current.children[seg];
    if (current?.protected) return true;
  }
  return false;
}

export function deleteConfigPath(
  root: ConfigNode,
  tokens: readonly string[],
): { readonly tree: ConfigNode; readonly deleted: boolean } {
  if (tokens.length === 0) {
    return { tree: root, deleted: false };
  }

  const [head, ...rest] = tokens;
  if (head === undefined || !Object.prototype.hasOwnProperty.call(root.children, head)) {
    return { tree: root, deleted: false };
  }

  if (rest.length === 0) {
    const nextChildren: Record<string, ConfigNode> = { ...root.children };
    delete nextChildren[head];
    const nextOrder = getOrderedKeys(root).filter((k) => k !== head);
    return {
      tree: {
        ...root,
        children: nextChildren,
        order: nextOrder,
      },
      deleted: true,
    };
  }

  const child = root.children[head]!;
  const subResult = deleteConfigPath(child, rest);
  if (!subResult.deleted) {
    return { tree: root, deleted: false };
  }

  const nextChildren: Record<string, ConfigNode> = { ...root.children };
  let nextOrder = getOrderedKeys(root);

  const subEmpty = Object.keys(subResult.tree.children).length === 0 && !subResult.tree.isLeaf;
  if (subEmpty) {
    delete nextChildren[head];
    nextOrder = nextOrder.filter((k) => k !== head);
  } else {
    nextChildren[head] = subResult.tree;
  }

  return {
    tree: {
      ...root,
      children: nextChildren,
      order: nextOrder,
    },
    deleted: true,
  };
}

function updateNodeFlag(
  root: ConfigNode,
  path: readonly string[],
  updater: (node: ConfigNode) => ConfigNode,
): { readonly tree: ConfigNode; readonly changed: boolean } {
  if (path.length === 0) {
    return { tree: updater(root), changed: true };
  }
  const [head, ...rest] = path;
  if (head === undefined || !Object.prototype.hasOwnProperty.call(root.children, head)) {
    return { tree: root, changed: false };
  }
  const sub = updateNodeFlag(root.children[head]!, rest, updater);
  if (!sub.changed) return { tree: root, changed: false };
  return {
    tree: {
      ...root,
      children: {
        ...root.children,
        [head]: sub.tree,
      },
      order: getOrderedKeys(root),
    },
    changed: true,
  };
}

export function deactivateConfigPath(
  root: ConfigNode,
  path: readonly string[],
): { readonly tree: ConfigNode; readonly changed: boolean } {
  return updateNodeFlag(root, path, (node) => ({ ...node, inactive: true }));
}

export function activateConfigPath(
  root: ConfigNode,
  path: readonly string[],
): { readonly tree: ConfigNode; readonly changed: boolean } {
  return updateNodeFlag(root, path, (node) => {
    const { inactive: _removed, ...rest } = node;
    void _removed;
    return rest;
  });
}

export function protectConfigPath(
  root: ConfigNode,
  path: readonly string[],
): { readonly tree: ConfigNode; readonly changed: boolean } {
  return updateNodeFlag(root, path, (node) => ({ ...node, protected: true }));
}

export function unprotectConfigPath(
  root: ConfigNode,
  path: readonly string[],
): { readonly tree: ConfigNode; readonly changed: boolean } {
  return updateNodeFlag(root, path, (node) => {
    const { protected: _removed, ...rest } = node;
    void _removed;
    return rest;
  });
}

export function renameConfigNode(
  root: ConfigNode,
  parentPath: readonly string[],
  oldKey: string,
  newKey: string,
): { readonly tree: ConfigNode; readonly renamed: boolean; readonly error?: string } {
  if (oldKey === newKey) {
    return { tree: root, renamed: false, error: 'Source and destination names are identical' };
  }

  if (parentPath.length === 0) {
    if (!Object.prototype.hasOwnProperty.call(root.children, oldKey)) {
      return { tree: root, renamed: false, error: `statement '${oldKey}' not found` };
    }
    if (Object.prototype.hasOwnProperty.call(root.children, newKey)) {
      return { tree: root, renamed: false, error: `statement '${newKey}' already exists` };
    }
    const nextChildren: Record<string, ConfigNode> = {};
    const nextOrder = getOrderedKeys(root).map((k) => (k === oldKey ? newKey : k));
    for (const key of nextOrder) {
      nextChildren[key] = key === newKey ? root.children[oldKey]! : root.children[key]!;
    }
    return {
      tree: {
        ...root,
        children: nextChildren,
        order: nextOrder,
      },
      renamed: true,
    };
  }

  const [head, ...rest] = parentPath;
  if (head === undefined || !Object.prototype.hasOwnProperty.call(root.children, head)) {
    return { tree: root, renamed: false, error: `path '${parentPath.join(' ')}' not found` };
  }

  const sub = renameConfigNode(root.children[head]!, rest, oldKey, newKey);
  if (!sub.renamed) {
    return { tree: root, renamed: false, ...(sub.error ? { error: sub.error } : {}) };
  }

  return {
    tree: {
      ...root,
      children: {
        ...root.children,
        [head]: sub.tree,
      },
      order: getOrderedKeys(root),
    },
    renamed: true,
  };
}

function attachChildAtPath(
  root: ConfigNode,
  parentPath: readonly string[],
  key: string,
  childNode: ConfigNode,
): ConfigNode {
  if (parentPath.length === 0) {
    const nextOrder = getOrderedKeys(root);
    if (!nextOrder.includes(key)) nextOrder.push(key);
    return {
      ...root,
      children: {
        ...root.children,
        [key]: childNode,
      },
      order: nextOrder,
    };
  }
  const [head, ...rest] = parentPath;
  if (head === undefined) return root;
  const existing = root.children[head] ?? createEmptyConfigNode();
  const nextOrder = getOrderedKeys(root);
  if (!nextOrder.includes(head)) nextOrder.push(head);
  return {
    ...root,
    children: {
      ...root.children,
      [head]: attachChildAtPath(existing, rest, key, childNode),
    },
    order: nextOrder,
  };
}

export function copyConfigNode(
  root: ConfigNode,
  srcParentPath: readonly string[],
  srcKey: string,
  dstParentPath: readonly string[],
  dstKey: string,
): { readonly tree: ConfigNode; readonly copied: boolean; readonly error?: string } {
  const srcNode = getConfigNode(root, [...srcParentPath, srcKey]);
  if (!srcNode) {
    return { tree: root, copied: false, error: `statement '${srcKey}' not found` };
  }
  if (getConfigNode(root, [...dstParentPath, dstKey])) {
    return { tree: root, copied: false, error: `destination '${dstKey}' already exists` };
  }
  const cloned = cloneConfigNode(srcNode);
  const { protected: _stripProtect, ...cleanClone } = cloned;
  void _stripProtect;
  return {
    tree: attachChildAtPath(root, dstParentPath, dstKey, cleanClone),
    copied: true,
  };
}

export function insertConfigNode(
  root: ConfigNode,
  parentPath: readonly string[],
  moveKey: string,
  position: 'before' | 'after',
  anchorKey: string,
): { readonly tree: ConfigNode; readonly moved: boolean; readonly error?: string } {
  if (moveKey === anchorKey) {
    return { tree: root, moved: false, error: 'Cannot insert statement relative to itself' };
  }
  if (parentPath.length === 0) {
    if (!Object.prototype.hasOwnProperty.call(root.children, moveKey)) {
      return { tree: root, moved: false, error: `statement '${moveKey}' not found` };
    }
    if (!Object.prototype.hasOwnProperty.call(root.children, anchorKey)) {
      return { tree: root, moved: false, error: `reference statement '${anchorKey}' not found` };
    }
    const without = getOrderedKeys(root).filter((k) => k !== moveKey);
    const anchorIdx = without.indexOf(anchorKey);
    const insertIdx = position === 'before' ? anchorIdx : anchorIdx + 1;
    without.splice(insertIdx, 0, moveKey);
    return {
      tree: {
        ...root,
        order: without,
      },
      moved: true,
    };
  }

  const [head, ...rest] = parentPath;
  if (head === undefined || !Object.prototype.hasOwnProperty.call(root.children, head)) {
    return { tree: root, moved: false, error: `path '${parentPath.join(' ')}' not found` };
  }
  const sub = insertConfigNode(root.children[head]!, rest, moveKey, position, anchorKey);
  if (!sub.moved) {
    return { tree: root, moved: false, ...(sub.error ? { error: sub.error } : {}) };
  }
  return {
    tree: {
      ...root,
      children: {
        ...root.children,
        [head]: sub.tree,
      },
      order: getOrderedKeys(root),
    },
    moved: true,
  };
}

function omitAnnotation(node: ConfigNode): ConfigNode {
  const { annotation: _removed, ...rest } = node;
  void _removed;
  return rest;
}

export function annotateConfigPath(
  root: ConfigNode,
  path: readonly string[],
  comment: string,
): { readonly tree: ConfigNode; readonly annotated: boolean } {
  if (path.length === 0) {
    return {
      tree: comment.length > 0 ? { ...root, annotation: comment } : omitAnnotation(root),
      annotated: true,
    };
  }

  const [head, ...rest] = path;
  if (head === undefined || !Object.prototype.hasOwnProperty.call(root.children, head)) {
    return { tree: root, annotated: false };
  }

  const sub = annotateConfigPath(root.children[head]!, rest, comment);
  if (!sub.annotated) {
    return { tree: root, annotated: false };
  }

  return {
    tree: {
      ...root,
      children: {
        ...root.children,
        [head]: sub.tree,
      },
      order: getOrderedKeys(root),
    },
    annotated: true,
  };
}

function isPureLeaf(node: ConfigNode): boolean {
  return Object.keys(node.children).length === 0 && !node.annotation && !node.inactive && !node.protected;
}

function nodePrefixTags(node: ConfigNode): string {
  const tags: string[] = [];
  if (node.inactive) tags.push('inactive:');
  if (node.protected) tags.push('protect:');
  return tags.length > 0 ? `${tags.join(' ')} ` : '';
}

function isStatementKey(key: string, path: readonly string[]): boolean {
  const hint = getSyntaxHint(path);
  if (hint?.syntaxKind === 'leaf-statement') return true;
  if (hint?.syntaxKind === 'named-block' || hint?.syntaxKind === 'container') return false;
  return STATEMENT_KEYWORDS.has(key);
}

function isNamedBlockKey(key: string, path: readonly string[]): boolean {
  const hint = getSyntaxHint(path);
  if (hint?.syntaxKind === 'named-block') return true;
  if (hint?.syntaxKind === 'leaf-statement' || hint?.syntaxKind === 'container') return false;
  return NAMED_BLOCK_KEYWORDS.has(key);
}

function formatCurlyLines(
  node: ConfigNode,
  indentLevel: number,
  pathPrefix: readonly string[] = [],
): string[] {
  const indent = '    '.repeat(indentLevel);
  const lines: string[] = [];

  for (const key of getOrderedKeys(node)) {
    const child = node.children[key]!;
    const childKeys = getOrderedKeys(child);
    const childPath = [...pathPrefix, key];
    const tags = nodePrefixTags(child);

    if (child.annotation) {
      lines.push(
        child.annotation.startsWith('##')
          ? `${indent}${child.annotation}`
          : `${indent}/* ${child.annotation} */`,
      );
    }

    if (childKeys.length === 0) {
      lines.push(`${indent}${tags}${formatToken(key)};`);
      continue;
    }

    if (
      isStatementKey(key, childPath) &&
      childKeys.every((ck) => isPureLeaf(child.children[ck]!))
    ) {
      for (const valueKey of childKeys) {
        lines.push(`${indent}${tags}${key} ${formatToken(valueKey)};`);
      }
      continue;
    }

    if (isNamedBlockKey(key, childPath)) {
      for (const nameKey of childKeys) {
        const namedNode = child.children[nameKey]!;
        if (namedNode.annotation) {
          lines.push(`${indent}/* ${namedNode.annotation} */`);
        }
        const namedTags = nodePrefixTags(namedNode) || tags;
        const grandKeys = getOrderedKeys(namedNode);
        if (grandKeys.length === 0) {
          lines.push(`${indent}${namedTags}${key} ${formatToken(nameKey)};`);
        } else {
          lines.push(`${indent}${namedTags}${key} ${formatToken(nameKey)} {`);
          lines.push(...formatCurlyLines(namedNode, indentLevel + 1, [...childPath, nameKey]));
          lines.push(`${indent}}`);
        }
      }
      continue;
    }

    lines.push(`${indent}${tags}${formatToken(key)} {`);
    lines.push(...formatCurlyLines(child, indentLevel + 1, childPath));
    lines.push(`${indent}}`);
  }

  return lines;
}

export function formatCurlyConfig(root: ConfigNode, basePath: readonly string[] = []): string {
  const target = basePath.length === 0 ? root : getConfigNode(root, basePath);
  if (!target) return '';
  return formatCurlyLines(target, 0, basePath).join('\n');
}

function collectDisplaySetLines(node: ConfigNode, prefix: readonly string[], out: string[]): void {
  const keys = getOrderedKeys(node);
  if (keys.length === 0) {
    if (prefix.length > 0) {
      out.push(`set ${prefix.map(formatToken).join(' ')}`);
    }
    return;
  }

  for (const key of keys) {
    const child = node.children[key]!;
    const childPath = [...prefix, key];
    collectDisplaySetLines(child, childPath, out);
    if (child.inactive) {
      out.push(`deactivate ${childPath.map(formatToken).join(' ')}`);
    }
    if (child.protected) {
      out.push(`protect ${childPath.map(formatToken).join(' ')}`);
    }
  }
}

export function formatDisplaySet(root: ConfigNode, basePath: readonly string[] = []): string {
  const target = basePath.length === 0 ? root : getConfigNode(root, basePath);
  if (!target) return '';
  const lines: string[] = [];
  collectDisplaySetLines(target, basePath, lines);
  return lines.join('\n');
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function xmlTagName(raw: string): string {
  const safe = raw.replace(/[^a-zA-Z0-9._-]/g, '-');
  return /^[a-zA-Z_]/.test(safe) ? safe : `item-${safe}`;
}

function formatXmlLines(
  node: ConfigNode,
  indentLevel: number,
  pathPrefix: readonly string[],
): string[] {
  const indent = '    '.repeat(indentLevel);
  const lines: string[] = [];

  for (const key of getOrderedKeys(node)) {
    const child = node.children[key]!;
    const childKeys = getOrderedKeys(child);
    const childPath = [...pathPrefix, key];
    const tag = xmlTagName(key);
    const attrs =
      (child.inactive ? ' inactive="inactive"' : '') +
      (child.protected ? ' protect="protect"' : '');

    if (childKeys.length === 0) {
      lines.push(`${indent}<${tag}${attrs}/>`);
      continue;
    }

    if (isStatementKey(key, childPath) && childKeys.every((ck) => isPureLeaf(child.children[ck]!))) {
      for (const val of childKeys) {
        lines.push(`${indent}<${tag}${attrs}>${escapeXml(val)}</${tag}>`);
      }
      continue;
    }

    if (isNamedBlockKey(key, childPath)) {
      for (const nameKey of childKeys) {
        const namedNode = child.children[nameKey]!;
        const nAttrs =
          (namedNode.inactive ? ' inactive="inactive"' : '') +
          (namedNode.protected ? ' protect="protect"' : '');
        lines.push(`${indent}<${tag}${nAttrs}>`);
        lines.push(`${indent}    <name>${escapeXml(nameKey)}</name>`);
        lines.push(...formatXmlLines(namedNode, indentLevel + 1, [...childPath, nameKey]));
        lines.push(`${indent}</${tag}>`);
      }
      continue;
    }

    lines.push(`${indent}<${tag}${attrs}>`);
    lines.push(...formatXmlLines(child, indentLevel + 1, childPath));
    lines.push(`${indent}</${tag}>`);
  }

  return lines;
}

export function formatXmlConfig(root: ConfigNode, basePath: readonly string[] = []): string {
  const target = basePath.length === 0 ? root : getConfigNode(root, basePath);
  if (!target) return '<configuration/>';
  const body = formatXmlLines(target, 1, basePath);
  if (body.length === 0) return '<configuration/>';
  return ['<configuration>', ...body, '</configuration>'].join('\n');
}

function configNodeToJsonValue(node: ConfigNode, pathPrefix: readonly string[]): unknown {
  const keys = getOrderedKeys(node);
  if (keys.length === 0) return true;

  const obj: Record<string, unknown> = {};
  for (const key of keys) {
    const child = node.children[key]!;
    const childKeys = getOrderedKeys(child);
    const childPath = [...pathPrefix, key];

    if (childKeys.length === 0) {
      obj[key] = true;
    } else if (isStatementKey(key, childPath) && childKeys.every((ck) => isPureLeaf(child.children[ck]!))) {
      obj[key] = isSingleValueParent(childPath) && childKeys.length === 1 ? childKeys[0] : childKeys;
    } else {
      obj[key] = configNodeToJsonValue(child, childPath);
    }
  }
  return obj;
}

export function formatJsonConfig(root: ConfigNode, basePath: readonly string[] = []): string {
  const target = basePath.length === 0 ? root : getConfigNode(root, basePath);
  const payload = {
    configuration: target ? configNodeToJsonValue(target, basePath) : {},
  };
  return JSON.stringify(payload, null, 2);
}

export function formatInheritanceConfig(root: ConfigNode, basePath: readonly string[] = []): string {
  const inherited = resolveEffectiveConfigWithAnnotations(root);
  const cleanedChildren: Record<string, ConfigNode> = { ...inherited.children };
  delete cleanedChildren['groups'];
  delete cleanedChildren['apply-groups'];
  delete cleanedChildren['apply-groups-except'];
  const cleanedOrder = getOrderedKeys(inherited).filter(
    (k) => k !== 'groups' && k !== 'apply-groups' && k !== 'apply-groups-except',
  );
  const view: ConfigNode = { ...inherited, children: cleanedChildren, order: cleanedOrder };
  return formatCurlyConfig(view, basePath);
}

interface DiffHunk {
  readonly path: readonly string[];
  readonly lines: string[];
}

function formatSingleEntry(
  key: string,
  child: ConfigNode,
  sign: '+' | '-',
  parentPath: readonly string[],
): string[] {
  const wrapper: ConfigNode = {
    children: { [key]: child },
    order: [key],
  };
  return formatCurlyLines(wrapper, 0, parentPath).map((line) => `${sign}   ${line}`);
}

function collectDiffHunks(
  active: ConfigNode,
  candidate: ConfigNode,
  path: readonly string[],
  hunks: DiffHunk[],
): void {
  const activeKeys = getOrderedKeys(active);
  const candidateKeys = getOrderedKeys(candidate);
  const allKeys: string[] = [];
  for (const k of activeKeys) {
    if (!allKeys.includes(k)) allKeys.push(k);
  }
  for (const k of candidateKeys) {
    if (!allKeys.includes(k)) allKeys.push(k);
  }

  const localLines: string[] = [];
  const childRecurses: Array<{ key: string; a: ConfigNode; c: ConfigNode }> = [];

  for (const key of allKeys) {
    const aChild = active.children[key];
    const cChild = candidate.children[key];
    if (configsEqual(aChild, cChild)) continue;

    if (aChild && !cChild) {
      localLines.push(...formatSingleEntry(key, aChild, '-', path));
      continue;
    }
    if (!aChild && cChild) {
      localLines.push(...formatSingleEntry(key, cChild, '+', path));
      continue;
    }
    if (aChild && cChild) {
      if (Boolean(aChild.inactive) !== Boolean(cChild.inactive)) {
        localLines.push(`!   ${cChild.inactive ? 'inactive: ' : 'active: '}${key} { ... }`);
      }
      const childPath = [...path, key];
      const aStatement =
        isStatementKey(key, childPath) &&
        getOrderedKeys(aChild).every((ck) => isPureLeaf(aChild.children[ck]!));
      const cStatement =
        isStatementKey(key, childPath) &&
        getOrderedKeys(cChild).every((ck) => isPureLeaf(cChild.children[ck]!));

      if (aStatement && cStatement) {
        const aVals = getOrderedKeys(aChild);
        const cVals = getOrderedKeys(cChild);
        for (const v of aVals) {
          if (!cVals.includes(v)) {
            localLines.push(`-   ${key} ${formatToken(v)};`);
          }
        }
        for (const v of cVals) {
          if (!aVals.includes(v)) {
            localLines.push(`+   ${key} ${formatToken(v)};`);
          }
        }
      } else {
        if (aChild.annotation !== cChild.annotation) {
          if (aChild.annotation) localLines.push(`-   /* ${aChild.annotation} */`);
          if (cChild.annotation) localLines.push(`+   /* ${cChild.annotation} */`);
        }
        childRecurses.push({ key, a: aChild, c: cChild });
      }
    }
  }

  if (localLines.length > 0) {
    hunks.push({ path, lines: localLines });
  }

  for (const item of childRecurses) {
    collectDiffHunks(item.a, item.c, [...path, item.key], hunks);
  }
}

export function diffConfigs(
  active: ConfigNode,
  candidate: ConfigNode,
  basePath: readonly string[] = [],
): string {
  const aTarget = basePath.length === 0 ? active : (getConfigNode(active, basePath) ?? createEmptyConfigNode());
  const cTarget = basePath.length === 0 ? candidate : (getConfigNode(candidate, basePath) ?? createEmptyConfigNode());

  const hunks: DiffHunk[] = [];
  collectDiffHunks(aTarget, cTarget, basePath, hunks);

  return hunks
    .map((hunk) => {
      const header = hunk.path.length === 0 ? '[edit]' : `[edit ${hunk.path.join(' ')}]`;
      return [header, ...hunk.lines].join('\n');
    })
    .join('\n');
}
