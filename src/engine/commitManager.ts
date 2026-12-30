import { cloneConfigNode, resolveEffectiveConfig } from './configTree.ts';
import { validateConfigTree } from './configValidators.ts';
import {
  createEmptyConfigNode,
  type ConfigNode,
  type DeviceConfigState,
  type DeviceRole,
  type RollbackEntry,
  type SyslogEntry,
} from './types.ts';

export type ConfigLockMode = 'shared' | 'private' | 'exclusive';

export interface TimerAdapter {
  now(): number;
  setTimeout(callback: () => void, ms: number): ReturnType<typeof setTimeout>;
  clearTimeout(handle: ReturnType<typeof setTimeout>): void;
}

export interface CommitManagerOptions {
  readonly timer?: TimerAdapter;
  readonly onAutoRollback?: (state: DeviceConfigState) => void;
  readonly maxRollbacks?: number;
}

export interface CommitActionResult {
  readonly ok: boolean;
  readonly message: string;
  readonly errors?: readonly string[];
  readonly didCommit?: boolean;
}

const DEFAULT_TIMER: TimerAdapter = {
  now: () => Date.now(),
  setTimeout: (cb, ms) => setTimeout(cb, ms),
  clearTimeout: (handle) => clearTimeout(handle),
};

const MAX_SYSLOG_ENTRIES = 200;

export class CommitManager {
  private readonly role: DeviceRole;
  private state: DeviceConfigState;
  private readonly timer: TimerAdapter;
  private readonly onAutoRollback?: (state: DeviceConfigState) => void;
  private readonly maxRollbacks: number;
  private confirmedTimerHandle?: ReturnType<typeof setTimeout>;

  private exclusiveOwner?: string;
  private readonly sharedSessions = new Set<string>();
  private readonly privateSessions = new Set<string>();

  constructor(role: DeviceRole, initialState: DeviceConfigState, options: CommitManagerOptions = {}) {
    this.role = role;
    this.state = initialState;
    this.timer = options.timer ?? DEFAULT_TIMER;
    this.onAutoRollback = options.onAutoRollback;
    this.maxRollbacks = options.maxRollbacks ?? 50;
  }

  getState(): DeviceConfigState {
    return this.state;
  }

  replaceState(nextState: DeviceConfigState): void {
    this.clearConfirmedTimer();
    this.state = nextState;
  }

  setCandidate(candidate: ConfigNode): void {
    this.state = {
      ...this.state,
      candidate,
    };
  }

  appendSyslog(
    facility: string,
    severity: SyslogEntry['severity'],
    message: string,
  ): void {
    const entry: SyslogEntry = {
      timestamp: this.timer.now(),
      facility,
      severity,
      message,
    };
    const nextLog = [...this.state.syslog, entry].slice(-MAX_SYSLOG_ENTRIES);
    this.state = {
      ...this.state,
      syslog: nextLog,
    };
  }

  enterConfigMode(sessionId: string, mode: ConfigLockMode): CommitActionResult {
    if (this.exclusiveOwner && this.exclusiveOwner !== sessionId) {
      return {
        ok: false,
        message: `error: configuration database locked by exclusive session (${this.exclusiveOwner})`,
      };
    }

    if (mode === 'exclusive') {
      const otherActive =
        [...this.sharedSessions].some((s) => s !== sessionId) ||
        [...this.privateSessions].some((s) => s !== sessionId);
      if (otherActive) {
        return {
          ok: false,
          message: 'error: configuration database is currently in use by another session',
        };
      }
      this.exclusiveOwner = sessionId;
      this.sharedSessions.delete(sessionId);
      this.privateSessions.delete(sessionId);
      return {
        ok: true,
        message: 'Entering configuration mode\nwarning: uncommitted changes will be discarded on exit',
      };
    }

    if (mode === 'private') {
      this.privateSessions.add(sessionId);
      this.sharedSessions.delete(sessionId);
      return {
        ok: true,
        message: 'Entering configuration mode private',
      };
    }

    this.sharedSessions.add(sessionId);
    this.privateSessions.delete(sessionId);
    return {
      ok: true,
      message: 'Entering configuration mode',
    };
  }

