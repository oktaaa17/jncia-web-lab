import {
  cloneConfigNode,
  getOrderedKeys,
  isSingleValueParent,
  setConfigPath,
} from './configTree.ts';
import {
  activateConfigPath,
  deactivateConfigPath,
  deleteConfigPath,
  expandBracketPaths,
  protectConfigPath,
  tokenizeCommandLine,
  unprotectConfigPath,
} from './configCliOps.ts';
import { normalizeConfigPath } from '../schema/junosSchema.ts';
import { createEmptyConfigNode, type ConfigNode, type DeviceRole } from './types.ts';

export type LoadMode = 'set' | 'merge' | 'override' | 'replace' | 'patch';

export type LoadConfigResult =
  | { readonly ok: true; readonly tree: ConfigNode; readonly linesApplied: number }
  | { readonly ok: false; readonly error: string };

interface CurlyToken {
  readonly text: string;
  readonly quoted: boolean;
}

function tokenizeCurly(source: string): CurlyToken[] {
  const tokens: CurlyToken[] = [];
  let i = 0;
  const len = source.length;

  while (i < len) {
    const ch = source[i]!;

    // Whitespace
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }

    // Block comment /* ... */
    if (ch === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      i = end === -1 ? len : end + 2;
      continue;
    }

    // Line comment # ... or ## ...
    if (ch === '#') {
      const nl = source.indexOf('\n', i + 1);
      i = nl === -1 ? len : nl + 1;
      continue;
    }

    // Punctuation delimiters
    if (ch === '{' || ch === '}' || ch === ';' || ch === '[' || ch === ']') {
      tokens.push({ text: ch, quoted: false });
      i += 1;
      continue;
    }

    // Quoted string
    if (ch === '"') {
      let val = '';
      i += 1;
      while (i < len) {
        const c = source[i]!;
        if (c === '\\' && i + 1 < len) {
          val += source[i + 1]!;
          i += 2;
          continue;
        }
        if (c === '"') {
          i += 1;
          break;
        }
        val += c;
        i += 1;
      }
      tokens.push({ text: val, quoted: true });
      continue;
    }

    // Bare word
    let word = '';
    while (i < len) {
      const c = source[i]!;
      if (/\s/.test(c) || c === '{' || c === '}' || c === ';' || c === '[' || c === ']' || c === '"') {
        break;
      }
      word += c;
      i += 1;
    }
    if (word.length > 0) {
      tokens.push({ text: word, quoted: false });
    }
  }

  return tokens;
}

export interface ParsedCurlyResult {
  readonly ok: true;
  readonly tree: ConfigNode;
  readonly replacePaths: readonly (readonly string[])[];
}

export type ParseCurlyOutput =
  | ParsedCurlyResult
  | { readonly ok: false; readonly error: string };

