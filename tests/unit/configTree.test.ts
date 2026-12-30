import { describe, expect, it } from 'vitest';
import { createEmptyConfigNode } from '../../src/engine/types.ts';
import {
  configsEqual,
  getConfigNode,
  hasConfigPath,
  resolveEffectiveConfig,
  setConfigPath,
} from '../../src/engine/configTree.ts';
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
} from '../../src/engine/configCliOps.ts';

describe('tokenizeCommandLine', () => {
  it('splits whitespace tokens and preserves quoted strings', () => {
    expect(
      tokenizeCommandLine('set interfaces ge-0/0/0 description "Uplink to Core SW1"'),
    ).toEqual(['set', 'interfaces', 'ge-0/0/0', 'description', 'Uplink to Core SW1']);
  });
});

describe('configTree mutations', () => {
  it('applies nested set paths immutably without mutating the original tree', () => {
    const empty = createEmptyConfigNode();
    const next = setConfigPath(empty, ['system', 'host-name', 'R1']);

    expect(hasConfigPath(empty, ['system', 'host-name', 'R1'])).toBe(false);
    expect(hasConfigPath(next, ['system', 'host-name', 'R1'])).toBe(true);
    expect(getConfigNode(next, ['system', 'host-name', 'R1'])?.isLeaf).toBe(true);
  });

  it('replaces single-value leaves like host-name while keeping multi-value leaves like addresses', () => {
    let tree = createEmptyConfigNode();
    tree = setConfigPath(tree, ['system', 'host-name', 'R1']);
    tree = setConfigPath(tree, ['system', 'host-name', 'R2']);
    tree = setConfigPath(tree, ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'address', '10.0.1.1/24']);
    tree = setConfigPath(tree, ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'address', '10.0.2.1/24']);

    expect(hasConfigPath(tree, ['system', 'host-name', 'R1'])).toBe(false);
    expect(hasConfigPath(tree, ['system', 'host-name', 'R2'])).toBe(true);
    expect(hasConfigPath(tree, ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'address', '10.0.1.1/24'])).toBe(true);
    expect(hasConfigPath(tree, ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'address', '10.0.2.1/24'])).toBe(true);
  });

  it('deletes subtrees and prunes empty intermediate containers', () => {
    let tree = createEmptyConfigNode();
    tree = setConfigPath(tree, ['system', 'host-name', 'R1']);
    tree = setConfigPath(tree, ['interfaces', 'ge-0/0/0', 'disable']);

    const del = deleteConfigPath(tree, ['interfaces', 'ge-0/0/0', 'disable']);
    expect(del.deleted).toBe(true);
    expect(hasConfigPath(del.tree, ['interfaces'])).toBe(false);
    expect(hasConfigPath(del.tree, ['system', 'host-name', 'R1'])).toBe(true);

    const missing = deleteConfigPath(del.tree, ['interfaces', 'ge-0/0/9']);
    expect(missing.deleted).toBe(false);
  });

  it('renames nodes in place while preserving children and sibling order', () => {
    let tree = createEmptyConfigNode();
    tree = setConfigPath(tree, ['vlans', 'SALES', 'vlan-id', '10']);
    tree = setConfigPath(tree, ['vlans', 'ENG', 'vlan-id', '20']);

    const renamed = renameConfigNode(tree, ['vlans'], 'SALES', 'CORP_SALES');
    expect(renamed.renamed).toBe(true);
    expect(hasConfigPath(renamed.tree, ['vlans', 'SALES'])).toBe(false);
    expect(hasConfigPath(renamed.tree, ['vlans', 'CORP_SALES', 'vlan-id', '10'])).toBe(true);

    const setText = formatDisplaySet(renamed.tree);
    expect(setText.indexOf('CORP_SALES')).toBeLessThan(setText.indexOf('ENG'));

    const conflict = renameConfigNode(renamed.tree, ['vlans'], 'CORP_SALES', 'ENG');
    expect(conflict.renamed).toBe(false);
    expect(conflict.error).toContain('already exists');
  });

  it('attaches annotations and renders them in curly-brace format', () => {
    let tree = createEmptyConfigNode();
    tree = setConfigPath(tree, ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'address', '10.0.0.1/30']);
    const annotated = annotateConfigPath(tree, ['interfaces', 'ge-0/0/0'], 'WAN link to R2');

    expect(annotated.annotated).toBe(true);
    const curly = formatCurlyConfig(annotated.tree);
    expect(curly).toContain('/* WAN link to R2 */');
    expect(curly).toContain('ge-0/0/0 {');
    expect(curly).toContain('unit 0 {');
    expect(curly).toContain('family inet {');
    expect(curly).toContain('address 10.0.0.1/30;');
  });
});

