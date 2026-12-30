import { describe, expect, it, vi } from 'vitest';
import { createEmptyConfigNode, createEmptyDeviceConfig } from '../../src/engine/types.ts';
import { hasConfigPath, setConfigPath } from '../../src/engine/configTree.ts';
import { validateConfigTree } from '../../src/engine/configValidators.ts';
import { CommitManager, type TimerAdapter } from '../../src/engine/commitManager.ts';

function withRootAuth() {
  return setConfigPath(
    setConfigPath(createEmptyConfigNode(), ['system', 'host-name', 'R1']),
    ['system', 'root-authentication', 'plain-text-password', 'Juniper123!'],
  );
}

describe('validateConfigTree', () => {
  it('rejects configuration missing mandatory system root-authentication', () => {
    const tree = setConfigPath(createEmptyConfigNode(), ['system', 'host-name', 'R1']);
    const errors = validateConfigTree(tree, 'router');
    expect(errors.some((e) => e.includes('root-authentication'))).toBe(true);
  });

  it('rejects invalid IPv4 and IPv6 CIDRs on interfaces', () => {
    let tree = withRootAuth();
    tree = setConfigPath(tree, [
      'interfaces',
      'ge-0/0/0',
      'unit',
      '0',
      'family',
      'inet',
      'address',
      '999.0.0.1/24',
    ]);
    tree = setConfigPath(tree, [
      'interfaces',
      'ge-0/0/1',
      'unit',
      '0',
      'family',
      'inet6',
      'address',
      '2001:db8::1/200',
    ]);

    const errors = validateConfigTree(tree, 'router');
    expect(errors.some((e) => e.includes('999.0.0.1/24'))).toBe(true);
    expect(errors.some((e) => e.includes('2001:db8::1/200'))).toBe(true);
  });

  it('rejects duplicate or out-of-range VLAN IDs and unknown firewall filters', () => {
    let tree = withRootAuth();
    tree = setConfigPath(tree, ['vlans', 'SALES', 'vlan-id', '10']);
    tree = setConfigPath(tree, ['vlans', 'OPS', 'vlan-id', '10']);
    tree = setConfigPath(tree, ['vlans', 'BAD', 'vlan-id', '5000']);
    tree = setConfigPath(tree, [
      'interfaces',
      'ge-0/0/0',
      'unit',
      '0',
      'family',
      'inet',
      'filter',
      'input',
      'MISSING-FILTER',
    ]);

    const errors = validateConfigTree(tree, 'switch');
    expect(errors.some((e) => e.includes('Duplicate VLAN ID 10'))).toBe(true);
    expect(errors.some((e) => e.includes('5000'))).toBe(true);
    expect(errors.some((e) => e.includes('MISSING-FILTER'))).toBe(true);
  });

  it('accepts a valid configuration with interfaces, VLANs, static route, and firewall filter', () => {
    let tree = withRootAuth();
    tree = setConfigPath(tree, ['firewall', 'family', 'inet', 'filter', 'PROTECT', 'term', 'T1', 'then', 'accept']);
    tree = setConfigPath(tree, [
      'interfaces',
      'ge-0/0/0',
      'unit',
      '0',
      'family',
      'inet',
      'address',
      '10.0.1.1/24',
    ]);
    tree = setConfigPath(tree, [
      'interfaces',
      'ge-0/0/0',
      'unit',
      '0',
      'family',
      'inet',
      'filter',
      'input',
      'PROTECT',
    ]);
    tree = setConfigPath(tree, ['routing-options', 'static', 'route', '0.0.0.0/0', 'next-hop', '10.0.1.254']);

    expect(validateConfigTree(tree, 'router')).toEqual([]);
  });
});

