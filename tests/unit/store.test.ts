import { describe, expect, it, vi } from 'vitest';
import {
  buildExportFilename,
  exportLabToJson,
  importLabFromJson,
  loadLabFromStorage,
  saveLabToStorage,
  STORAGE_KEY,
  type StorageLike,
} from '../../src/store/persistence.ts';
import { createDefaultLabDocument, LabStore } from '../../src/store/labStore.ts';

function createMemoryStorage(): StorageLike & { readonly map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

describe('persistence', () => {
  it('saves, loads, exports, and imports valid schemaVersion 1 LabDocuments identically', () => {
    const storage = createMemoryStorage();
    const doc = createDefaultLabDocument();

    expect(saveLabToStorage(doc, storage)).toBe(true);
    const loaded = loadLabFromStorage(storage);
    expect(loaded.ok).toBe(true);
    if (loaded.ok) {
      expect(loaded.document).toEqual(doc);
    }

    const json = exportLabToJson(doc);
    const imported = importLabFromJson(json);
    expect(imported.ok).toBe(true);
    if (imported.ok) {
      expect(imported.document).toEqual(doc);
    }

    expect(buildExportFilename('Core BGP PTP / Lab #1')).toBe('core-bgp-ptp-lab-1.json');
    expect(buildExportFilename('   ///   ')).toBe('jncia-lab.json');
    expect(buildExportFilename('Static Routing.json')).toBe('static-routing.json');
  });

  it('handles corrupt localStorage and invalid JSON imports safely without throwing', () => {
    const storage = createMemoryStorage();
    storage.setItem(STORAGE_KEY, '{not-valid-json');

    const loaded = loadLabFromStorage(storage);
    expect(loaded.ok).toBe(false);
    if (!loaded.ok) {
      expect(loaded.reason).toBe('corrupt');
      expect(loaded.warning).toBeTruthy();
    }

    const badSchema = importLabFromJson(JSON.stringify({ schemaVersion: 99, id: 'x', name: 'x', nodes: [], links: [] }));
    expect(badSchema.ok).toBe(false);
  });
});

describe('LabStore', () => {
  it('manages nodes, links, terminal tabs, live CLI commits, firewall counters, and autosave', () => {
    const storage = createMemoryStorage();
    const store = new LabStore({ storage, initialDocument: createDefaultLabDocument() });
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);

    const r1 = store.addNode('router', { x: 100, y: 100 });
    const r2 = store.addNode('router', { x: 350, y: 100 });
    store.renameLab('Core PTP Practice');
    expect(store.getSnapshot().document.name).toBe('Core PTP Practice');
    store.renameLab('   '); // blank ignored
    expect(store.getSnapshot().document.name).toBe('Core PTP Practice');
    expect(store.getSnapshot().document.nodes.some((n) => n.id === r1.id)).toBe(true);

    const linkRes = store.addLink(
      { nodeId: r1.id, ifName: 'ge-0/0/0' },
      { nodeId: r2.id, ifName: 'ge-0/0/0' },
    );
    expect(linkRes.ok).toBe(true);

    // Double-wiring same interface is rejected
    const dupLink = store.addLink(
      { nodeId: r1.id, ifName: 'ge-0/0/0' },
      { nodeId: r2.id, ifName: 'ge-0/0/1' },
    );
    expect(dupLink.ok).toBe(false);

    // Open terminal and configure both routers via CLI
    store.openTerminal(r1.id);
    expect(store.getSnapshot().activeTerminalId).toBe(r1.id);

    const s1 = store.getSession(r1.id)!;
    const s2 = store.getSession(r2.id)!;

    s1.execute('configure');
    s1.execute('set system host-name R1');
    s1.execute('set system root-authentication plain-text-password Juniper123!');
    s1.execute('set interfaces ge-0/0/0 unit 0 family inet address 10.0.0.1/30');
    expect(s1.execute('commit').didCommit).toBe(true);

    s2.execute('configure');
    s2.execute('set system host-name R2');
    s2.execute('set system root-authentication plain-text-password Juniper123!');
    s2.execute('set interfaces ge-0/0/0 unit 0 family inet address 10.0.0.2/30');
    s2.execute('set firewall family inet filter COUNT-ICMP term T1 from protocol icmp');
    s2.execute('set firewall family inet filter COUNT-ICMP term T1 then count icmp-hits');
    s2.execute('set firewall family inet filter COUNT-ICMP term T1 then accept');
    s2.execute('set interfaces ge-0/0/0 unit 0 family inet filter input COUNT-ICMP');
    expect(s2.execute('commit').didCommit).toBe(true);

    // Ping from R1 to R2 succeeds and increments R2 firewall counter!
    const pingOut = s1.execute('run ping 10.0.0.2 count 2').output;
    expect(pingOut).toContain('2 packets transmitted, 2 packets received, 0% packet loss');

    const fwOut = s2.execute('run show firewall').output;
    expect(fwOut).toContain('icmp-hits');
    expect(fwOut).toMatch(/icmp-hits\s+\d+\s+[1-9]/);

    // Persisted cleanly to storage
    const reloaded = loadLabFromStorage(storage);
    expect(reloaded.ok).toBe(true);
    if (reloaded.ok) {
      expect(reloaded.document.nodes.find((n) => n.id === r1.id)).toBeDefined();
    }

    // Deleting a node cleans up links and closes terminal tab, returning a restorable snapshot
    const deleted = store.deleteNode(r1.id);
    expect(deleted).not.toBeNull();
    expect(deleted?.node.id).toBe(r1.id);
    expect(deleted?.links).toHaveLength(1);
    expect(store.getSnapshot().openTerminalIds).not.toContain(r1.id);
    expect(store.getSnapshot().document.links).toHaveLength(0);
    expect(store.deleteNode('non-existent')).toBeNull();

    // Restoring deleted node brings back config, links, and active reachability
    expect(store.restoreDeletedNode(deleted!)).toBe(true);
    expect(store.restoreDeletedNode(deleted!)).toBe(false); // duplicate restore guard
    expect(store.getSnapshot().document.nodes.some((n) => n.id === r1.id)).toBe(true);
    expect(store.getSnapshot().document.links).toHaveLength(1);
    expect(store.getSnapshot().selectedNodeId).toBe(r1.id);
    expect(store.runQuickPing(r1.id, '10.0.0.2').reachable).toBe(true);

    // Restoring skips any link whose peer port was occupied in the meantime
    const deletedAgain = store.deleteNode(r1.id)!;
    const sw1 = store.addNode('switch', { x: 600, y: 100 });
    expect(
      store.addLink({ nodeId: r2.id, ifName: 'ge-0/0/0' }, { nodeId: sw1.id, ifName: 'ge-0/0/0' }).ok,
    ).toBe(true);
    expect(store.restoreDeletedNode(deletedAgain)).toBe(true);
    expect(store.getSnapshot().document.links).toHaveLength(1);
    expect(store.getSnapshot().document.links[0]?.a.nodeId).toBe(r2.id);
    expect(store.getSnapshot().document.links[0]?.b.nodeId).toBe(sw1.id);

    unsubscribe();
    store.dispose();
  });

  it('recovers cleanly with a warning when localStorage contains corrupt data', () => {
    const storage = createMemoryStorage();
    storage.setItem(STORAGE_KEY, 'corrupt-json!!!');

    const store = new LabStore({ storage });
    expect(store.getSnapshot().storageWarning).toBeTruthy();
    expect(store.getSnapshot().document.schemaVersion).toBe(1);
    store.dispose();
  });

  it('supports runQuickPing, clearLastTrace, and multiple parallel links between the same devices', () => {
    const storage = createMemoryStorage();
    const store = new LabStore({ storage, initialDocument: createDefaultLabDocument() });

    const r1 = store.addNode('router', { x: 100, y: 100 });
    const r2 = store.addNode('router', { x: 360, y: 100 });

    // Parallel cables between R1 and R2 succeed
    expect(
      store.addLink({ nodeId: r1.id, ifName: 'ge-0/0/0' }, { nodeId: r2.id, ifName: 'ge-0/0/0' }).ok,
    ).toBe(true);
    expect(
      store.addLink({ nodeId: r1.id, ifName: 'ge-0/0/1' }, { nodeId: r2.id, ifName: 'ge-0/0/1' }).ok,
    ).toBe(true);

    // Scratch routers start blank (require manual root-authentication)
    const s1 = store.getSession(r1.id)!;
    const s2 = store.getSession(r2.id)!;
    s1.execute('configure');
    s1.execute('set interfaces ge-0/0/0 unit 0 family inet address 10.0.0.1/30');
    expect(s1.execute('commit').didCommit).toBe(false);

    s1.execute('set system root-authentication plain-text-password Juniper123!');
    expect(s1.execute('commit').didCommit).toBe(true);

    s2.execute('configure');
    s2.execute('set system root-authentication plain-text-password Juniper123!');
    s2.execute('set interfaces ge-0/0/0 unit 0 family inet address 10.0.0.2/30');
    expect(s2.execute('commit').didCommit).toBe(true);

    const trace = store.runQuickPing(r1.id, '10.0.0.2');
    expect(trace.reachable).toBe(true);
    expect(store.getSnapshot().lastTrace?.destinationIp).toBe('10.0.0.2');

    store.clearLastTrace();
    expect(store.getSnapshot().lastTrace).toBeNull();
    store.dispose();
  });

  it('instantiates CLISessions lazily and debounces candidate localStorage writes until flush/commit (V2-02)', () => {
    const setItem = vi.fn();
    const storage: StorageLike = {
      getItem: () => null,
      setItem,
      removeItem: () => {},
    };
    const store = new LabStore({ storage, initialDocument: createDefaultLabDocument() });

    const r1 = store.addNode('router', { x: 100, y: 100 });
    store.addNode('router', { x: 300, y: 100 });
    store.addNode('switch', { x: 500, y: 100 });

    // Zero sessions instantiated eagerly just from adding/loading nodes
    expect(store.getActiveSessionCount()).toBe(0);

    setItem.mockClear();
    const s1 = store.getSession(r1.id)!;
    expect(store.getActiveSessionCount()).toBe(1);

    s1.execute('configure');
    s1.execute('set system root-authentication plain-text-password Juniper123!');
    for (let i = 0; i < 40; i += 1) {
      s1.execute(`set routing-options static route 10.99.${i}.0/24 discard`);
    }

    // Candidate edits are debounced — NOT 40 synchronous JSON.stringify writes!
    expect(setItem).toHaveBeenCalledTimes(0);

    // Committing immediately cancels debounce and writes once
    expect(s1.execute('commit').didCommit).toBe(true);
    expect(setItem).toHaveBeenCalledTimes(1);

    // Candidate edit followed by explicit flush writes once
    s1.execute('set system host-name R1-NEXT');
    expect(setItem).toHaveBeenCalledTimes(1);
    store.flushPendingPersistence();
    expect(setItem).toHaveBeenCalledTimes(2);

    store.dispose();
  });
});
