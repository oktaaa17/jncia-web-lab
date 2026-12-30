import type { CLISession } from '../engine/cliSession.ts';
import type { TimerAdapter } from '../engine/commitManager.ts';
import { evaluateTopology } from '../engine/evaluator.ts';
import { formatPingOutput, formatTracerouteOutput, tracePacket } from '../engine/packetTracer.ts';
import { createForwardingTableRouteFilter, incrementFirewallCounter } from '../engine/policyEngine.ts';
import { validateLabDocument } from '../engine/topologyValidation.ts';
import {
  createEmptyDeviceConfig,
  getDefaultInterfaces,
  type DeviceConfigState,
  type DeviceNode,
  type DeviceRole,
  type EvaluationResult,
  type FirewallCounter,
  type HostState,
  type LabDocument,
  type LinkEdge,
  type LinkEndpoint,
  type Position,
  type TraceResult,
} from '../engine/types.ts';
import {
  getLoadedCliSessionCtor,
  loadCliSessionCtor,
  type CLISessionConstructor,
} from './cliLoader.ts';
import {
  exportLabToJson,
  importLabFromJson,
  loadLabFromStorage,
  saveLabToStorage,
  type JsonImportResult,
  type StorageLike,
} from './persistence.ts';

export interface DeletedNodeSnapshot {
  readonly node: DeviceNode;
  readonly links: readonly LinkEdge[];
}

export interface LabStoreSnapshot {
  readonly document: LabDocument;
  readonly evaluation: EvaluationResult;
  readonly selectedNodeId: string | null;
  readonly openTerminalIds: readonly string[];
  readonly activeTerminalId: string | null;
  readonly storageWarning: string | null;
  readonly lastTrace: TraceResult | null;
  readonly revision: number;
}

export interface LabStoreOptions {
  readonly storage?: StorageLike;
  readonly initialDocument?: LabDocument;
  readonly timer?: TimerAdapter;
  readonly skipStorageLoad?: boolean;
  readonly sessionCtor?: CLISessionConstructor;
  readonly candidatePersistDebounceMs?: number;
}

const DEFAULT_CANDIDATE_DEBOUNCE_MS = 250;

export function createDefaultLabDocument(): LabDocument {
  return {
    schemaVersion: 1,
    id: 'scratch-lab',
    name: 'Untitled JNCIA Lab',
    nodes: [],
    links: [],
  };
}

export class LabStoreCore {
  private readonly storage?: StorageLike;
  private readonly timer?: TimerAdapter;
  private readonly routePolicyFilter = createForwardingTableRouteFilter();
  private readonly sessions = new Map<string, CLISession>();
  private readonly listeners = new Set<() => void>();
  private readonly candidateDebounceMs: number;
  private sessionCtor: CLISessionConstructor | null;
  private countersByNode: Record<string, readonly FirewallCounter[]> = {};
  private persistDebounceHandle: ReturnType<typeof setTimeout> | undefined;
  private hasPendingPersist = false;
  private disposed = false;

  private snapshot: LabStoreSnapshot;

  constructor(options: LabStoreOptions = {}) {
    this.storage = options.storage;
    this.timer = options.timer;
    this.sessionCtor = options.sessionCtor ?? getLoadedCliSessionCtor();
    this.candidateDebounceMs = options.candidatePersistDebounceMs ?? DEFAULT_CANDIDATE_DEBOUNCE_MS;

    let doc: LabDocument = options.initialDocument ?? createDefaultLabDocument();
    let storageWarning: string | null = null;

    if (!options.skipStorageLoad && !options.initialDocument) {
      const loaded = loadLabFromStorage(this.storage);
      if (loaded.ok) {
        doc = loaded.document;
      } else if (loaded.reason === 'corrupt' && loaded.warning) {
        storageWarning = loaded.warning;
      }
    }

    const evaluation = this.runEvaluate(doc);
    this.snapshot = {
      document: doc,
      evaluation,
      selectedNodeId: doc.nodes[0]?.id ?? null,
      openTerminalIds: [],
      activeTerminalId: null,
      storageWarning,
      lastTrace: null,
      revision: 1,
    };
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): LabStoreSnapshot => this.snapshot;

  getActiveSessionCount(): number {
    return this.sessions.size;
  }