export function parseCurlyConfigText(text: string): ParseCurlyOutput {
  const tokens = tokenizeCurly(text);
  let tree = createEmptyConfigNode();
  const replacePaths: string[][] = [];
  const stack: string[][] = [];
  let stmtTokens: string[] = [];
  let pendingInactive = false;
  let pendingProtect = false;
  let pendingReplace = false;

  const currentPrefix = (): string[] => stack.flat();

  const applyFlags = (targetPath: readonly string[]): void => {
    if (pendingInactive) {
      tree = deactivateConfigPath(tree, targetPath).tree;
      pendingInactive = false;
    }
    if (pendingProtect) {
      tree = protectConfigPath(tree, targetPath).tree;
      pendingProtect = false;
    }
    if (pendingReplace) {
      replacePaths.push([...targetPath]);
      pendingReplace = false;
    }
  };

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i]!;

    if (!tok.quoted && stmtTokens.length === 0) {
      if (tok.text === 'inactive:') {
        pendingInactive = true;
        continue;
      }
      if (tok.text === 'protect:') {
        pendingProtect = true;
        continue;
      }
      if (tok.text === 'replace:') {
        pendingReplace = true;
        continue;
      }
    }

    if (!tok.quoted && tok.text === '{') {
      if (stmtTokens.length === 0) {
        return { ok: false, error: 'syntax error: unexpected "{" without block header' };
      }
      const blockPath = [...currentPrefix(), ...stmtTokens];
      tree = setConfigPath(tree, blockPath);
      applyFlags(blockPath);
      stack.push(stmtTokens);
      stmtTokens = [];
      continue;
    }

    if (!tok.quoted && tok.text === '}') {
      if (stmtTokens.length > 0) {
        return { ok: false, error: `syntax error: missing ";" before "}" near "${stmtTokens.join(' ')}"` };
      }
      if (stack.length === 0) {
        return { ok: false, error: 'syntax error: unmatched closing "}"' };
      }
      stack.pop();
      continue;
    }

    if (!tok.quoted && tok.text === ';') {
      if (stmtTokens.length > 0) {
        const expanded = expandBracketPaths(stmtTokens);
        const prefix = currentPrefix();
        for (const exp of expanded) {
          const full = [...prefix, ...exp];
          tree = setConfigPath(tree, full);
          if (expanded.length === 1) {
            applyFlags(full);
          }
        }
        pendingInactive = false;
        pendingProtect = false;
        pendingReplace = false;
        stmtTokens = [];
      }
      continue;
    }

    stmtTokens.push(tok.text);
  }

  if (stack.length > 0) {
    return { ok: false, error: 'syntax error: unclosed "{" block in configuration' };
  }
  if (stmtTokens.length > 0) {
    return { ok: false, error: `syntax error: unterminated statement "${stmtTokens.join(' ')}"` };
  }

  return { ok: true, tree, replacePaths };
}

function mergeConfigTrees(base: ConfigNode, overlay: ConfigNode): ConfigNode {
  let result = cloneConfigNode(base);
  const walk = (node: ConfigNode, path: readonly string[]): void => {
    const keys = getOrderedKeys(node);
    if (keys.length === 0 && path.length > 0) {
      result = setConfigPath(result, path);
    }
    for (const key of keys) {
      const child = node.children[key]!;
      const childPath = [...path, key];
      walk(child, childPath);
      if (child.inactive) {
        result = deactivateConfigPath(result, childPath).tree;
      }
      if (child.protected) {
        result = protectConfigPath(result, childPath).tree;
      }
    }
  };
  walk(overlay, []);
  return result;
}

const TERMINATING_ACTIONS = new Set(['accept', 'discard', 'reject']);

interface MutableConfigNode {
  children: Record<string, ConfigNode>;
  order?: string[];
  isLeaf?: boolean;
}

function setConfigPathInPlace(root: ConfigNode, tokens: readonly string[]): void {
  let curr = root as MutableConfigNode;
  const prefix: string[] = [];

  for (let depth = 0; depth < tokens.length; depth += 1) {
    const key = tokens[depth]!;
    const isTerminal = depth === tokens.length - 1;
    if (!curr.order) {
      curr.order = getOrderedKeys(curr);
    }

    if (isTerminal && isSingleValueParent(prefix)) {
      for (const existingKey of curr.order) {
        delete curr.children[existingKey];
      }
      curr.order = [key];
    } else if (isTerminal && prefix[prefix.length - 1] === 'then' && TERMINATING_ACTIONS.has(key)) {
      for (const action of TERMINATING_ACTIONS) {
        if (action !== key && Object.prototype.hasOwnProperty.call(curr.children, action)) {
          delete curr.children[action];
          curr.order = curr.order.filter((k) => k !== action);
        }
      }
      if (!curr.order.includes(key)) curr.order.push(key);
    } else if (!curr.order.includes(key)) {
      curr.order.push(key);
    }

    let child = curr.children[key] as MutableConfigNode | undefined;
    if (!child) {
      child = { children: {} };
      curr.children[key] = child;
    }
    if (isTerminal) {
      child.isLeaf = true;
    } else {
      prefix.push(key);
      curr = child;
    }
  }
}

