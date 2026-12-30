import {
  configsEqual,
  getConfigNode,
  getOrderedKeys,
  setConfigPath,
} from './configTree.ts';
import {
  activateConfigPath,
  annotateConfigPath,
  copyConfigNode,
  deactivateConfigPath,
  deleteConfigPath,
  diffConfigs,
  expandBracketPaths,
  formatCurlyConfig,
  formatDisplaySet,
  formatInheritanceConfig,
  formatJsonConfig,
  formatXmlConfig,
  insertConfigNode,
  isPathProtected,
  protectConfigPath,
  renameConfigNode,
  tokenizeCommandLine,
  unprotectConfigPath,
} from './configCliOps.ts';
import { applyLoadConfig, type LoadMode } from './configLoaders.ts';
import { isValidIpv4Address, isValidIpv4Cidr, isValidIpv6Address, isValidIpv6Cidr } from './configValidators.ts';
import { CommitManager, type ConfigLockMode, type TimerAdapter } from './commitManager.ts';
import { applyOutputPipes, splitPipeSegments, type DisplayFormatMode } from './pipes.ts';
import { evaluateRoutingPolicy } from './policyEngine.ts';
import {
  renderOperationalShowCommand,
  renderSystemAlarms,
  renderSystemConnections,
  renderSystemProcesses,
  renderSystemStorage,
} from './renderers.ts';
import {
  completeCommand,
  getCommandHelp,
  getCompiledConfigSchema,
  getCompiledOperationalSchema,
  normalizeConfigPath,
} from '../schema/junosSchema.ts';
import { searchSchemaEntries } from '../schema/schemaCompiler.ts';
import type { CompletionResult } from '../schema/commandTypes.ts';
import type {
  CommandMode,
  CommandResult,
  DeviceConfigState,
  DeviceNode,
  EvaluationResult,
  HostRouteEntry,
  HostState,
} from './types.ts';

export interface SessionRuntimeHooks {
  readonly timer?: TimerAdapter;
  readonly getEvaluation?: () => EvaluationResult | undefined;
  readonly onCommit?: (nodeId: string, nextConfig: DeviceConfigState) => void;
  readonly onCandidateChange?: (nodeId: string, nextConfig: DeviceConfigState) => void;
  readonly onHostStateChange?: (nodeId: string, nextHostState: HostState, nextName?: string) => void;
  readonly onFilesChange?: (nodeId: string, files: Readonly<Record<string, string>>) => void;
  readonly runPing?: (
    nodeId: string,
    destinationIp: string,
    options?: {
      readonly count?: number;
      readonly sourceIp?: string;
      readonly size?: number;
      readonly ttl?: number;
      readonly doNotFragment?: boolean;
      readonly routingInstance?: string;
    },
  ) => string;
  readonly runTraceroute?: (
    nodeId: string,
    destinationIp: string,
    options?: {
      readonly sourceIp?: string;
      readonly routingInstance?: string;
    },
  ) => string;
  readonly renderOperationalShow?: (nodeId: string, args: readonly string[]) => string | undefined;
  readonly clearFirewallCounters?: (nodeId: string) => void;
  readonly onMonitorStart?: () => void;
}

function formatCaretError(command: string, failedToken: string | undefined, message: string): string {
  if (!failedToken) return message;
  const idx = command.indexOf(failedToken);
  if (idx < 0) return message;
  return `${command}\n${' '.repeat(idx)}^\n${message}`;
}