  dismissStorageWarning(): void {
    if (!this.snapshot.storageWarning) return;
    this.updateSnapshot({ storageWarning: null });
  }

  getSession(nodeId: string): CLISession | undefined {
    const existing = this.sessions.get(nodeId);
    if (existing) return existing;
    const node = this.snapshot.document.nodes.find((n) => n.id === nodeId);
    if (!node) return undefined;
    if (!this.sessionCtor) {
      this.sessionCtor = getLoadedCliSessionCtor();
    }
    if (!this.sessionCtor) {
      this.triggerLazyCliLoad();
      return undefined;
    }
    return this.ensureSession(node, this.sessionCtor);
  }

  selectNode(nodeId: string | null): void {
    if (this.snapshot.selectedNodeId === nodeId) return;
    this.updateSnapshot({ selectedNodeId: nodeId });
  }

  openTerminal(nodeId: string): void {
    const node = this.snapshot.document.nodes.find((n) => n.id === nodeId);
    if (!node) return;
    if (!this.sessionCtor) {
      this.sessionCtor = getLoadedCliSessionCtor();
    }
    if (this.sessionCtor) {
      this.ensureSession(node, this.sessionCtor);
    } else {
      this.triggerLazyCliLoad();
    }
    const openTerminalIds = this.snapshot.openTerminalIds.includes(nodeId)
      ? this.snapshot.openTerminalIds
      : [...this.snapshot.openTerminalIds, nodeId];
    this.updateSnapshot({
      selectedNodeId: nodeId,
      openTerminalIds,
      activeTerminalId: nodeId,
    });
  }

  closeTerminal(nodeId: string): void {
    const nextOpen = this.snapshot.openTerminalIds.filter((id) => id !== nodeId);
    const nextActive =
      this.snapshot.activeTerminalId === nodeId
        ? (nextOpen[nextOpen.length - 1] ?? null)
        : this.snapshot.activeTerminalId;
    this.updateSnapshot({
      openTerminalIds: nextOpen,
      activeTerminalId: nextActive,
    });
  }

  setActiveTerminal(nodeId: string): void {
    if (!this.snapshot.openTerminalIds.includes(nodeId)) return;
    this.updateSnapshot({ activeTerminalId: nodeId, selectedNodeId: nodeId });
  }

  addNode(role: DeviceRole, position?: Position): DeviceNode {
    const doc = this.snapshot.document;
    const prefix = role === 'router' ? 'R' : role === 'switch' ? 'SW' : 'PC';
    let num = 1;
    const existingNames = new Set(doc.nodes.map((n) => n.name));
    const existingIds = new Set(doc.nodes.map((n) => n.id));
    while (existingNames.has(`${prefix}${num}`) || existingIds.has(`${prefix.toLowerCase()}${num}`)) {
      num += 1;
    }

    const name = `${prefix}${num}`;
    const id = `${prefix.toLowerCase()}${num}`;
    const pos = position ?? {
      x: 120 + (doc.nodes.length % 5) * 160,
      y: 120 + Math.floor(doc.nodes.length / 5) * 140,
    };

    const newNode: DeviceNode = {
      id,
      role,
      name,
      position: pos,
      interfaces: getDefaultInterfaces(role),
      config: createEmptyDeviceConfig(),
      ...(role === 'host' ? { hostState: { adminUp: true } } : {}),
    };

    const nextDoc: LabDocument = {
      ...doc,
      nodes: [...doc.nodes, newNode],
    };

    this.commitDocumentChange(nextDoc, { selectedNodeId: newNode.id });
    return newNode;
  }

  moveNode(nodeId: string, position: Position): void {
    const doc = this.snapshot.document;
    const nextDoc: LabDocument = {
      ...doc,
      nodes: doc.nodes.map((n) => (n.id === nodeId ? { ...n, position } : n)),
    };
    this.updateSnapshot({ document: nextDoc }, 'immediate');
  }

  renameLab(nextName: string): void {
    const trimmed = nextName.trim();
    if (trimmed.length === 0) return;
    const doc = this.snapshot.document;
    if (doc.name === trimmed) return;
    const nextDoc: LabDocument = {
      ...doc,
      name: trimmed,
    };
    this.updateSnapshot({ document: nextDoc }, 'immediate');
  }

