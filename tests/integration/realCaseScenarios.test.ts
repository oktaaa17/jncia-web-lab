import { describe, expect, it } from 'vitest';
import { gradeLab, verifyLabPopulated } from '../../src/labs/grader.ts';
import { getPresetById } from '../../src/labs/presets.ts';
import { LabStore } from '../../src/store/labStore.ts';

function runCli(store: LabStore, nodeId: string, commands: readonly string[]): void {
  const session = store.getSession(nodeId);
  if (!session) throw new Error(`Missing session for ${nodeId}`);
  for (const cmd of commands) {
    const res = session.execute(cmd);
    if (res.error) {
      throw new Error(`CLI error on ${nodeId} executing "${cmd}": ${res.error}`);
    }
  }
}

describe('v2 Real-Case Enterprise/ISP Labs 6–11 end-to-end CLI solutions (V2-17)', () => {
  it('solves Lab 6 (ROAS + LACP ae0 + LLDP) purely via official Junos CLI', () => {
    const preset = getPresetById('lab-6-roas-lacp-lldp')!;
    const store = new LabStore({ initialDocument: preset.document, skipStorageLoad: true });
    expect(verifyLabPopulated(preset, store.getSnapshot().document, store.getSnapshot().evaluation).ok).toBe(true);
    expect(gradeLab(preset, store.getSnapshot().document, store.getSnapshot().evaluation).passed).toBe(false);

    runCli(store, 'sw1', [
      'configure',
      'delete interfaces ae0 aggregated-ether-options lacp passive',
      'set interfaces ae0 aggregated-ether-options lacp active',
      'commit',
      'exit',
    ]);
    runCli(store, 'r1', [
      'configure',
      'set interfaces ae0 unit 20 vlan-id 20',
      'set interfaces ae0 unit 20 family inet address 10.20.20.1/24',
      'commit',
      'exit',
    ]);

    const report = gradeLab(preset, store.getSnapshot().document, store.getSnapshot().evaluation);
    expect(report.passed).toBe(true);
    expect(report.score).toBe(report.total);
    store.dispose();
  });

  it('solves Lab 7 (RSTP Root Bridge & Loop Redundancy) purely via official EX ELS CLI', () => {
    const preset = getPresetById('lab-7-rstp-redundancy')!;
    const store = new LabStore({ initialDocument: preset.document, skipStorageLoad: true });
    expect(gradeLab(preset, store.getSnapshot().document, store.getSnapshot().evaluation).passed).toBe(false);

    runCli(store, 'sw1', ['configure', 'set protocols rstp bridge-priority 4k', 'commit', 'exit']);
    runCli(store, 'sw3', ['configure', 'set protocols rstp bridge-priority 16k', 'commit', 'exit']);

    const report = gradeLab(preset, store.getSnapshot().document, store.getSnapshot().evaluation);
    expect(report.passed).toBe(true);
    store.dispose();
  });

  it('solves Lab 8 (Multi-Area OSPFv2) purely via official Junos CLI', () => {
    const preset = getPresetById('lab-8-ospf-multi-area')!;
    const store = new LabStore({ initialDocument: preset.document, skipStorageLoad: true });
    expect(gradeLab(preset, store.getSnapshot().document, store.getSnapshot().evaluation).passed).toBe(false);

    runCli(store, 'r3', [
      'configure',
      'delete protocols ospf area 0.0.0.2',
      'set protocols ospf area 0.0.0.1 interface ge-0/0/0.0',
      'set protocols ospf area 0.0.0.1 interface lo0.0 passive',
      'commit',
      'exit',
    ]);

    const report = gradeLab(preset, store.getSnapshot().document, store.getSnapshot().evaluation);
    expect(report.passed).toBe(true);
    store.dispose();
  });

  it('solves Lab 9 (eBGP/iBGP + next-hop self) purely via official Junos CLI', () => {
    const preset = getPresetById('lab-9-bgp-peering-policy')!;
    const store = new LabStore({ initialDocument: preset.document, skipStorageLoad: true });
    expect(gradeLab(preset, store.getSnapshot().document, store.getSnapshot().evaluation).passed).toBe(false);

    runCli(store, 'r1', [
      'configure',
      'set protocols bgp group EBGP neighbor 10.0.12.2 peer-as 65002',
      'commit',
      'exit',
    ]);
    runCli(store, 'r2', [
      'configure',
      'set protocols bgp group IBGP export NHS',
      'commit',
      'exit',
    ]);

    const report = gradeLab(preset, store.getSnapshot().document, store.getSnapshot().evaluation);
    expect(report.passed).toBe(true);
    store.dispose();
  });

  it('solves Lab 10 (uRPF + Protect-RE + deactivate) purely via official Junos CLI', () => {
    const preset = getPresetById('lab-10-urpf-protect-re')!;
    const store = new LabStore({ initialDocument: preset.document, skipStorageLoad: true });
    expect(gradeLab(preset, store.getSnapshot().document, store.getSnapshot().evaluation).passed).toBe(false);

    runCli(store, 'r2', [
      'configure',
      'deactivate firewall family inet filter PROTECT-RE term DENY-ALL',
      'set interfaces ge-0/0/0 unit 0 family inet rpf-check',
      'commit',
      'exit',
    ]);

    const report = gradeLab(preset, store.getSnapshot().document, store.getSnapshot().evaluation);
    expect(report.passed).toBe(true);
    store.dispose();
  });

  it('solves Lab 11 (Multi-Tenant VRF Isolation) purely via official Junos CLI', () => {
    const preset = getPresetById('lab-11-vrf-routing-instances')!;
    const store = new LabStore({ initialDocument: preset.document, skipStorageLoad: true });
    expect(gradeLab(preset, store.getSnapshot().document, store.getSnapshot().evaluation).passed).toBe(false);

    runCli(store, 'pe1', [
      'configure',
      'set routing-instances CUST-A instance-type virtual-router',
      'set routing-instances CUST-A interface ge-0/0/0.0',
      'set routing-instances CUST-B instance-type virtual-router',
      'set routing-instances CUST-B interface ge-0/0/1.0',
      'commit',
      'exit',
    ]);

    const report = gradeLab(preset, store.getSnapshot().document, store.getSnapshot().evaluation);
    expect(report.passed).toBe(true);
    store.dispose();
  });
});