describe('CommitManager lifecycle', () => {
  it('supports commit check without promoting candidate, then commit with rollback history and syslog', () => {
    const mgr = new CommitManager('router', createEmptyDeviceConfig());
    mgr.setCandidate(withRootAuth());

    const checkRes = mgr.commitCheck();
    expect(checkRes.ok).toBe(true);
    expect(hasConfigPath(mgr.getState().active, ['system', 'host-name', 'R1'])).toBe(false);

    const commitRes = mgr.commit({ user: 'admin', comment: 'initial setup' });
    expect(commitRes.ok).toBe(true);
    expect(hasConfigPath(mgr.getState().active, ['system', 'host-name', 'R1'])).toBe(true);
    expect(mgr.getState().rollbacks).toHaveLength(1);
    expect(mgr.getState().syslog.some((s) => s.message.includes('commit complete'))).toBe(true);
  });

  it('supports rollback 0 (discard candidate) and rollback 1..5 (load historical active config)', () => {
    const mgr = new CommitManager('router', createEmptyDeviceConfig());
    const v1 = withRootAuth();
    mgr.setCandidate(v1);
    expect(mgr.commit().ok).toBe(true);

    const v2 = setConfigPath(v1, ['system', 'host-name', 'R1-NEW']);
    mgr.setCandidate(v2);
    expect(mgr.commit().ok).toBe(true);

    // Uncommitted edit discarded by rollback 0
    mgr.setCandidate(setConfigPath(v2, ['system', 'host-name', 'UNCOMMITTED']));
    expect(mgr.rollback(0).ok).toBe(true);
    expect(hasConfigPath(mgr.getState().candidate, ['system', 'host-name', 'R1-NEW'])).toBe(true);

    // Rollback 1 loads v1 into candidate (active remains v2 until commit)
    expect(mgr.rollback(1).ok).toBe(true);
    expect(hasConfigPath(mgr.getState().candidate, ['system', 'host-name', 'R1'])).toBe(true);
    expect(hasConfigPath(mgr.getState().active, ['system', 'host-name', 'R1-NEW'])).toBe(true);

    expect(mgr.commit().ok).toBe(true);
    expect(hasConfigPath(mgr.getState().active, ['system', 'host-name', 'R1'])).toBe(true);
  });

  it('auto-reverts commit confirmed after timeout using fake timers, or confirms when committed again', () => {
    vi.useFakeTimers();
    try {
      const timer: TimerAdapter = {
        now: () => Date.now(),
        setTimeout: (fn, ms) => setTimeout(fn, ms),
        clearTimeout: (handle) => clearTimeout(handle),
      };
      const onAutoRollback = vi.fn();
      const mgr = new CommitManager('router', createEmptyDeviceConfig(), {
        timer,
        onAutoRollback,
      });

      const v1 = withRootAuth();
      mgr.setCandidate(v1);
      expect(mgr.commit().ok).toBe(true);

      // Commit confirmed with 1 minute timeout -> auto-reverts when timer expires
      const v2 = setConfigPath(v1, ['system', 'host-name', 'RISKY-CHANGE']);
      mgr.setCandidate(v2);
      const res = mgr.commitConfirmed(1);
      expect(res.ok).toBe(true);
      expect(hasConfigPath(mgr.getState().active, ['system', 'host-name', 'RISKY-CHANGE'])).toBe(true);
      expect(mgr.getState().confirmedPending).toBeDefined();

      vi.advanceTimersByTime(60_000);
      expect(onAutoRollback).toHaveBeenCalledTimes(1);
      expect(hasConfigPath(mgr.getState().active, ['system', 'host-name', 'R1'])).toBe(true);
      expect(mgr.getState().confirmedPending).toBeUndefined();

      // Now commit confirmed again and confirm before timeout
      mgr.setCandidate(setConfigPath(v1, ['system', 'host-name', 'CONFIRMED-CHANGE']));
      expect(mgr.commitConfirmed(2).ok).toBe(true);
      expect(mgr.commit().ok).toBe(true);
      expect(mgr.getState().confirmedPending).toBeUndefined();

      vi.advanceTimersByTime(180_000);
      expect(onAutoRollback).toHaveBeenCalledTimes(1);
      expect(hasConfigPath(mgr.getState().active, ['system', 'host-name', 'CONFIRMED-CHANGE'])).toBe(true);

      mgr.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('supports rescue configuration save, load, and delete, plus configure exclusive/private locks', () => {
    const mgr = new CommitManager('router', createEmptyDeviceConfig());
    const v1 = withRootAuth();
    mgr.setCandidate(v1);
    expect(mgr.commit().ok).toBe(true);

    expect(mgr.saveRescue().ok).toBe(true);
    expect(mgr.getState().rescue).toBeDefined();

    mgr.setCandidate(setConfigPath(v1, ['system', 'host-name', 'BROKEN']));
    expect(mgr.commit().ok).toBe(true);

    expect(mgr.rollbackRescue().ok).toBe(true);
    expect(hasConfigPath(mgr.getState().candidate, ['system', 'host-name', 'R1'])).toBe(true);

    expect(mgr.deleteRescue().ok).toBe(true);
    expect(mgr.rollbackRescue().ok).toBe(false);

    // Exclusive vs private lock flags
    expect(mgr.enterConfigMode('s1', 'exclusive').ok).toBe(true);
    expect(mgr.enterConfigMode('s2', 'shared').ok).toBe(false);
    mgr.exitConfigMode('s1');
    expect(mgr.enterConfigMode('s2', 'private').ok).toBe(true);
    expect(mgr.enterConfigMode('s3', 'private').ok).toBe(true);
    mgr.exitConfigMode('s2');
    mgr.exitConfigMode('s3');
  });
});