  renameNode(nodeId: string, nextName: string): void {
    const trimmed = nextName.trim();
    if (trimmed.length === 0) return;
    const doc = this.snapshot.document;
    const nextDoc: LabDocument = {
      ...doc,
      nodes: doc.nodes.map((n) => (n.id === nodeId ? { ...n, name: trimmed } : n)),
    };
    const updatedNode = nextDoc.nodes.find((n) => n.id === nodeId);
    if (updatedNode) {
      this.sessions.get(nodeId)?.syncNode(updatedNode);
    }
    this.commitDocumentChange(nextDoc);
  }

  deleteNode(nodeId: string): DeletedNodeSnapshot | null {
    const doc = this.snapshot.document;
    const removedNode = doc.nodes.find((n) => n.id === nodeId);
    if (!removedNode) return null;

    const removedLinks = doc.links.filter(
      (l) => l.a.nodeId === nodeId || l.b.nodeId === nodeId,
    );

    const session = this.sessions.get(nodeId);
    if (session) {
      session.dispose();
      this.sessions.delete(nodeId);
    }
    delete this.countersByNode[nodeId];

    const nextDoc: LabDocument = {
      ...doc,
      nodes: doc.nodes.filter((n) => n.id !== nodeId),
      links: doc.links.filter((l) => l.a.nodeId !== nodeId && l.b.nodeId !== nodeId),
    };

    const openTerminalIds = this.snapshot.openTerminalIds.filter((id) => id !== nodeId);
    const activeTerminalId =
      this.snapshot.activeTerminalId === nodeId
        ? (openTerminalIds[openTerminalIds.length - 1] ?? null)
        : this.snapshot.activeTerminalId;
    const selectedNodeId =
      this.snapshot.selectedNodeId === nodeId ? null : this.snapshot.selectedNodeId;

    this.commitDocumentChange(nextDoc, {
      openTerminalIds,
      activeTerminalId,
      selectedNodeId,
    });

    return { node: removedNode, links: removedLinks };
  }

  restoreDeletedNode(deleted: DeletedNodeSnapshot): boolean {
    const doc = this.snapshot.document;
    if (doc.nodes.some((n) => n.id === deleted.node.id)) {
      return false;
    }

    const nodeIds = new Set(doc.nodes.map((n) => n.id));
    nodeIds.add(deleted.node.id);

    const occupiedEndpoints = new Set<string>();
    for (const l of doc.links) {
      occupiedEndpoints.add(`${l.a.nodeId}:${l.a.ifName}`);
      occupiedEndpoints.add(`${l.b.nodeId}:${l.b.ifName}`);
    }

    const restorableLinks: LinkEdge[] = [];
    for (const link of deleted.links) {
      if (!nodeIds.has(link.a.nodeId) || !nodeIds.has(link.b.nodeId)) continue;
      const keyA = `${link.a.nodeId}:${link.a.ifName}`;
      const keyB = `${link.b.nodeId}:${link.b.ifName}`;
      if (occupiedEndpoints.has(keyA) || occupiedEndpoints.has(keyB)) continue;
      occupiedEndpoints.add(keyA);
      occupiedEndpoints.add(keyB);
      restorableLinks.push(link);
    }

    const nextDoc: LabDocument = {
      ...doc,
      nodes: [...doc.nodes, deleted.node],
      links: [...doc.links, ...restorableLinks],
    };

    this.commitDocumentChange(nextDoc, { selectedNodeId: deleted.node.id });
    return true;
  }