function expandWildcardRangeToken(token: string): string[] {
  const match = /^([^[]*)\[([0-9,-]+)\](.*)$/.exec(token);
  if (!match) return [token];
  const prefix = match[1]!;
  const spec = match[2]!;
  const suffix = match[3]!;
  const nums: number[] = [];
  for (const part of spec.split(',')) {
    const range = /^(\d+)-(\d+)$/.exec(part.trim());
    if (range) {
      const start = Number(range[1]);
      const end = Number(range[2]);
      if (start <= end && end - start <= 128) {
        for (let n = start; n <= end; n += 1) nums.push(n);
      }
    } else if (/^\d+$/.test(part.trim())) {
      nums.push(Number(part.trim()));
    }
  }
  if (nums.length === 0) return [token];
  return nums.map((n) => `${prefix}${n}${suffix}`);
}

function expandWildcardPaths(tokens: readonly string[]): string[][] {
  let acc: string[][] = [[]];
  for (const tok of tokens) {
    const variants = expandWildcardRangeToken(tok);
    const next: string[][] = [];
    for (const base of acc) {
      for (const v of variants) {
        next.push([...base, v]);
      }
    }
    acc = next;
    if (acc.length > 256) break;
  }
  return acc;
}

function resolveUniqueKeyword(token: string, candidates: readonly string[]): string | undefined {
  if (candidates.includes(token)) return token;
  const matches = candidates.filter((c) => c.startsWith(token));
  return matches.length === 1 ? matches[0] : undefined;
}

function isInteractivePasswordPath(fullPath: readonly string[]): boolean {
  if (
    fullPath.length === 3 &&
    fullPath[0] === 'system' &&
    fullPath[1] === 'root-authentication' &&
    fullPath[2] === 'plain-text-password'
  ) {
    return true;
  }
  if (
    fullPath.length === 6 &&
    fullPath[0] === 'system' &&
    fullPath[1] === 'login' &&
    fullPath[2] === 'user' &&
    fullPath[4] === 'authentication' &&
    fullPath[5] === 'plain-text-password'
  ) {
    return true;
  }
  return false;
}

function createSimulatedPasswordHash(password: string): string {
  let h1 = 2166136261;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < password.length; i += 1) {
    const code = password.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 16777619) >>> 0;
    h2 = Math.imul(h2 ^ (code + i), 2246822519) >>> 0;
  }
  return `$6$sim$${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

export class CLISession {
  private node: DeviceNode;
  private readonly hooks: SessionRuntimeHooks;
  private readonly commitManager: CommitManager;
  private readonly sessionId: string;
  private startedAt: number;
  private mode: CommandMode;
  private editPath: string[] = [];
  private configLockMode: ConfigLockMode = 'shared';
  private user = 'lab';
  private files: Record<string, string>;
  private pendingPasswordPrompt: {
    readonly targetBasePath: readonly string[];
    readonly firstEntry?: string;
  } | null = null;
  private pendingLoadMode: {
    readonly mode: LoadMode;
    readonly lines: string[];
  } | null = null;

  constructor(node: DeviceNode, hooks: SessionRuntimeHooks = {}) {
    this.node = node;
    this.hooks = hooks;
    this.sessionId = `tty-${node.id}`;
    this.startedAt = hooks.timer ? hooks.timer.now() : Date.now();
    this.mode = node.role === 'host' ? 'host' : 'operational';
    this.files = { ...(node.files ?? {}) };
    this.commitManager = new CommitManager(node.role, node.config, {
      ...(hooks.timer ? { timer: hooks.timer } : {}),
      onAutoRollback: (state) => {
        this.node = { ...this.node, config: state };
        this.hooks.onCommit?.(this.node.id, state);
      },
    });
  }

  getNodeId(): string {
    return this.node.id;
  }

  getMode(): CommandMode {
    return this.mode;
  }

  getEditPath(): readonly string[] {
    return this.editPath;
  }

  getConfigState(): DeviceConfigState {
    return this.commitManager.getState();
  }

  getCommitManager(): CommitManager {
    return this.commitManager;
  }

  syncNode(nextNode: DeviceNode): void {
    this.node = nextNode;
    this.commitManager.replaceState(nextNode.config);
    if (nextNode.files) {
      this.files = { ...nextNode.files };
    }
    if (nextNode.role === 'host') {
      this.mode = 'host';
      this.editPath = [];
    }
  }

  dispose(): void {
    this.commitManager.dispose();
  }

  getHostname(): string {
    if (this.node.role === 'host') {
      return this.node.name;
    }
    const hostNode = getConfigNode(this.commitManager.getState().active, ['system', 'host-name']);
    const configured = hostNode ? getOrderedKeys(hostNode)[0] : undefined;
    return configured ?? this.node.name;
  }

  getPrompt(): string {
    if (this.pendingPasswordPrompt) {
      return this.pendingPasswordPrompt.firstEntry === undefined
        ? 'New password: '
        : 'Retype new password: ';
    }
    if (this.pendingLoadMode) {
      return '';
    }
    const host = this.getHostname();
    if (this.mode === 'host') {
      return `root@${host}:~# `;
    }
    if (this.mode === 'configuration') {
      return `${this.user}@${host}# `;
    }
    return `${this.user}@${host}> `;
  }

  isExpectingSecret(): boolean {
    return this.pendingPasswordPrompt !== null;
  }

  isAwaitingMultilineLoad(): boolean {
    return this.pendingLoadMode !== null;
  }

  feedMultilineLoadLine(line: string): void {
    if (!this.pendingLoadMode) return;
    this.pendingLoadMode.lines.push(line);
  }

  finishMultilineLoad(): CommandResult {
    const pending = this.pendingLoadMode;
    this.pendingLoadMode = null;
    if (!pending) return this.ok('');
    const text = pending.lines.join('\n');
    const res = applyLoadConfig(
      this.commitManager.getState().candidate,
      pending.mode,
      text,
      this.node.role,
      this.editPath,
    );
    if (!res.ok) return this.err(res.error);
    this.commitManager.setCandidate(res.tree);
    this.syncConfigOut(false);
    return this.ok('load complete');
  }

  cancelPendingPrompt(): void {
    this.pendingPasswordPrompt = null;
    this.pendingLoadMode = null;
  }

  getFiles(): Readonly<Record<string, string>> {
    return this.files;
  }

  getEditBanner(): string {
    if (this.mode !== 'configuration') return '';
    return this.editPath.length === 0 ? '[edit]' : `[edit ${this.editPath.join(' ')}]`;
  }

  private buildSchemaContext() {
    const tree = this.mode === 'configuration'
      ? this.commitManager.getState().candidate
      : this.commitManager.getState().active;
    const keysOf = (path: readonly string[]): string[] => {
      const n = getConfigNode(tree, path);
      return n ? getOrderedKeys(n) : [];
    };
    const configuredIfs = keysOf(['interfaces']).filter((k) => k !== 'interface-range');
    const allIfs = [...new Set([...this.node.interfaces, ...configuredIfs])];
    const filters = [
      ...new Set([
        ...keysOf(['firewall', 'family', 'inet', 'filter']),
        ...keysOf(['firewall', 'family', 'inet6', 'filter']),
        ...keysOf(['firewall', 'family', 'ethernet-switching', 'filter']),
      ]),
    ];
    return {
      editPath: this.editPath,
      interfaces: allIfs,
      vlans: keysOf(['vlans']),
      filters,
      policies: keysOf(['policy-options', 'policy-statement']),
      prefixLists: keysOf(['policy-options', 'prefix-list']),
      routingInstances: keysOf(['routing-instances']),
      ospfAreas: keysOf(['protocols', 'ospf', 'area']),
      bgpGroups: keysOf(['protocols', 'bgp', 'group']),
      files: Object.keys(this.files),
      groups: keysOf(['groups']),
    };
  }

  complete(line: string): CompletionResult {
    return completeCommand(this.mode, this.node.role, line, this.buildSchemaContext());
  }

  getHelp(line: string): string {
    const endsWithSpace = /\s$/.test(line);
    const trimmed = line.trim();
    const rawTokens = trimmed.length === 0 ? [] : trimmed.split(/\s+/);
    const tokens = endsWithSpace ? [...rawTokens, ''] : rawTokens.length === 0 ? [''] : rawTokens;
    const entries = getCommandHelp(this.mode, this.node.role, tokens, this.buildSchemaContext());

    if (entries.length === 0) {
      return 'No matching completions.';
    }

    const width = Math.max(16, ...entries.map((e) => e.keyword.length + 2));
    const lines = ['Possible completions:'];
    for (const entry of entries) {
      lines.push(`  ${entry.keyword.padEnd(width)}${entry.help}`);
    }
    return lines.join('\n');
  }

  execute(rawLine: string): CommandResult {
    if (this.pendingPasswordPrompt) {
      return this.handlePendingPasswordInput(rawLine);
    }

    if (this.pendingLoadMode) {
      this.feedMultilineLoadLine(rawLine);
      return { output: '', prompt: '', didCommit: false };
    }

    const trimmed = rawLine.trim();
    if (trimmed.length === 0) {
      return { output: '', prompt: this.getPrompt(), didCommit: false };
    }

    if (this.mode === 'host') {
      return this.executeHostCommand(trimmed);
    }

    const parsed = splitPipeSegments(trimmed);
    if (parsed.error) {
      return {
        output: parsed.error,
        prompt: this.getPrompt(),
        didCommit: false,
        error: parsed.error,
      };
    }

    const res =
      this.mode === 'operational'
        ? this.executeOperational(parsed.command, parsed)
        : this.executeConfiguration(parsed.command, parsed);

    const pipedOutput = applyOutputPipes(res.output, parsed.outputPipes);
    if (parsed.saveFile && !res.error) {
      this.files = { ...this.files, [parsed.saveFile]: pipedOutput };
      this.node = { ...this.node, files: this.files };
      this.hooks.onFilesChange?.(this.node.id, this.files);
      const lineCount = pipedOutput.length === 0 ? 0 : pipedOutput.split('\n').length;
      return {
        ...res,
        output: `Wrote ${lineCount} lines of output to '${parsed.saveFile}'`,
        prompt: this.getPrompt(),
      };
    }
    return {
      ...res,
      output: pipedOutput,
      prompt: this.getPrompt(),
    };
  }

  private formatTreeForDisplay(
    tree: DeviceConfigState['active'],
    path: readonly string[],
    displayFormat: DisplayFormatMode,
  ): string {
    switch (displayFormat) {
      case 'set':
        return formatDisplaySet(tree, path);
      case 'xml':
        return formatXmlConfig(tree, path);
      case 'json':
        return formatJsonConfig(tree, path);
      case 'inheritance':
        return formatInheritanceConfig(tree, path);
      case 'omit':
      case 'default':
      default:
        return formatCurlyConfig(tree, path);
    }
  }

  private executeOperational(
    command: string,
    pipeFlags: { readonly displaySet: boolean; readonly displayFormat?: DisplayFormatMode },
  ): CommandResult {
    const tokens = tokenizeCommandLine(command);
    const rawVerb = tokens[0] ?? '';
    const verb = resolveUniqueKeyword(rawVerb, [
      'configure',
      'edit',
      'show',
      'ping',
      'traceroute',
      'monitor',
      'request',
      'clear',
      'file',
      'test',
      'help',
      'exit',
      'quit',
    ]);

    if (!verb) {
      return this.err(formatCaretError(command, rawVerb, `unknown command: '${rawVerb}'`));
    }

    if (verb === 'configure' || verb === 'edit') {
      const arg = tokens[1];
      let lockMode: ConfigLockMode = 'shared';
      if (arg) {
        const resolvedMode = resolveUniqueKeyword(arg, ['exclusive', 'private']);
        if (!resolvedMode) return this.err(`unknown configure option: '${arg}'`);
        lockMode = resolvedMode as ConfigLockMode;
      }
      const entered = this.commitManager.enterConfigMode(this.sessionId, lockMode);
      if (!entered.ok) return this.err(entered.message);
      this.mode = 'configuration';
      this.configLockMode = lockMode;
      this.editPath = [];
      return this.ok(`${entered.message}\n${this.getEditBanner()}`);
    }

    if (verb === 'show') {
      const fmt: DisplayFormatMode =
        pipeFlags.displayFormat ?? (pipeFlags.displaySet ? 'set' : 'default');
      return this.executeOperationalShow(tokens.slice(1), fmt);
    }

    if (verb === 'ping') {
      const target = tokens[1];
      if (!target) return this.err('syntax error: ping requires a destination IP address');
      let count = 4;
      let sourceIp: string | undefined;
      let size: number | undefined;
      let ttl: number | undefined;
      let doNotFragment = false;
      let routingInstance: string | undefined;
      for (let i = 2; i < tokens.length; i += 1) {
        if (tokens[i] === 'count' && tokens[i + 1]) {
          count = Math.max(1, Math.min(20, Number(tokens[++i]) || 4));
        } else if (tokens[i] === 'source' && tokens[i + 1]) {
          sourceIp = tokens[++i];
        } else if (tokens[i] === 'size' && tokens[i + 1]) {
          size = Number(tokens[++i]);
        } else if (tokens[i] === 'ttl' && tokens[i + 1]) {
          ttl = Number(tokens[++i]);
        } else if (tokens[i] === 'do-not-fragment') {
          doNotFragment = true;
        } else if (tokens[i] === 'routing-instance' && tokens[i + 1]) {
          routingInstance = tokens[++i];
        }
      }
      if (this.hooks.runPing) {
        return this.ok(
          this.hooks.runPing(this.node.id, target, {
            count,
            ...(sourceIp ? { sourceIp } : {}),
            ...(size !== undefined && Number.isFinite(size) ? { size } : {}),
            ...(ttl !== undefined && Number.isFinite(ttl) ? { ttl } : {}),
            ...(doNotFragment ? { doNotFragment: true } : {}),
            ...(routingInstance ? { routingInstance } : {}),
          }),
        );
      }
      return this.ok(`PING ${target}: 56 data bytes\nping: no active topology evaluator attached`);
    }

    if (verb === 'traceroute') {
      const target = tokens[1];
      if (!target) return this.err('syntax error: traceroute requires a destination IP address');
      let sourceIp: string | undefined;
      let routingInstance: string | undefined;
      for (let i = 2; i < tokens.length; i += 1) {
        if (tokens[i] === 'source' && tokens[i + 1]) sourceIp = tokens[++i];
        else if (tokens[i] === 'routing-instance' && tokens[i + 1]) routingInstance = tokens[++i];
      }
      if (this.hooks.runTraceroute) {
        return this.ok(
          this.hooks.runTraceroute(this.node.id, target, {
            ...(sourceIp ? { sourceIp } : {}),
            ...(routingInstance ? { routingInstance } : {}),
          }),
        );
      }
      return this.ok(`traceroute to ${target}: no active topology evaluator attached`);
    }

    if (verb === 'test') {
      if (tokens[1] === 'policy' && tokens[2] && tokens[3]) {
        const policyName = tokens[2];
        const prefix = tokens[3];
        const active = this.commitManager.getState().active;
        const evalNode = this.hooks.getEvaluation?.()?.nodes[this.node.id];
        const matchingRoutes = (evalNode?.routes ?? []).filter(
          (r) => r.active && (r.prefix === prefix || r.prefix.startsWith(prefix)),
        );
        const targetRoutes =
          matchingRoutes.length > 0
            ? matchingRoutes
            : [
                {
                  table: 'inet.0' as const,
                  prefix,
                  protocol: 'Static' as const,
                  preference: 5,
                  active: true,
                },
              ];
        const lines: string[] = [];
        let accepted = 0;
        for (const r of targetRoutes) {
          const res = evaluateRoutingPolicy(active, policyName, r, 'reject');
          if (res.action === 'accept') {
            accepted += 1;
            lines.push(
              `${r.prefix.padEnd(20)}*[${r.protocol}/${r.preference}] accepted${res.matchedTerm ? ` (term ${res.matchedTerm})` : ''}`,
            );
          } else {
            lines.push(
              `${r.prefix.padEnd(20)} [${r.protocol}/${r.preference}] rejected${res.matchedTerm ? ` (term ${res.matchedTerm})` : ''}`,
            );
          }
        }
        lines.push(`Policy ${policyName}: ${accepted} accepted, ${targetRoutes.length - accepted} rejected`);
        return this.ok(lines.join('\n'));
      }
      return this.err('syntax error: expected "test policy <policy-name> <prefix>"');
    }

    if (verb === 'monitor') {
      if (tokens[1] === 'interface' && tokens[2] === 'traffic') {
        this.hooks.onMonitorStart?.();
        const rendered = this.hooks.renderOperationalShow?.(this.node.id, ['monitor', 'interface', 'traffic']);
        return this.ok(
          rendered ??
            `${this.getHostname()}  Interface traffic monitor (simulated — press Ctrl+C to stop)`,
        );
      }
      return this.err('syntax error: expected "monitor interface traffic"');
    }

    if (verb === 'request') {
      if (
        tokens[1] === 'system' &&
        tokens[2] === 'configuration' &&
        tokens[3] === 'rescue' &&
        (tokens[4] === 'save' || tokens[4] === 'delete')
      ) {
        const res =
          tokens[4] === 'save'
            ? this.commitManager.saveRescue()
            : this.commitManager.deleteRescue();
        this.syncConfigOut(true);
        return res.ok ? this.ok(res.message) : this.err(res.message);
      }
      if (tokens[1] === 'system' && tokens[2] === 'reboot') {
        this.startedAt = this.hooks.timer ? this.hooks.timer.now() : Date.now();
        this.commitManager.rollback(0);
        this.commitManager.appendSyslog('init', 'notice', 'SYSTEM_REBOOT: Simulated system reboot completed');
        this.syncConfigOut(true);
        return this.ok(
          `Rebooting ${this.getHostname()}...\nShutdown NOW!\n[Simulated Junos reboot complete — active configuration restored]`,
        );
      }
      if (tokens[1] === 'system' && tokens[2] === 'zeroize') {
        const res = this.commitManager.zeroize();
        this.files = {};
        this.node = { ...this.node, files: {} };
        this.hooks.onFilesChange?.(this.node.id, {});
        this.syncConfigOut(true);
        return this.ok(res.message);
      }
      return this.err(
        'syntax error: expected "request system configuration rescue save|delete | reboot | zeroize"',
      );
    }

    if (verb === 'clear') {
      if (tokens[1] === 'firewall') {
        this.hooks.clearFirewallCounters?.(this.node.id);
        return this.ok('Cleared firewall counters');
      }
      if (tokens[1] === 'arp') {
        return this.ok('Cleared ARP cache (dynamic neighbors re-evaluated on active links)');
      }
      if (tokens[1] === 'interfaces' && tokens[2] === 'statistics') {
        return this.ok(`Cleared interface statistics (${tokens[3] ?? 'all'})`);
      }
      if (tokens[1] === 'ethernet-switching' && tokens[2] === 'table') {
        if (this.node.role !== 'switch') {
          return this.err("error: 'clear ethernet-switching table' is only supported on switch nodes");
        }
        return this.ok('Cleared dynamic Ethernet switching table entries');
      }
      if (tokens[1] === 'ospf' && tokens[2] === 'neighbor') {
        return this.ok('Cleared OSPF neighbor adjacencies (re-converged cleanly)');
      }
      if (tokens[1] === 'bgp' && tokens[2] === 'neighbor') {
        return this.ok(`Cleared BGP neighbor session (${tokens[3] ?? 'all'})`);
      }
      return this.err(`unknown clear target: '${tokens[1] ?? ''}'`);
    }

    if (verb === 'file') {
      return this.executeFileCommand(tokens.slice(1));
    }

    if (verb === 'help') {
      if ((tokens[1] === 'apropos' || tokens[1] === 'topic') && tokens[2]) {
        const query = tokens.slice(2).join(' ');
        const cfgHits = searchSchemaEntries(getCompiledConfigSchema(), query, this.node.role, 15);
        const opHits = searchSchemaEntries(getCompiledOperationalSchema(), query, this.node.role, 15);
        const lines: string[] = [];
        for (const hit of opHits) {
          lines.push(`  > ${hit.path.padEnd(36)} ${hit.help}`);
        }
        for (const hit of cfgHits) {
          lines.push(`  # set ${hit.path.padEnd(32)} ${hit.help}`);
        }
        return this.ok(
          lines.length > 0
            ? `CLI Explorer matches for '${query}':\n${lines.join('\n')}`
            : `No CLI Explorer reference entries matching '${query}'.`,
        );
      }
      return this.ok(this.getHelp(''));
    }

    if (verb === 'exit' || verb === 'quit') {
      return this.ok('Already at top operational CLI level.');
    }

    return this.err(`unsupported command: '${command}'`);
  }

  private executeFileCommand(args: readonly string[]): CommandResult {
    const sub = resolveUniqueKeyword(args[0] ?? '', ['list', 'show', 'delete', 'compare']);
    if (!sub) {
      return this.err("syntax error: expected 'file list|show|delete|compare'");
    }
    if (sub === 'list') {
      const names = Object.keys(this.files).sort();
      if (names.length === 0) {
        return this.ok('/var/home/lab:\n(no files)');
      }
      const lines = ['/var/home/lab:'];
      for (const name of names) {
        const size = this.files[name]!.length;
        lines.push(`  ${name.padEnd(28)} ${size} bytes`);
      }
      return this.ok(lines.join('\n'));
    }
    if (sub === 'show') {
      const name = args[1];
      if (!name || !Object.prototype.hasOwnProperty.call(this.files, name)) {
        return this.err(`error: file '${name ?? ''}' not found`);
      }
      return this.ok(this.files[name]!);
    }
    if (sub === 'delete') {
      const name = args[1];
      if (!name || !Object.prototype.hasOwnProperty.call(this.files, name)) {
        return this.err(`error: file '${name ?? ''}' not found`);
      }
      const nextFiles = { ...this.files };
      delete nextFiles[name];
      this.files = nextFiles;
      this.node = { ...this.node, files: nextFiles };
      this.hooks.onFilesChange?.(this.node.id, nextFiles);
      return this.ok(`Deleted '${name}'`);
    }
    // file compare files <f1> <f2>
    const f1 = args[1] === 'files' ? args[2] : args[1];
    const f2 = args[1] === 'files' ? args[3] : args[2];
    if (!f1 || !f2 || !Object.prototype.hasOwnProperty.call(this.files, f1) || !Object.prototype.hasOwnProperty.call(this.files, f2)) {
      return this.err('error: expected "file compare files <file1> <file2>" with existing files');
    }
    const aLines = this.files[f1]!.split('\n');
    const bLines = this.files[f2]!.split('\n');
    const diffs: string[] = [];
    for (const l of aLines) {
      if (!bLines.includes(l)) diffs.push(`- ${l}`);
    }
    for (const l of bLines) {
      if (!aLines.includes(l)) diffs.push(`+ ${l}`);
    }
    return this.ok(diffs.length > 0 ? diffs.join('\n') : '(files are identical)');
  }

  private executeOperationalShow(args: readonly string[], displayFormat: DisplayFormatMode): CommandResult {
    const rawSub = args[0] ?? '';
    const sub = resolveUniqueKeyword(rawSub, [
      'configuration',
      'interfaces',
      'route',
      'vlans',
      'ethernet-switching',
      'spanning-tree',
      'lacp',
      'lldp',
      'ospf',
      'bgp',
      'policy',
      'arp',
      'ipv6',
      'firewall',
      'chassis',
      'system',
      'log',
      'version',
    ]);

    if (!sub) {
      return this.err(`syntax error: unknown show target '${rawSub}'`);
    }

    if (sub === 'policy') {
      const active = this.commitManager.getState().active;
      const target = args[1]
        ? ['policy-options', 'policy-statement', args[1]]
        : ['policy-options', 'policy-statement'];
      const out = this.formatTreeForDisplay(active, target, displayFormat);
      return this.ok(out.length > 0 ? out : '(no routing policies configured)');
    }

    if (sub === 'configuration') {
      const path = args.slice(1);
      const active = this.commitManager.getState().active;
      return this.ok(this.formatTreeForDisplay(active, path, displayFormat));
    }

    if (sub === 'system') {
      const sysSub = resolveUniqueKeyword(args[1] ?? '', [
        'uptime',
        'users',
        'commit',
        'rollback',
        'storage',
        'processes',
        'connections',
        'alarms',
      ]);
      if (sysSub === 'storage') return this.ok(renderSystemStorage());
      if (sysSub === 'processes') return this.ok(renderSystemProcesses());
      if (sysSub === 'alarms') return this.ok(renderSystemAlarms());
      if (sysSub === 'connections') {
        const evalNode = this.hooks.getEvaluation?.()?.nodes[this.node.id];
        return this.ok(
          evalNode
            ? renderSystemConnections(evalNode)
            : renderSystemConnections({
                nodeId: this.node.id,
                hostname: this.getHostname(),
                role: this.node.role,
                interfaces: {},
                routes: [],
                vlans: [],
                macTable: [],
                arpTable: [],
                firewallCounters: [],
              }),
        );
      }
      if (sysSub === 'uptime') {
        const now = this.hooks.timer ? this.hooks.timer.now() : Date.now();
        const upSec = Math.max(1, Math.floor((now - this.startedAt) / 1000));
        return this.ok(
          [
            `Current time: ${new Date(now).toISOString()}`,
            `System booted: ${new Date(this.startedAt).toISOString()} (${upSec}s ago)`,
            `Protocols started: ${new Date(this.startedAt).toISOString()} (${upSec}s ago)`,
            `Last configured: ${this.commitManager.getState().rollbacks[0] ? new Date(this.commitManager.getState().rollbacks[0]!.timestamp).toISOString() : 'never'} by ${this.user}`,
          ].join('\n'),
        );
      }
      if (sysSub === 'users') {
        const usersNode = getConfigNode(this.commitManager.getState().active, ['system', 'login', 'user']);
        const configuredUsers = usersNode ? getOrderedKeys(usersNode) : [];
        const lines = [
          'USER     TTY      FROM             LOGIN@   IDLE WHAT',
          `${this.user.padEnd(8)} tty0     browser-console  active   0:00 -cli`,
        ];
        if (configuredUsers.length > 0) {
          lines.push(`Configured local users: ${configuredUsers.join(', ')}`);
        }
        return this.ok(lines.join('\n'));
      }
      if (sysSub === 'commit') {
        const rbs = this.commitManager.getState().rollbacks;
        if (rbs.length === 0) {
          return this.ok('0   active (no prior commits)');
        }
        const lines = rbs.slice(0, 10).map(
          (rb) =>
            `${String(rb.index).padEnd(3)} ${new Date(rb.timestamp).toISOString()} by ${rb.user} via cli${rb.comment ? ` (${rb.comment})` : ''}`,
        );
        return this.ok(lines.join('\n'));
      }
      if (sysSub === 'rollback') {
        const idx = Number(args[2]);
        if (!Number.isInteger(idx) || idx < 0) {
          return this.err('syntax error: expected rollback index 0..50');
        }
        const state = this.commitManager.getState();
        const tree = idx === 0 ? state.active : state.rollbacks[idx - 1]?.tree;
        if (!tree) return this.err(`error: rollback ${idx} is not available`);

        if (args[3] && 'compare'.startsWith(args[3])) {
          const targetIdx = args[4] !== undefined ? Number(args[4]) : 0;
          if (!Number.isInteger(targetIdx) || targetIdx < 0) {
            return this.err('syntax error: expected target rollback index 0..50');
          }
          const targetTree = targetIdx === 0 ? state.active : state.rollbacks[targetIdx - 1]?.tree;
          if (!targetTree) return this.err(`error: rollback ${targetIdx} is not available`);
          return this.ok(diffConfigs(tree, targetTree));
        }

        return this.ok(this.formatTreeForDisplay(tree, [], displayFormat));
      }
      return this.err(`unknown show system target: '${args[1] ?? ''}'`);
    }

    if (sub === 'log') {
      if (args[1] === 'messages') {
        const logs = this.commitManager.getState().syslog;
        if (logs.length === 0) return this.ok('(no log messages)');
        const host = this.getHostname();
        return this.ok(
          logs
            .map(
              (entry) =>
                `${new Date(entry.timestamp).toISOString()} ${host} ${entry.facility}[100]: ${entry.message}`,
            )
            .join('\n'),
        );
      }
      return this.err(`unknown log file: '${args[1] ?? ''}' (try 'show log messages')`);
    }

    if (sub === 'version') {
      const model = this.node.role === 'switch' ? 'ex-virtual (simulated)' : 'vmx-virtual (simulated)';
      return this.ok(
        [
          `Hostname: ${this.getHostname()}`,
          `Model: ${model}`,
          'Junos: 23.4R1-SIM (JNCIA-Junos JN0-106 Browser Lab — pure TypeScript simulation)',
        ].join('\n'),
      );
    }

    if ((sub === 'vlans' || sub === 'ethernet-switching') && this.node.role !== 'switch') {
      return this.err(`error: 'show ${sub}' is only supported on switch nodes`);
    }

    const rendered =
      this.hooks.renderOperationalShow?.(this.node.id, [sub, ...args.slice(1)]) ??
      (() => {
        const evalRes = this.hooks.getEvaluation?.();
        return evalRes
          ? renderOperationalShowCommand(evalRes, this.node.id, [sub, ...args.slice(1)])
          : undefined;
      })();
    if (rendered !== undefined) {
      return this.ok(rendered);
    }

    return this.ok(`(no evaluated runtime state for 'show ${[sub, ...args.slice(1)].join(' ')}')`);
  }

  private executeConfiguration(
    command: string,
    pipeFlags: {
      readonly displaySet: boolean;
      readonly displayFormat?: DisplayFormatMode;
      readonly compare?: { readonly rollbackIndex: number };
    },
  ): CommandResult {
    const tokens = tokenizeCommandLine(command);
    const rawVerb = tokens[0] ?? '';
    const verb = resolveUniqueKeyword(rawVerb, [
      'set',
      'delete',
      'edit',
      'show',
      'rename',
      'copy',
      'insert',
      'deactivate',
      'activate',
      'protect',
      'unprotect',
      'wildcard',
      'load',
      'annotate',
      'commit',
      'rollback',
      'up',
      'top',
      'run',
      'status',
      'exit',
      'quit',
      'help',
    ]);

    if (!verb) {
      return this.err(formatCaretError(command, rawVerb, `unknown command: '${rawVerb}'`));
    }

    if (verb === 'run') {
      if (tokens.length < 2) {
        return this.err('syntax error: run requires an operational command');
      }
      return this.executeOperational(command.replace(/^\S+\s+/, ''), pipeFlags);
    }

    if (verb === 'set') {
      const rest = tokens.slice(1);
      if (rest.length === 0) return this.err('syntax error: set requires a statement path');
      const expandedList = expandBracketPaths(rest);
      let nextCandidate = this.commitManager.getState().candidate;

      for (const singleRest of expandedList) {
        const normalized = normalizeConfigPath([...this.editPath, ...singleRest], this.node.role);
        if (!normalized.ok) {
          return this.err(formatCaretError(command, normalized.failedToken, normalized.error));
        }
        const fullPath = normalized.tokens;

        if (isPathProtected(nextCandidate, fullPath)) {
          return this.err(`warning: statement '${singleRest.join(' ')}' is protected`);
        }

        if (
          fullPath.length === 2 &&
          fullPath[0] === 'system' &&
          fullPath[1] === 'root-authentication'
        ) {
          return this.err(
            "syntax error: incomplete statement 'set system root-authentication' (specify 'plain-text-password' or 'encrypted-password')",
          );
        }

        if (isInteractivePasswordPath(fullPath) && expandedList.length === 1) {
          this.pendingPasswordPrompt = {
            targetBasePath: fullPath.slice(0, -1),
          };
          return { output: '', prompt: this.getPrompt(), didCommit: false };
        }

        nextCandidate = setConfigPath(nextCandidate, fullPath);
      }

      this.commitManager.setCandidate(nextCandidate);
      this.syncConfigOut(false);
      return this.ok('');
    }

    if (verb === 'delete') {
      const rest = tokens.slice(1);
      const rawFull = [...this.editPath, ...rest];
      if (rawFull.length === 0) {
        return this.err('syntax error: delete requires a statement path');
      }
      const expandedList = expandBracketPaths(rest);
      let nextCandidate = this.commitManager.getState().candidate;
      let anyDeleted = false;

      for (const singleRest of expandedList) {
        const merged = [...this.editPath, ...singleRest];
        const normalized = normalizeConfigPath(merged, this.node.role);
        const fullPath = normalized.ok ? normalized.tokens : merged;
        if (isPathProtected(nextCandidate, fullPath)) {
          return this.err(`warning: statement '${singleRest.join(' ')}' is protected`);
        }
        const res = deleteConfigPath(nextCandidate, fullPath);
        if (res.deleted) {
          nextCandidate = res.tree;
          anyDeleted = true;
        }
      }

      if (!anyDeleted) {
        return this.err(`warning: statement '${rest.join(' ')}' not found`);
      }
      this.commitManager.setCandidate(nextCandidate);
      this.syncConfigOut(false);
      return this.ok('');
    }

    if (verb === 'deactivate' || verb === 'activate') {
      const rest = tokens.slice(1);
      if (rest.length === 0) return this.err(`syntax error: ${verb} requires a statement path`);
      const merged = [...this.editPath, ...rest];
      const normalized = normalizeConfigPath(merged, this.node.role);
      const fullPath = normalized.ok ? normalized.tokens : merged;
      const cand = this.commitManager.getState().candidate;
      if (isPathProtected(cand, fullPath)) {
        return this.err(`warning: statement '${rest.join(' ')}' is protected`);
      }
      const res =
        verb === 'deactivate'
          ? deactivateConfigPath(cand, fullPath)
          : activateConfigPath(cand, fullPath);
      if (!res.changed) {
        return this.err(`warning: statement '${rest.join(' ')}' not found`);
      }
      this.commitManager.setCandidate(res.tree);
      this.syncConfigOut(false);
      return this.ok('');
    }

    if (verb === 'protect' || verb === 'unprotect') {
      const rest = tokens.slice(1);
      if (rest.length === 0) return this.err(`syntax error: ${verb} requires a statement path`);
      const merged = [...this.editPath, ...rest];
      const normalized = normalizeConfigPath(merged, this.node.role);
      const fullPath = normalized.ok ? normalized.tokens : merged;
      const cand = this.commitManager.getState().candidate;
      const res =
        verb === 'protect'
          ? protectConfigPath(cand, fullPath)
          : unprotectConfigPath(cand, fullPath);
      if (!res.changed) {
        return this.err(`warning: statement '${rest.join(' ')}' not found`);
      }
      this.commitManager.setCandidate(res.tree);
      this.syncConfigOut(false);
      return this.ok('');
    }

    if (verb === 'copy') {
      const toIdx = tokens.indexOf('to');
      if (toIdx < 2 || toIdx >= tokens.length - 1) {
        return this.err('syntax error: expected "copy <source-path> to <destination>"');
      }
      const rawSrc = [...this.editPath, ...tokens.slice(1, toIdx)];
      const normSrc = normalizeConfigPath(rawSrc, this.node.role);
      const srcPath = normSrc.ok ? normSrc.tokens : rawSrc;
      const srcKey = srcPath[srcPath.length - 1]!;
      const srcParent = srcPath.slice(0, -1);

      const afterTo = tokens.slice(toIdx + 1);
      const dstKey = afterTo[afterTo.length - 1]!;
      // Allow both `copy term T1 to term T2` and `copy interfaces ge-0/0/0 to ge-0/0/1`
      const dstParent =
        afterTo.length <= 2 ? srcParent : [...this.editPath, ...afterTo.slice(0, -1)];

      const res = copyConfigNode(
        this.commitManager.getState().candidate,
        srcParent,
        srcKey,
        dstParent,
        dstKey,
      );
      if (!res.copied) {
        return this.err(`error: ${res.error ?? 'copy failed'}`);
      }
      this.commitManager.setCandidate(res.tree);
      this.syncConfigOut(false);
      return this.ok('');
    }

    if (verb === 'insert') {
      const beforeIdx = tokens.indexOf('before');
      const afterIdx = tokens.indexOf('after');
      const posIdx = beforeIdx !== -1 ? beforeIdx : afterIdx;
      const position: 'before' | 'after' = beforeIdx !== -1 ? 'before' : 'after';
      if (posIdx < 2 || posIdx >= tokens.length - 1) {
        return this.err('syntax error: expected "insert <statement> before|after <target>"');
      }
      const rawMove = [...this.editPath, ...tokens.slice(1, posIdx)];
      const normMove = normalizeConfigPath(rawMove, this.node.role);
      const movePath = normMove.ok ? normMove.tokens : rawMove;
      const moveKey = movePath[movePath.length - 1]!;
      const parentPath = movePath.slice(0, -1);

      const anchorTokens = tokens.slice(posIdx + 1);
      const anchorKey = anchorTokens[anchorTokens.length - 1]!;
      const res = insertConfigNode(
        this.commitManager.getState().candidate,
        parentPath,
        moveKey,
        position,
        anchorKey,
      );
      if (!res.moved) {
        return this.err(`error: ${res.error ?? 'insert failed'}`);
      }
      this.commitManager.setCandidate(res.tree);
      this.syncConfigOut(false);
      return this.ok('');
    }

    if (verb === 'wildcard') {
      if (tokens[1] !== 'range' || (tokens[2] !== 'set' && tokens[2] !== 'delete')) {
        return this.err('syntax error: expected "wildcard range set|delete <statement>"');
      }
      const action = tokens[2];
      const expanded = expandWildcardPaths(tokens.slice(3));
      for (const pathTokens of expanded) {
        const subCmd = `${action} ${pathTokens.map((t) => (/\s/.test(t) ? `"${t}"` : t)).join(' ')}`;
        const subRes = this.executeConfiguration(subCmd, { displaySet: false });
        if (subRes.error) return subRes;
      }
      return this.ok('');
    }

    if (verb === 'load') {
      const modeToken = tokens[1] ?? '';
      if (modeToken === 'factory-default') {
        const res = this.commitManager.loadFactoryDefault();
        this.syncConfigOut(false);
        return this.ok(res.message);
      }
      const loadMode = resolveUniqueKeyword(modeToken, [
        'set',
        'merge',
        'override',
        'replace',
        'patch',
      ]) as LoadMode | undefined;
      if (!loadMode) {
        return this.err(
          'syntax error: expected "load factory-default|set|merge|override|replace|patch terminal|<filename>"',
        );
      }
      const source = tokens[2];
      if (!source || source === 'terminal') {
        this.pendingLoadMode = { mode: loadMode, lines: [] };
        return {
          output: '[Type ^D at a new line to end input]',
          prompt: '',
          didCommit: false,
        };
      }
      if (!Object.prototype.hasOwnProperty.call(this.files, source)) {
        return this.err(`error: file '${source}' not found (use 'file list' to view saved files)`);
      }
      const applied = applyLoadConfig(
        this.commitManager.getState().candidate,
        loadMode,
        this.files[source]!,
        this.node.role,
        this.editPath,
      );
      if (!applied.ok) return this.err(applied.error);
      this.commitManager.setCandidate(applied.tree);
      this.syncConfigOut(false);
      return this.ok('load complete');
    }

    if (verb === 'edit') {
      const rest = tokens.slice(1);
      if (rest.length === 0) return this.err('syntax error: edit requires a hierarchy path');
      const normalized = normalizeConfigPath([...this.editPath, ...rest], this.node.role);
      if (!normalized.ok) {
        return this.err(normalized.error);
      }
      this.editPath = [...normalized.tokens];
      return this.ok(this.getEditBanner());
    }

    if (verb === 'up') {
      const levels = tokens[1] !== undefined ? Number(tokens[1]) : 1;
      if (!Number.isInteger(levels) || levels < 1) {
        return this.err(`syntax error: invalid up count '${tokens[1] ?? ''}'`);
      }
      this.editPath = this.editPath.slice(0, Math.max(0, this.editPath.length - levels));
      return this.ok(this.getEditBanner());
    }

    if (verb === 'top') {
      this.editPath = [];
      return this.ok(this.getEditBanner());
    }

    if (verb === 'exit' || verb === 'quit') {
      if (verb === 'exit' && this.editPath.length > 0 && tokens[1] !== 'configuration-mode') {
        this.editPath = this.editPath.slice(0, -1);
        return this.ok(this.getEditBanner());
      }
      const hasUncommitted = !configsEqual(
        this.commitManager.getState().active,
        this.commitManager.getState().candidate,
      );
      if (this.configLockMode === 'private' && hasUncommitted) {
        this.commitManager.rollback(0);
        this.syncConfigOut(false);
      }
      this.commitManager.exitConfigMode(this.sessionId);
      this.mode = 'operational';
      this.editPath = [];
      if (hasUncommitted && this.configLockMode === 'private') {
        return this.ok('Uncommitted private changes discarded\nExiting configuration mode');
      }
      if (hasUncommitted) {
        return this.ok(
          'warning: uncommitted changes remain in candidate configuration (re-enter configure and commit to activate)\nExiting configuration mode',
        );
      }
      return this.ok('Exiting configuration mode');
    }

    if (verb === 'rename') {
      const toIdx = tokens.indexOf('to');
      if (toIdx < 2 || toIdx >= tokens.length - 1) {
        return this.err('syntax error: expected "rename <path> <old> to <new>"');
      }
      const beforeTo = tokens.slice(1, toIdx);
      const afterTo = tokens.slice(toIdx + 1);
      const oldKey = beforeTo[beforeTo.length - 1]!;
      const newKey = afterTo[afterTo.length - 1]!;
      const parentPath = [...this.editPath, ...beforeTo.slice(0, -1)];
      const res = renameConfigNode(this.commitManager.getState().candidate, parentPath, oldKey, newKey);
      if (!res.renamed) {
        return this.err(`error: ${res.error ?? 'rename failed'}`);
      }
      this.commitManager.setCandidate(res.tree);
      this.syncConfigOut(false);
      return this.ok('');
    }

    if (verb === 'annotate') {
      if (tokens.length < 3) {
        return this.err('syntax error: expected "annotate <statement> "<comment>""');
      }
      const comment = tokens[tokens.length - 1]!;
      const targetPath = [...this.editPath, ...tokens.slice(1, -1)];
      const res = annotateConfigPath(this.commitManager.getState().candidate, targetPath, comment);
      if (!res.annotated) {
        return this.err(`error: statement '${tokens.slice(1, -1).join(' ')}' not found`);
      }
      this.commitManager.setCandidate(res.tree);
      this.syncConfigOut(false);
      return this.ok('');
    }

    if (verb === 'show') {
      const targetPath = [...this.editPath, ...tokens.slice(1)];
      const state = this.commitManager.getState();

      if (pipeFlags.compare !== undefined) {
        const rbIdx = pipeFlags.compare.rollbackIndex;
        const baseTree = rbIdx === 0 ? state.active : state.rollbacks[rbIdx - 1]?.tree;
        if (!baseTree) {
          return this.err(`error: rollback ${rbIdx} is not available`);
        }
        return this.ok(diffConfigs(baseTree, state.candidate, targetPath));
      }

      const fmt: DisplayFormatMode =
        pipeFlags.displayFormat ?? (pipeFlags.displaySet ? 'set' : 'default');
      return this.ok(this.formatTreeForDisplay(state.candidate, targetPath, fmt));
    }

    if (verb === 'commit') {
      return this.executeCommit(tokens.slice(1));
    }

    if (verb === 'rollback') {
      const arg = tokens[1] ?? '0';
      if (arg === 'rescue') {
        const res = this.commitManager.rollbackRescue();
        this.syncConfigOut(false);
        return res.ok ? this.ok(res.message) : this.err(res.message);
      }
      const idx = Number(arg);
      const res = this.commitManager.rollback(idx);
      this.syncConfigOut(false);
      return res.ok ? this.ok(res.message) : this.err(res.message);
    }

    if (verb === 'status') {
      const dirty = !configsEqual(
        this.commitManager.getState().active,
        this.commitManager.getState().candidate,
      );
      return this.ok(
        `Users currently editing the configuration:\n  ${this.user} terminal tty0 (${this.configLockMode})${dirty ? ' [uncommitted changes]' : ''}`,
      );
    }

    if (verb === 'help') {
      return this.ok(this.getHelp(''));
    }

    return this.err(`unsupported configuration command: '${command}'`);
  }

  private executeCommit(args: readonly string[]): CommandResult {
    if (args.length === 0) {
      const res = this.commitManager.commit({ user: this.user });
      if (res.ok) this.syncConfigOut(true);
      return {
        output: res.message,
        prompt: this.getPrompt(),
        didCommit: Boolean(res.didCommit),
        ...(res.ok ? {} : { error: res.message }),
      };
    }

    const sub = resolveUniqueKeyword(args[0]!, ['check', 'confirmed', 'comment', 'and-quit', 'synchronize']);
    if (sub === 'check') {
      const res = this.commitManager.commitCheck();
      if (res.ok) this.syncConfigOut(false);
      return res.ok ? this.ok(res.message) : this.err(res.message);
    }

    if (sub === 'synchronize') {
      const res = this.commitManager.commit({ user: this.user, comment: 'commit synchronize' });
      if (res.ok) this.syncConfigOut(true);
      return {
        output: res.ok ? `re0:\n${res.message}` : res.message,
        prompt: this.getPrompt(),
        didCommit: Boolean(res.didCommit),
        ...(res.ok ? {} : { error: res.message }),
      };
    }

    if (sub === 'confirmed') {
      const mins = args[1] !== undefined ? Number(args[1]) : 10;
      const res = this.commitManager.commitConfirmed(mins, { user: this.user });
      if (res.ok) this.syncConfigOut(true);
      return {
        output: res.message,
        prompt: this.getPrompt(),
        didCommit: Boolean(res.didCommit),
        ...(res.ok ? {} : { error: res.message }),
      };
    }

    if (sub === 'comment') {
      const comment = args.slice(1).join(' ');
      if (comment.length === 0) return this.err('syntax error: commit comment requires text');
      const res = this.commitManager.commit({ user: this.user, comment });
      if (res.ok) this.syncConfigOut(true);
      return {
        output: res.message,
        prompt: this.getPrompt(),
        didCommit: Boolean(res.didCommit),
        ...(res.ok ? {} : { error: res.message }),
      };
    }

    if (sub === 'and-quit') {
      const res = this.commitManager.commit({ user: this.user });
      if (!res.ok) return this.err(res.message);
      this.syncConfigOut(true);
      this.commitManager.exitConfigMode(this.sessionId);
      this.mode = 'operational';
      this.editPath = [];
      return {
        output: `${res.message}\nExiting configuration mode`,
        prompt: this.getPrompt(),
        didCommit: true,
      };
    }

    return this.err(`unknown commit option: '${args[0]}'`);
  }

  private executeHostCommand(line: string): CommandResult {
    const tokens = tokenizeCommandLine(line);
    const cmd = tokens[0] ?? '';
    const state: HostState = this.node.hostState ?? { adminUp: true };

    if (cmd === 'help') {
      return this.ok(
        [
          'Linux-style host CLI commands:',
          '  ip addr show | add <cidr> dev eth0 | del <cidr> dev eth0',
          '  ip link show | set eth0 up|down',
          '  ip route show | add default|<cidr> via <ip> | del default|<cidr>',
          '  arp -n',
          '  ping <ip> [-c <count>]',
          '  traceroute <ip>',
          '  hostname [<name>]',
          '  clear',
        ].join('\n'),
      );
    }

    if (cmd === 'clear') {
      return this.ok('\x1bc');
    }

    if (cmd === 'hostname') {
      if (tokens[1]) {
        this.node = { ...this.node, name: tokens[1] };
        this.hooks.onHostStateChange?.(this.node.id, state, tokens[1]);
        return this.ok('');
      }
      return this.ok(this.node.name);
    }

    if (cmd === 'ip') {
      return this.executeHostIp(tokens.slice(1), state);
    }

    if (cmd === 'ifconfig') {
      return this.executeHostIp(['addr', 'show'], state);
    }

    if (cmd === 'arp') {
      const evalNode = this.hooks.getEvaluation?.()?.nodes[this.node.id];
      const arp = evalNode?.arpTable ?? [];
      if (arp.length === 0) {
        return this.ok('Address                  HWtype  HWaddress           Flags Mask            Iface\n(no entries)');
      }
      const lines = ['Address                  HWtype  HWaddress           Flags Mask            Iface'];
      for (const entry of arp) {
        lines.push(
          `${entry.ip.padEnd(24)} ether   ${entry.mac.padEnd(19)} C                     ${entry.interfaceName}`,
        );
      }
      return this.ok(lines.join('\n'));
    }

    if (cmd === 'ping') {
      let target: string | undefined;
      let count = 4;
      for (let i = 1; i < tokens.length; i += 1) {
        if (tokens[i] === '-c' && tokens[i + 1]) {
          count = Math.max(1, Math.min(20, Number(tokens[i + 1]) || 4));
          i += 1;
        } else if (!target) {
          target = tokens[i];
        }
      }
      if (!target) return this.err('Usage: ping [-c count] <destination>');
      if (this.hooks.runPing) {
        return this.ok(this.hooks.runPing(this.node.id, target, { count }));
      }
      return this.ok(`PING ${target}: no active topology evaluator attached`);
    }

    if (cmd === 'traceroute') {
      const target = tokens[1];
      if (!target) return this.err('Usage: traceroute <destination>');
      if (this.hooks.runTraceroute) {
        return this.ok(this.hooks.runTraceroute(this.node.id, target));
      }
      return this.ok(`traceroute to ${target}: no active topology evaluator attached`);
    }

    return this.err(`sh: ${cmd}: command not found (type 'help' for host commands)`);
  }

  private executeHostIp(args: readonly string[], state: HostState): CommandResult {
    const obj = args[0] ?? '';
    const action = args[1] ?? 'show';
    const adminUp = state.adminUp !== false;
    const evalIf = this.hooks.getEvaluation?.()?.nodes[this.node.id]?.interfaces['eth0'];
    const linkUp = evalIf ? evalIf.linkUp : adminUp;
    const mac = evalIf?.mac ?? state.mac ?? '02:00:00:00:00:01';

    if (obj === 'addr' || obj === 'a') {
      if (action === 'show') {
        const flags = adminUp ? (linkUp ? 'UP,LOWER_UP' : 'UP,NO-CARRIER') : 'DOWN';
        const lines = [
          `1: lo: <LOOPBACK,UP,LOWER_UP> mtu 65536 state UNKNOWN`,
          `    inet 127.0.0.1/8 scope host lo`,
          `2: eth0: <BROADCAST,MULTICAST,${flags}> mtu 1500 state ${adminUp && linkUp ? 'UP' : 'DOWN'}`,
          `    link/ether ${mac} brd ff:ff:ff:ff:ff:ff`,
        ];
        if (state.ipv4) lines.push(`    inet ${state.ipv4} scope global eth0`);
        if (state.ipv6) lines.push(`    inet6 ${state.ipv6} scope global`);
        return this.ok(lines.join('\n'));
      }

      if (action === 'add' || action === 'del') {
        const cidr = args[2];
        if (!cidr) return this.err(`Usage: ip addr ${action} <cidr> dev eth0`);
        const isV4 = isValidIpv4Cidr(cidr);
        const isV6 = isValidIpv6Cidr(cidr);
        if (!isV4 && !isV6) return this.err(`Error: invalid CIDR '${cidr}'`);

        let nextState: HostState;
        if (action === 'add') {
          nextState = isV4 ? { ...state, ipv4: cidr } : { ...state, ipv6: cidr };
        } else {
          if (isV4) {
            const { ipv4: _rm, ...rest } = state;
            void _rm;
            nextState = rest;
          } else {
            const { ipv6: _rm, ...rest } = state;
            void _rm;
            nextState = rest;
          }
        }
        this.applyHostState(nextState);
        return this.ok('');
      }
      return this.err(`Command "${action}" is unknown, try "ip addr help".`);
    }

    if (obj === 'link' || obj === 'l') {
      if (action === 'show') {
        const flags = adminUp ? (linkUp ? 'UP,LOWER_UP' : 'UP,NO-CARRIER') : 'DOWN';
        return this.ok(
          `2: eth0: <BROADCAST,MULTICAST,${flags}> mtu 1500 state ${adminUp && linkUp ? 'UP' : 'DOWN'}\n    link/ether ${mac}`,
        );
      }
      if (action === 'set') {
        const ifName = args[2];
        const dir = args[3];
        if (ifName !== 'eth0' || (dir !== 'up' && dir !== 'down')) {
          return this.err('Usage: ip link set eth0 up|down');
        }
        this.applyHostState({ ...state, adminUp: dir === 'up' });
        return this.ok('');
      }
      return this.err(`Command "${action}" is unknown.`);
    }

    if (obj === 'route' || obj === 'r') {
      if (action === 'show') {
        const lines: string[] = [];
        if (state.gateway) lines.push(`default via ${state.gateway} dev eth0`);
        if (state.ipv6Gateway) lines.push(`default via ${state.ipv6Gateway} dev eth0 (inet6)`);
        if (state.ipv4) lines.push(`${state.ipv4} dev eth0 proto kernel scope link`);
        for (const r of state.routes ?? []) {
          lines.push(`${r.destination} via ${r.via} dev ${r.dev ?? 'eth0'}`);
        }
        return this.ok(lines.length > 0 ? lines.join('\n') : '(routing table empty)');
      }

      if (action === 'add') {
        const dest = args[2];
        const viaKw = args[3];
        const viaIp = args[4];
        if (!dest || viaKw !== 'via' || !viaIp) {
          return this.err('Usage: ip route add default|<cidr> via <ip>');
        }
        if (!isValidIpv4Address(viaIp) && !isValidIpv6Address(viaIp)) {
          return this.err(`Error: invalid gateway IP '${viaIp}'`);
        }
        if (dest === 'default') {
          const nextState = isValidIpv6Address(viaIp)
            ? { ...state, ipv6Gateway: viaIp }
            : { ...state, gateway: viaIp };
          this.applyHostState(nextState);
          return this.ok('');
        }
        if (!isValidIpv4Cidr(dest) && !isValidIpv6Cidr(dest)) {
          return this.err(`Error: invalid destination prefix '${dest}'`);
        }
        const existing = (state.routes ?? []).filter((r) => r.destination !== dest);
        const nextRoute: HostRouteEntry = { destination: dest, via: viaIp, dev: 'eth0' };
        this.applyHostState({ ...state, routes: [...existing, nextRoute] });
        return this.ok('');
      }

      if (action === 'del') {
        const dest = args[2];
        if (!dest) return this.err('Usage: ip route del default|<cidr>');
        if (dest === 'default') {
          const { gateway: _g4, ipv6Gateway: _g6, ...rest } = state;
          void _g4;
          void _g6;
          this.applyHostState(rest);
          return this.ok('');
        }
        const remaining = (state.routes ?? []).filter((r) => r.destination !== dest);
        this.applyHostState({ ...state, routes: remaining });
        return this.ok('');
      }
      return this.err(`Command "${action}" is unknown.`);
    }

    return this.err(`Object "${obj}" is unknown, try "ip addr|link|route".`);
  }

  private applyHostState(nextState: HostState): void {
    this.node = { ...this.node, hostState: nextState };
    this.hooks.onHostStateChange?.(this.node.id, nextState);
  }

  private syncConfigOut(isCommit: boolean): void {
    const nextConfig = this.commitManager.getState();
    this.node = { ...this.node, config: nextConfig };
    if (isCommit) {
      this.hooks.onCommit?.(this.node.id, nextConfig);
    } else {
      this.hooks.onCandidateChange?.(this.node.id, nextConfig);
    }
  }

  private handlePendingPasswordInput(rawLine: string): CommandResult {
    const pending = this.pendingPasswordPrompt!;
    if (pending.firstEntry === undefined) {
      if (rawLine.length === 0) {
        this.pendingPasswordPrompt = null;
        return this.err('error: password cannot be empty');
      }
      this.pendingPasswordPrompt = {
        targetBasePath: pending.targetBasePath,
        firstEntry: rawLine,
      };
      return { output: '', prompt: this.getPrompt(), didCommit: false };
    }

    this.pendingPasswordPrompt = null;
    if (rawLine !== pending.firstEntry) {
      return this.err('error: Passwords do not match');
    }

    const hash = createSimulatedPasswordHash(rawLine);
    let nextCandidate = deleteConfigPath(this.commitManager.getState().candidate, [
      ...pending.targetBasePath,
      'plain-text-password',
    ]).tree;
    nextCandidate = setConfigPath(nextCandidate, [
      ...pending.targetBasePath,
      'encrypted-password',
      hash,
    ]);
    this.commitManager.setCandidate(nextCandidate);
    this.syncConfigOut(false);
    return this.ok('');
  }

  private ok(output: string): CommandResult {
    return { output, prompt: this.getPrompt(), didCommit: false };
  }

  private err(message: string): CommandResult {
    return { output: message, prompt: this.getPrompt(), didCommit: false, error: message };
  }
}