  exitConfigMode(sessionId: string): void {
    if (this.exclusiveOwner === sessionId) {
      this.exclusiveOwner = undefined;
    }
    this.sharedSessions.delete(sessionId);
    this.privateSessions.delete(sessionId);
  }

  commitCheck(): CommitActionResult {
    const errors = validateConfigTree(resolveEffectiveConfig(this.state.candidate), this.role);
    if (errors.length > 0) {
      return {
        ok: false,
        message: [...errors, 'error: configuration check-out failed'].join('\n'),
        errors,
        didCommit: false,
      };
    }
    // Authentic Junos OS behavior: `commit check` also confirms a pending `commit confirmed`
    if (this.state.confirmedPending) {
      this.clearConfirmedTimer();
      const { confirmedPending: _cleared, ...restState } = this.state;
      void _cleared;
      this.state = restState;
      this.appendSyslog(
        'mgd',
        'notice',
        'UI_COMMIT_CONFIRMED: Pending commit confirmed cancelled via commit check',
      );
      return {
        ok: true,
        message: 'commit confirmed has been confirmed\nconfiguration check succeeds',
        didCommit: false,
      };
    }
    return {
      ok: true,
      message: 'configuration check succeeds',
      didCommit: false,
    };
  }

  loadFactoryDefault(): CommitActionResult {
    this.state = {
      ...this.state,
      candidate: createEmptyConfigNode(),
    };
    return {
      ok: true,
      message: "warning: you have uncommitted changes that will be lost if you don't commit\nload complete",
    };
  }

  zeroize(): CommitActionResult {
    this.clearConfirmedTimer();
    const empty = createEmptyConfigNode();
    this.state = {
      active: empty,
      candidate: cloneConfigNode(empty),
      rollbacks: [],
      syslog: [
        {
          timestamp: this.timer.now(),
          facility: 'mgd',
          severity: 'warning',
          message: 'UI_SYSTEM_ZEROIZE: System configuration reset to factory defaults',
        },
      ],
    };
    return {
      ok: true,
      message: 'System zeroize complete — all configurations and rollbacks cleared.',
      didCommit: true,
    };
  }

  commit(meta: { readonly user?: string; readonly comment?: string } = {}): CommitActionResult {
    const check = this.commitCheck();
    if (!check.ok) return check;

    const user = meta.user ?? 'lab';
    const wasConfirmedPending = Boolean(this.state.confirmedPending);
    this.clearConfirmedTimer();

    const priorActive = cloneConfigNode(this.state.active);
    const nextActive = cloneConfigNode(this.state.candidate);
    const nextRollbacks = this.pushRollback(priorActive, user, meta.comment);

    const { confirmedPending: _cleared, ...restState } = this.state;
    void _cleared;

    this.state = {
      ...restState,
      active: nextActive,
      candidate: cloneConfigNode(nextActive),
      rollbacks: nextRollbacks,
    };

    this.appendSyslog(
      'mgd',
      'notice',
      `UI_COMMIT: User '${user}' requested 'commit' operation${meta.comment ? ` (comment: ${meta.comment})` : ''} — commit complete`,
    );

    const msg = wasConfirmedPending
      ? 'commit confirmed has been confirmed\ncommit complete'
      : 'commit complete';

    return {
      ok: true,
      message: msg,
      didCommit: true,
    };
  }

  commitConfirmed(
    minutes = 10,
    meta: { readonly user?: string; readonly comment?: string } = {},
  ): CommitActionResult {
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 65535) {
      return {
        ok: false,
        message: `error: invalid confirm timeout '${minutes}' (must be integer minutes 1..65535)`,
        didCommit: false,
      };
    }

    const check = this.commitCheck();
    if (!check.ok) return check;

    const user = meta.user ?? 'lab';
    this.clearConfirmedTimer();

    const rollbackTree = cloneConfigNode(this.state.active);
    const nextActive = cloneConfigNode(this.state.candidate);
    const nextRollbacks = this.pushRollback(rollbackTree, user, meta.comment ?? 'commit confirmed');
    const timeoutMs = minutes * 60_000;
    const expiresAt = this.timer.now() + timeoutMs;