  addLink(
    a: LinkEndpoint,
    b: LinkEndpoint,
  ): { readonly ok: true; readonly link: LinkEdge } | { readonly ok: false; readonly error: string } {
    if (a.nodeId === b.nodeId && a.ifName === b.ifName) {
      return { ok: false, error: 'Cannot wire an interface to itself.' };
    }
    if (a.nodeId === b.nodeId) {
      return { ok: false, error: 'Cannot link two ports on the same device.' };
    }
    const doc = this.snapshot.document;
    const nodeA = doc.nodes.find((n) => n.id === a.nodeId);
    const nodeB = doc.nodes.find((n) => n.id === b.nodeId);
    if (!nodeA || !nodeB) {
      return { ok: false, error: 'Selected endpoint device does not exist.' };
    }
    if (!nodeA.interfaces.includes(a.ifName) || !nodeB.interfaces.includes(b.ifName)) {
      return { ok: false, error: 'Selected interface does not exist.' };
    }
    if (a.ifName === 'lo0' || a.ifName === 'irb' || b.ifName === 'lo0' || b.ifName === 'irb') {
      return { ok: false, error: 'Logical interfaces (lo0/irb) cannot be physically cabled.' };
    }

    const endpointKey = (ep: LinkEndpoint) => `${ep.nodeId}:${ep.ifName}`;
    const alreadyWired = doc.links.some(
      (l) =>
        endpointKey(l.a) === endpointKey(a) ||
        endpointKey(l.b) === endpointKey(a) ||
        endpointKey(l.a) === endpointKey(b) ||
        endpointKey(l.b) === endpointKey(b),
    );
    if (alreadyWired) {
      return { ok: false, error: 'One of those interfaces is already connected to another link.' };
    }

    const link: LinkEdge = {
      id: `link-${Date.now()}-${doc.links.length + 1}`,
      a,
      b,
    };

    const nextDoc: LabDocument = {
      ...doc,
      links: [...doc.links, link],
    };

    this.commitDocumentChange(nextDoc);
    return { ok: true, link };
  }

  deleteLink(linkId: string): void {
    const doc = this.snapshot.document;
    const nextDoc: LabDocument = {
      ...doc,
      links: doc.links.filter((l) => l.id !== linkId),
    };
    this.commitDocumentChange(nextDoc);
  }

  runQuickPing(fromNodeId: string, destinationIp: string): TraceResult {
    return this.executePingTrace(fromNodeId, destinationIp, 4);
  }

  clearLastTrace(): void {
    if (this.snapshot.lastTrace === null) return;
    this.updateSnapshot({ lastTrace: null });
  }

  loadDocument(doc: LabDocument): void {
    const validated = validateLabDocument(doc);
    if (!validated.valid) {
      throw new Error(`Invalid LabDocument: ${validated.errors.join('; ')}`);
    }
    this.cancelPendingPersist();
    this.disposeSessions();
    this.countersByNode = {};
    const validDoc = validated.document;

    const evaluation = this.runEvaluate(validDoc);
    this.updateSnapshot(
      {
        document: validDoc,
        evaluation,
        selectedNodeId: validDoc.nodes[0]?.id ?? null,
        openTerminalIds: [],
        activeTerminalId: null,
        storageWarning: null,
        lastTrace: null,
      },
      'immediate',
    );
  }

  resetWorkspace(defaultDoc: LabDocument = createDefaultLabDocument()): void {
    this.loadDocument(defaultDoc);
  }

  exportJson(): string {
    return exportLabToJson(this.snapshot.document);
  }

  importJson(rawJson: string): JsonImportResult {
    const res = importLabFromJson(rawJson);
    if (res.ok) {
      this.loadDocument(res.document);
    }
    return res;
  }

  flushPendingPersistence(): void {
    if (!this.hasPendingPersist) return;
    this.cancelPendingPersist();
    saveLabToStorage(this.snapshot.document, this.storage);
  }

  dispose(): void {
    this.disposed = true;
    this.flushPendingPersistence();
    this.disposeSessions();
    this.listeners.clear();
  }

  private triggerLazyCliLoad(): void {
    void loadCliSessionCtor().then((ctor) => {
      if (this.disposed) return;
      this.sessionCtor = ctor;
      for (const id of this.snapshot.openTerminalIds) {
        const node = this.snapshot.document.nodes.find((n) => n.id === id);
        if (node) this.ensureSession(node, ctor);
      }
      this.updateSnapshot({});
    });
  }

  private cancelPendingPersist(): void {
    if (this.persistDebounceHandle !== undefined) {
      if (this.timer) {
        this.timer.clearTimeout(this.persistDebounceHandle);
      } else {
        clearTimeout(this.persistDebounceHandle);
      }
      this.persistDebounceHandle = undefined;
    }
    this.hasPendingPersist = false;
  }

