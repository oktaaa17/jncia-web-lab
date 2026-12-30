import { tokenizeCommandLine } from './configCliOps.ts';

export type OutputPipeStage =
  | { readonly type: 'match'; readonly pattern: string }
  | { readonly type: 'except'; readonly pattern: string }
  | { readonly type: 'find'; readonly pattern: string }
  | { readonly type: 'trim'; readonly columns: number }
  | { readonly type: 'count' }
  | { readonly type: 'last'; readonly lines: number };

export type DisplayFormatMode = 'default' | 'set' | 'xml' | 'json' | 'inheritance' | 'omit';

export interface ParsedPipeLine {
  readonly command: string;
  readonly displaySet: boolean;
  readonly displayFormat: DisplayFormatMode;
  readonly compare?: { readonly rollbackIndex: number };
  readonly noMore: boolean;
  readonly saveFile?: string;
  readonly refreshSeconds?: number;
  readonly outputPipes: readonly OutputPipeStage[];
  readonly error?: string;
}

function splitUnquotedPipes(line: string): string[] {
  const parts: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (ch === '"') {
      inQuotes = !inQuotes;
      current += ch;
      continue;
    }
    if (ch === '|' && !inQuotes) {
      parts.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  parts.push(current.trim());
  return parts;
}

export function splitPipeSegments(line: string): ParsedPipeLine {
  const segments = splitUnquotedPipes(line);
  const command = segments[0] ?? '';
  const outputPipes: OutputPipeStage[] = [];
  let displaySet = false;
  let displayFormat: DisplayFormatMode = 'default';
  let compare: { readonly rollbackIndex: number } | undefined;
  let noMore = false;
  let saveFile: string | undefined;
  let refreshSeconds: number | undefined;

  const fail = (error: string): ParsedPipeLine => ({
    command,
    displaySet,
    displayFormat,
    ...(compare ? { compare } : {}),
    noMore,
    ...(saveFile ? { saveFile } : {}),
    ...(refreshSeconds !== undefined ? { refreshSeconds } : {}),
    outputPipes,
    error,
  });

  for (let i = 1; i < segments.length; i += 1) {
    const seg = segments[i]!;
    if (seg.length === 0) {
      return fail('syntax error: empty pipe stage');
    }

    const tokens = tokenizeCommandLine(seg);
    const op = tokens[0] ?? '';

    if (op === 'display' || 'display'.startsWith(op)) {
      const sub = tokens[1] ?? '';
      if (sub === 'set' || (sub.length > 0 && 'set'.startsWith(sub))) {
        displaySet = true;
        displayFormat = 'set';
        continue;
      }
      if (sub === 'xml' || (sub.length > 0 && 'xml'.startsWith(sub))) {
        displayFormat = 'xml';
        continue;
      }
      if (sub === 'json' || (sub.length > 0 && 'json'.startsWith(sub))) {
        displayFormat = 'json';
        continue;
      }
      if (sub === 'inheritance' || (sub.length > 0 && 'inheritance'.startsWith(sub))) {
        displayFormat = 'inheritance';
        continue;
      }
      if (sub === 'omit' || (sub.length > 0 && 'omit'.startsWith(sub))) {
        displayFormat = 'omit';
        continue;
      }
      return fail(
        `syntax error: unsupported display option '${sub}' (try '| display set|xml|json|inheritance|omit')`,
      );
    }

    if (op === 'compare' || 'compare'.startsWith(op)) {
      if (tokens[1] === 'rollback' && tokens[2] !== undefined) {
        const idx = Number(tokens[2]);
        if (!Number.isInteger(idx) || idx < 0 || idx > 50) {
          return fail(`syntax error: invalid rollback index '${tokens[2]}'`);
        }
        compare = { rollbackIndex: idx };
      } else {
        compare = { rollbackIndex: 0 };
      }
      continue;
    }

    if (op === 'match' || 'match'.startsWith(op)) {
      const pattern = tokens.slice(1).join(' ');
      if (pattern.length === 0) return fail('syntax error: pipe match requires a pattern');
      outputPipes.push({ type: 'match', pattern });
      continue;
    }

    if (op === 'except' || 'except'.startsWith(op)) {
      const pattern = tokens.slice(1).join(' ');
      if (pattern.length === 0) return fail('syntax error: pipe except requires a pattern');
      outputPipes.push({ type: 'except', pattern });
      continue;
    }

    if (op === 'find' || 'find'.startsWith(op)) {
      const pattern = tokens.slice(1).join(' ');
      if (pattern.length === 0) return fail('syntax error: pipe find requires a pattern');
      outputPipes.push({ type: 'find', pattern });
      continue;
    }

    if (op === 'trim' || 'trim'.startsWith(op)) {
      const cols = Number(tokens[1]);
      if (!Number.isInteger(cols) || cols < 0) {
        return fail(`syntax error: invalid trim column count '${tokens[1] ?? ''}'`);
      }
      outputPipes.push({ type: 'trim', columns: cols });
      continue;
    }

    if (op === 'count' || 'count'.startsWith(op)) {
      outputPipes.push({ type: 'count' });
      continue;
    }

    if (op === 'last' || 'last'.startsWith(op)) {
      const n = tokens[1] !== undefined ? Number(tokens[1]) : 10;
      if (!Number.isInteger(n) || n < 1) {
        return fail(`syntax error: invalid line count '${tokens[1] ?? ''}'`);
      }
      outputPipes.push({ type: 'last', lines: n });
      continue;
    }

    if (op === 'save' || 'save'.startsWith(op)) {
      const filename = tokens[1];
      if (!filename || filename.includes('..')) {
        return fail('syntax error: pipe save requires a valid filename');
      }
      saveFile = filename;
      continue;
    }

    if (op === 'refresh' || 'refresh'.startsWith(op)) {
      const secs = tokens[1] !== undefined ? Number(tokens[1]) : 1;
      if (!Number.isInteger(secs) || secs < 1 || secs > 60) {
        return fail(`syntax error: invalid refresh interval '${tokens[1] ?? ''}'`);
      }
      refreshSeconds = secs;
      continue;
    }

    if (op === 'no-more' || 'no-more'.startsWith(op) || op === 'hold' || 'hold'.startsWith(op)) {
      noMore = true;
      continue;
    }

    return fail(`unknown pipe command: '${op}'`);
  }

  return {
    command,
    displaySet,
    displayFormat,
    ...(compare ? { compare } : {}),
    noMore,
    ...(saveFile ? { saveFile } : {}),
    ...(refreshSeconds !== undefined ? { refreshSeconds } : {}),
    outputPipes,
  };
}

function buildMatcher(pattern: string): (line: string) => boolean {
  try {
    const regex = new RegExp(pattern, 'i');
    return (line) => regex.test(line);
  } catch {
    const lower = pattern.toLowerCase();
    return (line) => line.toLowerCase().includes(lower);
  }
}

export function applyOutputPipes(output: string, pipes: readonly OutputPipeStage[]): string {
  if (pipes.length === 0) return output;

  let lines = output.length === 0 ? [] : output.split('\n');

  for (const stage of pipes) {
    switch (stage.type) {
      case 'match': {
        const matcher = buildMatcher(stage.pattern);
        lines = lines.filter(matcher);
        break;
      }
      case 'except': {
        const matcher = buildMatcher(stage.pattern);
        lines = lines.filter((line) => !matcher(line));
        break;
      }
      case 'find': {
        const matcher = buildMatcher(stage.pattern);
        const firstIdx = lines.findIndex(matcher);
        lines = firstIdx === -1 ? [] : lines.slice(firstIdx);
        break;
      }
      case 'trim': {
        lines = lines.map((line) => line.slice(stage.columns));
        break;
      }
      case 'count': {
        lines = [`Count: ${lines.length} lines`];
        break;
      }
      case 'last': {
        lines = lines.slice(-stage.lines);
        break;
      }
    }
  }

  return lines.join('\n');
}