describe('configTree formatting and diff', () => {
  it('formats full tree and subtrees in display set format', () => {
    let tree = createEmptyConfigNode();
    tree = setConfigPath(tree, ['system', 'host-name', 'R1']);
    tree = setConfigPath(tree, ['interfaces', 'ge-0/0/0', 'description', 'Link to SW1']);
    tree = setConfigPath(tree, ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'address', '192.168.1.1/24']);

    const fullSet = formatDisplaySet(tree);
    expect(fullSet).toBe(
      [
        'set system host-name R1',
        'set interfaces ge-0/0/0 description "Link to SW1"',
        'set interfaces ge-0/0/0 unit 0 family inet address 192.168.1.1/24',
      ].join('\n'),
    );

    const subSet = formatDisplaySet(tree, ['interfaces', 'ge-0/0/0']);
    expect(subSet).toBe(
      [
        'set interfaces ge-0/0/0 description "Link to SW1"',
        'set interfaces ge-0/0/0 unit 0 family inet address 192.168.1.1/24',
      ].join('\n'),
    );
  });

  it('computes structural show | compare diffs with + and - markers', () => {
    let active = createEmptyConfigNode();
    active = setConfigPath(active, ['system', 'host-name', 'R1']);
    active = setConfigPath(active, ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'address', '10.0.0.1/30']);

    let candidate = setConfigPath(active, ['system', 'host-name', 'R1-CORE']);
    candidate = setConfigPath(candidate, ['routing-options', 'static', 'route', '0.0.0.0/0', 'next-hop', '10.0.0.2']);

    expect(configsEqual(active, candidate)).toBe(false);
    expect(diffConfigs(active, active)).toBe('');

    const diff = diffConfigs(active, candidate);
    expect(diff).toContain('[edit system]');
    expect(diff).toContain('-   host-name R1;');
    expect(diff).toContain('+   host-name R1-CORE;');
    expect(diff).toContain('[edit]');
    expect(diff).toContain('+   routing-options {');
    expect(diff).toContain('+       static {');
  });

  it('supports deactivate/activate, protect/unprotect, copy, insert, and bracket expansion (V2-03)', () => {
    let tree = createEmptyConfigNode();
    for (const p of expandBracketPaths([
      'interfaces',
      'ge-0/0/0',
      'unit',
      '0',
      'family',
      'ethernet-switching',
      'vlan',
      'members',
      '[',
      'VLAN10',
      'VLAN20',
      ']',
    ])) {
      tree = setConfigPath(tree, p);
    }
    expect(
      hasConfigPath(tree, ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'ethernet-switching', 'vlan', 'members', 'VLAN10']),
    ).toBe(true);
    expect(
      hasConfigPath(tree, ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'ethernet-switching', 'vlan', 'members', 'VLAN20']),
    ).toBe(true);

    // Copy ge-0/0/0 to ge-0/0/1
    const copied = copyConfigNode(tree, ['interfaces'], 'ge-0/0/0', ['interfaces'], 'ge-0/0/1');
    expect(copied.copied).toBe(true);
    tree = copied.tree;
    expect(hasConfigPath(tree, ['interfaces', 'ge-0/0/1', 'unit', '0'])).toBe(true);

    // Deactivate ge-0/0/1 -> renders inactive: in curly, emits deactivate in display set, stripped from effective config
    const deact = deactivateConfigPath(tree, ['interfaces', 'ge-0/0/1']);
    expect(deact.changed).toBe(true);
    tree = deact.tree;
    expect(formatCurlyConfig(tree)).toContain('inactive: ge-0/0/1 {');
    expect(formatDisplaySet(tree)).toContain('deactivate interfaces ge-0/0/1');

    const effective = resolveEffectiveConfig(tree);
    expect(hasConfigPath(effective, ['interfaces', 'ge-0/0/0'])).toBe(true);
    expect(hasConfigPath(effective, ['interfaces', 'ge-0/0/1'])).toBe(false);

    // Activate restores it in effective config
    const act = activateConfigPath(tree, ['interfaces', 'ge-0/0/1']);
    expect(act.changed).toBe(true);
    expect(hasConfigPath(resolveEffectiveConfig(act.tree), ['interfaces', 'ge-0/0/1'])).toBe(true);

    // Protect & unprotect
    const prot = protectConfigPath(tree, ['interfaces', 'ge-0/0/0']);
    expect(prot.changed).toBe(true);
    expect(isPathProtected(prot.tree, ['interfaces', 'ge-0/0/0'])).toBe(true);
    expect(isPathProtected(prot.tree, ['interfaces', 'ge-0/0/0', 'unit', '0'])).toBe(true);
    expect(formatCurlyConfig(prot.tree)).toContain('protect: ge-0/0/0 {');
    const unprot = unprotectConfigPath(prot.tree, ['interfaces', 'ge-0/0/0']);
    expect(isPathProtected(unprot.tree, ['interfaces', 'ge-0/0/0'])).toBe(false);

    // Insert reorders ordered terms (e.g. firewall terms)
    let fw = createEmptyConfigNode();
    fw = setConfigPath(fw, ['firewall', 'family', 'inet', 'filter', 'F1', 'term', 'T1', 'then', 'accept']);
    fw = setConfigPath(fw, ['firewall', 'family', 'inet', 'filter', 'F1', 'term', 'T2', 'then', 'discard']);
    fw = setConfigPath(fw, ['firewall', 'family', 'inet', 'filter', 'F1', 'term', 'T3', 'then', 'reject']);

    const ins = insertConfigNode(fw, ['firewall', 'family', 'inet', 'filter', 'F1', 'term'], 'T3', 'before', 'T1');
    expect(ins.moved).toBe(true);
    const out = formatCurlyConfig(ins.tree);
    expect(out.indexOf('term T3')).toBeLessThan(out.indexOf('term T1'));
  });

  it('resolves groups + apply-groups inheritance and formats XML, JSON, and display inheritance (V2-03)', () => {
    let tree = createEmptyConfigNode();
    tree = setConfigPath(tree, ['groups', 'DEFAULT-IF', 'interfaces', '<ge-*>', 'mtu', '1500']);
    tree = setConfigPath(tree, ['groups', 'DEFAULT-IF', 'system', 'domain-name', 'corp.local']);
    tree = setConfigPath(tree, ['apply-groups', 'DEFAULT-IF']);
    tree = setConfigPath(tree, ['system', 'host-name', 'R1']);
    tree = setConfigPath(tree, ['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet', 'address', '10.0.0.1/30']);
    tree = setConfigPath(tree, ['interfaces', 'ge-0/0/1', 'mtu', '9000']);

    const eff = resolveEffectiveConfig(tree);
    // Cached WeakMap returns identical reference on second call
    expect(resolveEffectiveConfig(tree)).toBe(eff);
    expect(hasConfigPath(eff, ['system', 'domain-name', 'corp.local'])).toBe(true);
    expect(hasConfigPath(eff, ['interfaces', 'ge-0/0/0', 'mtu', '1500'])).toBe(true);
    // Explicit value overrides inherited group value
    expect(hasConfigPath(eff, ['interfaces', 'ge-0/0/1', 'mtu', '9000'])).toBe(true);
    expect(hasConfigPath(eff, ['interfaces', 'ge-0/0/1', 'mtu', '1500'])).toBe(false);

    const inh = formatInheritanceConfig(tree);
    expect(inh).toContain('domain-name corp.local;');
    expect(inh).toContain('DEFAULT-IF');

    const xml = formatXmlConfig(tree);
    expect(xml).toContain('<configuration>');
    expect(xml).toContain('<host-name>R1</host-name>');
    expect(xml).toContain('</configuration>');

    const json = formatJsonConfig(tree);
    const parsed = JSON.parse(json) as { configuration: { system: { 'host-name': string } } };
    expect(parsed.configuration.system['host-name']).toBe('R1');
  });
});