  private scheduleDebouncedPersist(): void {
    this.cancelPendingPersist();
    this.hasPendingPersist = true;
    const runSave = () => {
      this.persistDebounceHandle = undefined;
      if (!this.hasPendingPersist || this.disposed) return;
      this.hasPendingPersist = false;
      saveLabToStorage(this.snapshot.document, this.storage);
    };
    this.persistDebounceHandle = this.timer
      ? this.timer.setTimeout(runSave, this.candidateDebounceMs)
      : setTimeout(runSave, this.candidateDebounceMs);
  }

  private disposeSessions(): void {
    for (const session of this.sessions.values()) {
      session.dispose();
    }
    this.sessions.clear();
  }

  private ensureSession(node: DeviceNode, Ctor: CLISessionConstructor): CLISession {
    const existing = this.sessions.get(node.id);
    if (existing) return existing;

    const session = new Ctor(node, {
      ...(this.timer ? { timer: this.timer } : {}),
      getEvaluation: () => this.snapshot.evaluation,
      onCommit: (nodeId, nextConfig) => this.handleNodeConfigUpdate(nodeId, nextConfig, true),
      onCandidateChange: (nodeId, nextConfig) => this.handleNodeConfigUpdate(nodeId, nextConfig, false),
      onHostStateChange: (nodeId, nextHostState, nextName) =>
        this.handleHostUpdate(nodeId, nextHostState, nextName),
      onFilesChange: (nodeId, files) => this.handleFilesUpdate(nodeId, files),
      runPing: (nodeId, destinationIp, opts) =>
        this.handleRunPing(nodeId, destinationIp, opts?.count ?? 4, opts),
      runTraceroute: (nodeId, destinationIp, opts) =>
        this.handleRunTraceroute(nodeId, destinationIp, opts),
      clearFirewallCounters: (nodeId) => this.handleClearFirewallCounters(nodeId),
    });

    this.sessions.set(node.id, session);
    return session;
  }

  private handleNodeConfigUpdate(
    nodeId: string,
    nextConfig: DeviceConfigState,
    reevaluate: boolean,
  ): void {
    const doc = this.snapshot.document;
    const nextDoc: LabDocument = {
      ...doc,
      nodes: doc.nodes.map((n) => (n.id === nodeId ? { ...n, config: nextConfig } : n)),
    };
    if (reevaluate) {
      this.commitDocumentChange(nextDoc);
    } else {
      this.updateSnapshot({ document: nextDoc }, 'debounced');
    }
  }

  private handleFilesUpdate(nodeId: string, files: Readonly<Record<string, string>>): void {
    const doc = this.snapshot.document;
    const nextDoc: LabDocument = {
      ...doc,
      nodes: doc.nodes.map((n) => (n.id === nodeId ? { ...n, files } : n)),
    };
    this.updateSnapshot({ document: nextDoc }, 'debounced');
  }

  private handleHostUpdate(nodeId: string, nextHostState: HostState, nextName?: string): void {
    const doc = this.snapshot.document;
    const nextDoc: LabDocument = {
      ...doc,
      nodes: doc.nodes.map((n) =>
        n.id === nodeId
          ? {
              ...n,
              hostState: nextHostState,
              ...(nextName ? { name: nextName } : {}),
            }
          : n,
      ),
    };
    this.commitDocumentChange(nextDoc);
  }

  private handleRunPing(
    nodeId: string,
    destinationIp: string,
    count: number,
    opts?: {
      readonly sourceIp?: string;
      readonly size?: number;
      readonly ttl?: number;
      readonly doNotFragment?: boolean;
      readonly routingInstance?: string;
    },
  ): string {
    const sourceNode = this.snapshot.document.nodes.find((n) => n.id === nodeId);
    const style = sourceNode?.role === 'host' ? 'linux' : 'junos';
    const trace = this.executePingTrace(nodeId, destinationIp, count, opts);
    return formatPingOutput(trace, count, style);
  }

