import { describe, expect, it } from 'vitest';
import { LabStore } from '../../src/store/labStore.ts';
import { JNCIA_LAB_PRESETS, getPresetById } from '../../src/labs/presets.ts';
import { gradeLab, verifyLabPopulated } from '../../src/labs/grader.ts';

function runCli(store: LabStore, nodeId: string, commands: readonly string[]): void {
  const session = store.getSession(nodeId);
  if (!session) throw new Error(`Missing session for ${nodeId}`);
  for (const cmd of commands) {
    session.execute(cmd);
  }
}

describe('JNCIA lab presets and deterministic grader', () => {
  it('provides 11 valid JNCIA/v2 presets that all fail initially before user configuration', () => {
    expect(JNCIA_LAB_PRESETS).toHaveLength(11);

    for (const preset of JNCIA_LAB_PRESETS) {
      const store = new LabStore({ initialDocument: preset.document, skipStorageLoad: true });
      const snap = store.getSnapshot();
      const report = gradeLab(preset, snap.document, snap.evaluation);
      expect(report.passed).toBe(false);
      expect(report.score).toBeLessThan(report.total);
      store.dispose();
    }
  });

  it('solves Lab 1 (Initial Setup & Login Users) purely via CLI commands including interactive password prompt and pending-commit progress', () => {
    const preset = getPresetById('lab-1-initial-setup')!;
    const store = new LabStore({ initialDocument: preset.document, skipStorageLoad: true });

    // Before commit: configuring candidate reports pendingCommit hint
    runCli(store, 'r1', [
      'configure',
      'set system host-name CORE-R1',
    ]);
    const pendingSnap = store.getSnapshot();
    const pendingReport = gradeLab(preset, pendingSnap.document, pendingSnap.evaluation);
    expect(pendingReport.score).toBe(0);
    expect(pendingReport.results[0]?.pendingCommit).toBe(true);
    expect(pendingReport.results[0]?.detail).toContain('commit');

    // Use authentic interactive Junos plain-text-password prompt and commit incrementally
    runCli(store, 'r1', [
      'set system root-authentication plain-text-password',
      'Juniper123!',
      'Juniper123!',
      'commit',
    ]);
    const midSnap = store.getSnapshot();
    const midReport = gradeLab(preset, midSnap.document, midSnap.evaluation);
    expect(midReport.score).toBe(2);
    expect(midReport.passed).toBe(false);

    runCli(store, 'r1', [
      'set system login user netops class super-user',
      'set system login user netops authentication plain-text-password',
      'LabUser123!',
      'LabUser123!',
      'set interfaces lo0 unit 0 family inet address 1.1.1.1/32',
      'commit',
    ]);

    const snap = store.getSnapshot();
    const report = gradeLab(preset, snap.document, snap.evaluation);
    expect(report.passed).toBe(true);
    expect(report.score).toBe(report.total);
    store.dispose();
  });

  it('solves Lab 2 (Compare, Rollback & Rescue) purely via CLI commands', () => {
    const preset = getPresetById('lab-2-commit-rollback-rescue')!;
    const store = new LabStore({ initialDocument: preset.document, skipStorageLoad: true });

    runCli(store, 'r1', [
      'configure',
      'rollback 1',
      'commit',
      'exit',
      'request system configuration rescue save',
    ]);

    const snap = store.getSnapshot();
    const report = gradeLab(preset, snap.document, snap.evaluation);
    expect(report.passed).toBe(true);
    store.dispose();
  });

  it('solves Lab 3 (Interfaces & Static Routing) purely via CLI commands', () => {
    const preset = getPresetById('lab-3-static-routing')!;
    const store = new LabStore({ initialDocument: preset.document, skipStorageLoad: true });

    runCli(store, 'r1', [
      'configure',
      'set routing-options static route 10.2.2.0/24 next-hop 10.0.12.2',
      'commit',
    ]);
    runCli(store, 'r2', [
      'configure',
      'set routing-options static route 10.1.1.0/24 next-hop 10.0.12.1',
      'commit',
    ]);

    const snap = store.getSnapshot();
    const report = gradeLab(preset, snap.document, snap.evaluation);
    expect(report.passed).toBe(true);
    store.dispose();
  });

  it('solves Lab 4 (Switch VLANs, Trunks & IRB) purely via CLI commands', () => {
    const preset = getPresetById('lab-4-vlans-trunk-irb')!;
    const store = new LabStore({ initialDocument: preset.document, skipStorageLoad: true });

    runCli(store, 'sw1', [
      'configure',
      'set interfaces ge-0/0/1 unit 0 family ethernet-switching vlan members ENG',
      'commit',
    ]);
    runCli(store, 'sw2', [
      'configure',
      'delete interfaces ge-0/0/0 unit 0 family ethernet-switching vlan members SALES',
      'set interfaces ge-0/0/0 unit 0 family ethernet-switching vlan members ENG',
      'commit',
    ]);

    const snap = store.getSnapshot();
    const report = gradeLab(preset, snap.document, snap.evaluation);
    expect(report.passed).toBe(true);
    store.dispose();
  });

  it('solves Lab 5 (Stateless Firewall Filter & Routing Policy) purely via CLI commands', () => {
    const preset = getPresetById('lab-5-firewall-and-policy')!;
    const store = new LabStore({ initialDocument: preset.document, skipStorageLoad: true });

    runCli(store, 'r2', [
      'configure',
      'set firewall family inet filter EDGE-IN term BLOCK-ICMP from source-address 10.1.1.0/24',
      'set firewall family inet filter EDGE-IN term BLOCK-ICMP from protocol icmp',
      'set firewall family inet filter EDGE-IN term BLOCK-ICMP then count blocked-icmp',
      'set firewall family inet filter EDGE-IN term BLOCK-ICMP then discard',
      'set firewall family inet filter EDGE-IN term ALLOW-ALL then accept',
      'set interfaces ge-0/0/0 unit 0 family inet filter input EDGE-IN',
      'commit',
    ]);
    runCli(store, 'r1', [
      'configure',
      'set policy-options policy-statement BLOCK-BOGON term DENY-BOGON from route-filter 192.168.99.0/24 exact',
      'set policy-options policy-statement BLOCK-BOGON term DENY-BOGON then reject',
      'set policy-options policy-statement BLOCK-BOGON then accept',
      'set routing-options forwarding-table export BLOCK-BOGON',
      'commit',
    ]);

    const snap = store.getSnapshot();
    const report = gradeLab(preset, snap.document, snap.evaluation);
    expect(report.passed).toBe(true);
    store.dispose();
  });

  it('verifies every preset populates expected nodes, links, configs, and rollbacks and detects missing devices', () => {
    for (const preset of JNCIA_LAB_PRESETS) {
      const store = new LabStore({ initialDocument: preset.document, skipStorageLoad: true });
      const snap = store.getSnapshot();
      const status = verifyLabPopulated(preset, snap.document, snap.evaluation);
      expect(status.ok).toBe(true);
      expect(status.nodeCount).toBe(preset.document.nodes.length);
      expect(status.linkCount).toBe(preset.document.links.length);
      expect(status.issues).toEqual([]);
      if (preset.id === 'lab-2-commit-rollback-rescue') {
        expect(status.rollbackCount).toBe(1);
        expect(status.deviceSummaries[0]).toContain('R1-BROKEN');
        expect(status.deviceSummaries[0]).toContain('1 rollback');
      }
      store.dispose();
    }

    // Detects corrupted/incomplete load when a device is missing
    const lab3 = getPresetById('lab-3-static-routing')!;
    const partialDoc = { ...lab3.document, nodes: lab3.document.nodes.slice(0, 2), links: [] };
    const store = new LabStore({ initialDocument: partialDoc, skipStorageLoad: true });
    const badStatus = verifyLabPopulated(lab3, store.getSnapshot().document, store.getSnapshot().evaluation);
    expect(badStatus.ok).toBe(false);
    expect(badStatus.issues.some((i) => i.includes('Missing device'))).toBe(true);
    store.dispose();
  });
});
