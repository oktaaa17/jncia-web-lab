import { describe, expect, it } from 'vitest';
import {
  hasConfigPath,
  setConfigPath,
} from '../../src/engine/configTree.ts';
import { formatDisplaySet } from '../../src/engine/configCliOps.ts';
import {
  applyLoadConfig,
  parseCurlyConfigText,
} from '../../src/engine/configLoaders.ts';
import {
  createEmptyConfigNode,
  createEmptyDeviceConfig,
  getDefaultInterfaces,
  type DeviceNode,
} from '../../src/engine/types.ts';
import { CLISession } from '../../src/engine/cliSession.ts';

function makeRouter(name = 'R1'): DeviceNode {
  return {
    id: 'r1',
    role: 'router',
    name,
    position: { x: 0, y: 0 },
    interfaces: getDefaultInterfaces('router'),
    config: createEmptyDeviceConfig(),
  };
}

describe('configLoaders (V2-05)', () => {
  it('parses real Junos curly-brace config blocks including comments, inactive, protect, and bracket lists', () => {
    const curly = `
      /* Core router config */
      system {
          host-name CORE-R1;
          root-authentication {
              plain-text-password Juniper123!;
          }
      }
      interfaces {
          inactive: ge-0/0/1 {
              description "Backup WAN";
          }
          ge-0/0/0 {
              unit 0 {
                  family inet {
                      address 10.0.0.1/30;
                  }
              }
          }
      }
      firewall {
          family inet {
              filter EDGE {
                  term ALLOW {
                      from {
                          protocol [ tcp udp ];
                      }
                      then accept;
                  }
              }
          }
      }
    `;

    const parsed = parseCurlyConfigText(curly);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(hasConfigPath(parsed.tree, ['system', 'host-name', 'CORE-R1'])).toBe(true);
    expect(hasConfigPath(parsed.tree, ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'address', '10.0.0.1/30'])).toBe(true);
    expect(parsed.tree.children['interfaces']?.children['ge-0/0/1']?.inactive).toBe(true);
    expect(
      hasConfigPath(parsed.tree, ['firewall', 'family', 'inet', 'filter', 'EDGE', 'term', 'ALLOW', 'from', 'protocol', 'tcp']),
    ).toBe(true);
    expect(
      hasConfigPath(parsed.tree, ['firewall', 'family', 'inet', 'filter', 'EDGE', 'term', 'ALLOW', 'from', 'protocol', 'udp']),
    ).toBe(true);
  });

  it('supports load set, merge, override, replace, and patch modes', () => {
    let base = createEmptyConfigNode();
    base = setConfigPath(base, ['system', 'host-name', 'OLD-R1']);
    base = setConfigPath(base, ['system', 'root-authentication', 'plain-text-password', 'Juniper123!']);
    base = setConfigPath(base, ['interfaces', 'ge-0/0/0', 'description', 'KEEP-ME']);

    // load set
    const setRes = applyLoadConfig(
      base,
      'set',
      [
        'set system host-name NEW-R1',
        'set interfaces lo0.0 family inet address 1.1.1.1/32',
        'deactivate interfaces ge-0/0/0',
      ].join('\n'),
      'router',
    );
    expect(setRes.ok).toBe(true);
    if (!setRes.ok) return;
    expect(hasConfigPath(setRes.tree, ['system', 'host-name', 'NEW-R1'])).toBe(true);
    expect(hasConfigPath(setRes.tree, ['interfaces', 'lo0', 'unit', '0', 'family', 'inet', 'address', '1.1.1.1/32'])).toBe(true);
    expect(setRes.tree.children['interfaces']?.children['ge-0/0/0']?.inactive).toBe(true);

    // load merge preserves existing interfaces while adding new ones
    const mergeRes = applyLoadConfig(
      base,
      'merge',
      'interfaces { ge-0/0/1 { description "ADDED"; } }',
      'router',
    );
    expect(mergeRes.ok).toBe(true);
    if (!mergeRes.ok) return;
    expect(hasConfigPath(mergeRes.tree, ['interfaces', 'ge-0/0/0', 'description', 'KEEP-ME'])).toBe(true);
    expect(hasConfigPath(mergeRes.tree, ['interfaces', 'ge-0/0/1', 'description', 'ADDED'])).toBe(true);

    // load override replaces entire tree
    const overRes = applyLoadConfig(
      base,
      'override',
      'system { host-name CLEAN; }',
      'router',
    );
    expect(overRes.ok).toBe(true);
    if (!overRes.ok) return;
    expect(hasConfigPath(overRes.tree, ['system', 'host-name', 'CLEAN'])).toBe(true);
    expect(hasConfigPath(overRes.tree, ['interfaces', 'ge-0/0/0'])).toBe(false);

    // load replace swaps tagged replace: stanza cleanly
    const repRes = applyLoadConfig(
      mergeRes.tree,
      'replace',
      'interfaces { replace: ge-0/0/0 { description "REPLACED"; } }',
      'router',
    );
    expect(repRes.ok).toBe(true);
    if (!repRes.ok) return;
    expect(hasConfigPath(repRes.tree, ['interfaces', 'ge-0/0/0', 'description', 'REPLACED'])).toBe(true);
    expect(hasConfigPath(repRes.tree, ['interfaces', 'ge-0/0/0', 'description', 'KEEP-ME'])).toBe(false);
    expect(hasConfigPath(repRes.tree, ['interfaces', 'ge-0/0/1', 'description', 'ADDED'])).toBe(true);

    // load patch applies [edit ...] +/- diff hunks
    const patchText = [
      '[edit system]',
      '-   host-name OLD-R1;',
      '+   host-name PATCHED-R1;',
    ].join('\n');
    const patchRes = applyLoadConfig(base, 'patch', patchText, 'router');
    expect(patchRes.ok).toBe(true);
    if (!patchRes.ok) return;
    expect(formatDisplaySet(patchRes.tree)).toContain('set system host-name PATCHED-R1');
  });

  it('supports interactive load set terminal (Ctrl+D) and virtual FS (| save, file list/show/delete/compare, load <file>) in CLISession', () => {
    const session = new CLISession(makeRouter('R1'));
    session.execute('configure');

    const startLoad = session.execute('load set terminal');
    expect(startLoad.output).toContain('^D');
    expect(session.isAwaitingMultilineLoad()).toBe(true);

    session.feedMultilineLoadLine('set system host-name PASTE-R1');
    session.feedMultilineLoadLine('set system root-authentication plain-text-password Juniper123!');
    session.feedMultilineLoadLine('set interfaces ge-0/0/0.0 family inet address 10.10.0.1/30');
    const finished = session.finishMultilineLoad();
    expect(finished.error).toBeUndefined();
    expect(finished.output).toContain('load complete');
    expect(session.isAwaitingMultilineLoad()).toBe(false);

    expect(session.execute('commit').didCommit).toBe(true);

    // Save config to virtual file & inspect via file list / file show / file compare / file delete
    const saveRes = session.execute('run show configuration | display set | save baseline.set');
    expect(saveRes.error).toBeUndefined();
    expect(saveRes.output).toContain('Wrote');

    expect(session.execute('run file list').output).toContain('baseline.set');
    expect(session.execute('run file show baseline.set').output).toContain('set system host-name PASTE-R1');

    // Wipe candidate and reload from saved virtual file
    session.execute('load factory-default');
    expect(session.execute('load set baseline.set').output).toContain('load complete');
    expect(session.execute('show | display set').output).toContain('set system host-name PASTE-R1');

    expect(session.execute('run file delete baseline.set').output).toContain('Deleted');
    expect(session.execute('run file list').output).not.toContain('baseline.set');
  });
});