  private executePingTrace(
    nodeId: string,
    destinationIp: string,
    count: number,
    opts?: {
      readonly sourceIp?: string;
      readonly size?: number;
      readonly ttl?: number;
      readonly doNotFragment?: boolean;
      readonly routingInstance?: string;
    },
  ): TraceResult {
    let countersChanged = false;

    const trace = tracePacket(
      this.snapshot.document,
      this.snapshot.evaluation,
      {
        sourceNodeId: nodeId,
        destinationIp,
        ...(opts?.sourceIp ? { sourceIp: opts.sourceIp } : {}),
        ...(opts?.size !== undefined ? { packetSizeBytes: opts.size } : {}),
        ...(opts?.ttl !== undefined ? { initialTtl: opts.ttl } : {}),
        ...(opts?.doNotFragment ? { doNotFragment: true } : {}),
        ...(opts?.routingInstance ? { routingInstance: opts.routingInstance } : {}),
        protocol: 'icmp',
        checkReturnPath: true,
      },
      {
        onFirewallHit: (hit) => {
          if (hit.counterName) {
            const current =
              this.countersByNode[hit.nodeId] ??
              this.snapshot.evaluation.nodes[hit.nodeId]?.firewallCounters ??
              [];
            this.countersByNode[hit.nodeId] = incrementFirewallCounter(
              current,
              hit.family,
              hit.filterName,
              hit.counterName,
              count,
              84,
            );
            countersChanged = true;
          }
          if (hit.logged) {
            const targetSession = this.sessions.get(hit.nodeId);
            if (targetSession) {
              targetSession
                .getCommitManager()
                .appendSyslog(
                  'pfe',
                  'info',
                  `FW_LOG: filter=${hit.filterName} term=${hit.termName ?? 'default'} action=${hit.action} proto=${hit.protocol} ${hit.sourceIp} -> ${hit.destinationIp}`,
                );
              this.handleNodeConfigUpdate(
                hit.nodeId,
                targetSession.getConfigState(),
                false,
              );
            }
          }
        },
      },
    );

    if (countersChanged) {
      const nextEval = this.runEvaluate(this.snapshot.document);
      this.updateSnapshot({ evaluation: nextEval, lastTrace: trace });
    } else {
      this.updateSnapshot({ lastTrace: trace });
    }

    return trace;
  }

  private handleRunTraceroute(
    nodeId: string,
    destinationIp: string,
    opts?: { readonly sourceIp?: string; readonly routingInstance?: string },
  ): string {
    const sourceNode = this.snapshot.document.nodes.find((n) => n.id === nodeId);
    const style = sourceNode?.role === 'host' ? 'linux' : 'junos';
    const trace = tracePacket(this.snapshot.document, this.snapshot.evaluation, {
      sourceNodeId: nodeId,
      destinationIp,
      ...(opts?.sourceIp ? { sourceIp: opts.sourceIp } : {}),
      ...(opts?.routingInstance ? { routingInstance: opts.routingInstance } : {}),
      protocol: 'icmp',
      checkReturnPath: false,
    });
    this.updateSnapshot({ lastTrace: trace });
    return formatTracerouteOutput(trace, style);
  }

  private handleClearFirewallCounters(nodeId: string): void {
    const existing = this.snapshot.evaluation.nodes[nodeId]?.firewallCounters ?? [];
    this.countersByNode[nodeId] = existing.map((c) => ({ ...c, packets: 0, bytes: 0 }));
    const nextEval = this.runEvaluate(this.snapshot.document);
    this.updateSnapshot({ evaluation: nextEval });
  }

  private runEvaluate(doc: LabDocument): EvaluationResult {
    return evaluateTopology(doc, {
      ...(this.timer ? { now: this.timer.now() } : {}),
      previousCounters: this.countersByNode,
      routePolicyFilter: this.routePolicyFilter,
    });
  }

  private commitDocumentChange(
    nextDoc: LabDocument,
    extra: Partial<Omit<LabStoreSnapshot, 'document' | 'evaluation' | 'revision'>> = {},
  ): void {
    const evaluation = this.runEvaluate(nextDoc);
    this.updateSnapshot(
      {
        ...extra,
        document: nextDoc,
        evaluation,
      },
      'immediate',
    );
  }

  private updateSnapshot(
    patch: Partial<Omit<LabStoreSnapshot, 'revision'>>,
    persistMode: 'none' | 'immediate' | 'debounced' = 'none',
  ): void {
    this.snapshot = {
      ...this.snapshot,
      ...patch,
      revision: this.snapshot.revision + 1,
    };
    if (persistMode === 'immediate') {
      this.cancelPendingPersist();
      saveLabToStorage(this.snapshot.document, this.storage);
    } else if (persistMode === 'debounced') {
      this.scheduleDebouncedPersist();
    }
    for (const listener of this.listeners) {
      listener();
    }
  }
}