function applySetText(
  candidate: ConfigNode,
  text: string,
  role: DeviceRole,
  editPath: readonly string[],
): LoadConfigResult {
  let tree = cloneConfigNode(candidate);
  let linesApplied = 0;
  const rawLines = text.split(/\r?\n/);

  for (let idx = 0; idx < rawLines.length; idx += 1) {
    const line = rawLines[idx]!.trim();
    if (line.length === 0 || line.startsWith('#')) continue;

    const tokens = tokenizeCommandLine(line);
    const verb = tokens[0] ?? '';
    const rest = tokens.slice(1);

    if (verb === 'set' || verb === 'delete' || verb === 'deactivate' || verb === 'activate' || verb === 'protect' || verb === 'unprotect') {
      const hasBracket = rest.some((t) => t.includes('['));
      const expanded = hasBracket ? expandBracketPaths(rest) : [rest];
      for (const exp of expanded) {
        const merged = editPath.length === 0 ? exp : [...editPath, ...exp];
        const norm = normalizeConfigPath(merged, role);
        if (!norm.ok && verb === 'set') {
          return { ok: false, error: `line ${idx + 1}: ${norm.error}` };
        }
        const path = norm.ok ? norm.tokens : merged;
        if (verb === 'set') {
          setConfigPathInPlace(tree, path);
        } else if (verb === 'delete') {
          tree = deleteConfigPath(tree, path).tree;
        } else if (verb === 'deactivate') {
          tree = deactivateConfigPath(tree, path).tree;
        } else if (verb === 'activate') {
          tree = activateConfigPath(tree, path).tree;
        } else if (verb === 'protect') {
          tree = protectConfigPath(tree, path).tree;
        } else if (verb === 'unprotect') {
          tree = unprotectConfigPath(tree, path).tree;
        }
      }
      linesApplied += 1;
      continue;
    }

    return { ok: false, error: `line ${idx + 1}: expected set/delete/deactivate/activate/protect command, got '${verb}'` };
  }

  return { ok: true, tree, linesApplied };
}

function applyPatchText(
  candidate: ConfigNode,
  text: string,
  role: DeviceRole,
): LoadConfigResult {
  let tree = candidate;
  let currentEditPath: string[] = [];
  let linesApplied = 0;

  for (const rawLine of text.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0) continue;

    const headerMatch = /^\[edit(?:\s+(.*))?\]$/.exec(trimmed);
    if (headerMatch) {
      currentEditPath = headerMatch[1] ? tokenizeCommandLine(headerMatch[1]) : [];
      continue;
    }

    if (trimmed.startsWith('-') || trimmed.startsWith('+')) {
      const sign = trimmed[0]!;
      const body = trimmed.slice(1).trim().replace(/;$/, '').trim();
      if (body.length === 0 || body === '{' || body === '}' || body.endsWith('{')) continue;
      const bodyTokens = tokenizeCommandLine(body);
      const fullRaw = [...currentEditPath, ...bodyTokens];
      const norm = normalizeConfigPath(fullRaw, role);
      const path = norm.ok ? norm.tokens : fullRaw;
      if (sign === '-') {
        tree = deleteConfigPath(tree, path).tree;
      } else {
        tree = setConfigPath(tree, path);
      }
      linesApplied += 1;
    }
  }

  return { ok: true, tree, linesApplied };
}

export function applyLoadConfig(
  candidate: ConfigNode,
  mode: LoadMode,
  text: string,
  role: DeviceRole,
  editPath: readonly string[] = [],
): LoadConfigResult {
  if (mode === 'set') {
    return applySetText(candidate, text, role, editPath);
  }
  if (mode === 'patch') {
    return applyPatchText(candidate, text, role);
  }

  const parsed = parseCurlyConfigText(text);
  if (!parsed.ok) {
    return { ok: false, error: parsed.error };
  }

  if (mode === 'override') {
    return { ok: true, tree: parsed.tree, linesApplied: 1 };
  }

  if (mode === 'replace') {
    let base = candidate;
    for (const rPath of parsed.replacePaths) {
      base = deleteConfigPath(base, rPath).tree;
    }
    return { ok: true, tree: mergeConfigTrees(base, parsed.tree), linesApplied: Math.max(1, parsed.replacePaths.length) };
  }

  // merge
  return { ok: true, tree: mergeConfigTrees(candidate, parsed.tree), linesApplied: 1 };
}