    this.state = {
      ...this.state,
      active: nextActive,
      candidate: cloneConfigNode(nextActive),
      rollbacks: nextRollbacks,
      confirmedPending: {
        expiresAt,
        rollbackTree,
        minutes,
      },
    };

    this.appendSyslog(
      'mgd',
      'warning',
      `UI_COMMIT_CONFIRMED: User '${user}' committed with ${minutes} minute confirmation timeout`,
    );

    this.confirmedTimerHandle = this.timer.setTimeout(() => {
      this.executeAutoRollback();
    }, timeoutMs);

    return {
      ok: true,
      message: `commit confirmed will be automatically rolled back in ${minutes} minutes unless confirmed\ncommit complete`,
      didCommit: true,
    };
  }

  rollback(index: number): CommitActionResult {
    if (!Number.isInteger(index) || index < 0 || index > 50) {
      return {
        ok: false,
        message: `error: rollback index must be an integer between 0 and 50`,
      };
    }

    if (index === 0) {
      this.state = {
        ...this.state,
        candidate: cloneConfigNode(this.state.active),
      };
      return {
        ok: true,
        message: 'load complete',
      };
    }

    const entry = this.state.rollbacks[index - 1];
    if (!entry) {
      return {
        ok: false,
        message: `error: rollback ${index} is not available (available: 0..${this.state.rollbacks.length})`,
      };
    }

    this.state = {
      ...this.state,
      candidate: cloneConfigNode(entry.tree),
    };
    return {
      ok: true,
      message: 'load complete',
    };
  }

  saveRescue(): CommitActionResult {
    this.state = {
      ...this.state,
      rescue: cloneConfigNode(this.state.active),
    };
    this.appendSyslog('mgd', 'notice', 'UI_RESCUE_SAVE: Saved active configuration as rescue configuration');
    return {
      ok: true,
      message: 'Rescue configuration saved',
    };
  }

  deleteRescue(): CommitActionResult {
    if (!this.state.rescue) {
      return {
        ok: false,
        message: 'error: rescue configuration does not exist',
      };
    }
    const { rescue: _removed, ...rest } = this.state;
    void _removed;
    this.state = rest;
    this.appendSyslog('mgd', 'notice', 'UI_RESCUE_DELETE: Deleted rescue configuration');
    return {
      ok: true,
      message: 'Rescue configuration deleted',
    };
  }

  rollbackRescue(): CommitActionResult {
    if (!this.state.rescue) {
      return {
        ok: false,
        message: 'error: rescue configuration does not exist',
      };
    }
    this.state = {
      ...this.state,
      candidate: cloneConfigNode(this.state.rescue),
    };
    return {
      ok: true,
      message: 'load complete',
    };
  }

  dispose(): void {
    this.clearConfirmedTimer();
  }

  private pushRollback(tree: ConfigNode, user: string, comment?: string): RollbackEntry[] {
    const newEntry: RollbackEntry = {
      index: 1,
      timestamp: this.timer.now(),
      user,
      ...(comment !== undefined ? { comment } : {}),
      tree,
    };
    return [newEntry, ...this.state.rollbacks]
      .slice(0, this.maxRollbacks)
      .map((entry, idx) => ({
        ...entry,
        index: idx + 1,
      }));
  }

  private executeAutoRollback(): void {
    this.confirmedTimerHandle = undefined;
    const pending = this.state.confirmedPending;
    if (!pending) return;

    const restored = cloneConfigNode(pending.rollbackTree);
    const { confirmedPending: _cleared, ...rest } = this.state;
    void _cleared;

    this.state = {
      ...rest,
      active: restored,
      candidate: cloneConfigNode(restored),
    };

    this.appendSyslog(
      'mgd',
      'warning',
      'UI_COMMIT_CONFIRMED_ROLLBACK: Commit was not confirmed; automatic rollback complete',
    );

    this.onAutoRollback?.(this.state);
  }

  private clearConfirmedTimer(): void {
    if (this.confirmedTimerHandle !== undefined) {
      this.timer.clearTimeout(this.confirmedTimerHandle);
      this.confirmedTimerHandle = undefined;
    }
  }
}
