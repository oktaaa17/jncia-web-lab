import { describe, expect, it } from 'vitest';
import type { CommandNode } from '../../src/engine/types.ts';
import {
  advanceCompiled,
  compileSchema,
  findPrefixMatches,
  getLegacyElsHint,
  lookupConfigSyntaxMeta,
  searchSchemaEntries,
} from '../../src/schema/schemaCompiler.ts';

const SAMPLE_TREE: readonly CommandNode[] = [
  {
    keyword: 'system',
    help: 'System parameters',
    cliExplorerPath: '[edit system]',
    syntaxKind: 'container',
    children: [
      {
        keyword: 'host-name',
        help: 'Hostname for this router or switch',
        cliExplorerPath: '[edit system host-name]',
        cardinality: 'single',
        syntaxKind: 'leaf-statement',
        children: [
          {
            keyword: '<host-name>',
            help: 'System hostname',
            isArg: true,
            argType: 'string',
            executable: true,
          },
        ],
      },
      {
        keyword: 'domain-name',
        help: 'Domain name',
        cliExplorerPath: '[edit system domain-name]',
        cardinality: 'single',
        syntaxKind: 'leaf-statement',
        children: [
          { keyword: '<domain>', help: 'Domain name', isArg: true, argType: 'string', executable: true },
        ],
      },
    ],
  },
  {
    keyword: 'interfaces',
    help: 'Interface configuration',
    cliExplorerPath: '[edit interfaces]',
    syntaxKind: 'container',
    children: [
      {
        keyword: '<interface-name>',
        help: 'Interface name',
        isArg: true,
        argType: 'interface',
        syntaxKind: 'container',
        children: [
          {
            keyword: 'disable',
            help: 'Administratively disable interface',
            syntaxKind: 'flag',
            executable: true,
          },
          {
            keyword: 'unit',
            help: 'Logical interface unit',
            syntaxKind: 'named-block',
            children: [
              {
                keyword: '<unit-number>',
                help: 'Logical unit number',
                isArg: true,
                argType: 'integer',
                children: [
                  {
                    keyword: 'family',
                    help: 'Protocol family',
                    syntaxKind: 'named-block',
                    children: [
                      {
                        keyword: 'ethernet-switching',
                        help: 'Layer 2 Ethernet switching',
                        roles: ['switch'],
                        children: [
                          {
                            keyword: 'interface-mode',
                            help: 'Switch port mode (access or trunk)',
                            cardinality: 'single',
                            syntaxKind: 'leaf-statement',
                            children: [
                              { keyword: 'access', help: 'Access port', executable: true },
                              { keyword: 'trunk', help: 'Trunk port', executable: true },
                            ],
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
  {
    keyword: 'vlans',
    help: 'VLAN configuration',
    roles: ['switch'],
    cliExplorerPath: '[edit vlans]',
    syntaxKind: 'container',
  },
];

describe('schemaCompiler (V2-01)', () => {
  it('compiles exact maps and sorted keyword arrays for fast prefix lookup', () => {
    const compiled = compileSchema(SAMPLE_TREE);

    expect(compiled.exactChildren.get('system')?.help).toBe('System parameters');
    expect(compiled.sortedKeywords).toEqual(['interfaces', 'system', 'vlans']);

    const switchMatches = findPrefixMatches(compiled, 'v', 'switch', 'configuration');
    expect(switchMatches.map((m) => m.keyword)).toEqual(['vlans']);

    const routerMatches = findPrefixMatches(compiled, 'v', 'router', 'configuration');
    expect(routerMatches).toEqual([]);
  });

  it('advances tokens via exact match, unique prefix, and argument fallback', () => {
    const compiled = compileSchema(SAMPLE_TREE);

    const res = advanceCompiled(
      compiled,
      ['int', 'ge-0/0/0', 'u', '0', 'fam', 'eth'],
      'switch',
      'configuration',
    );
    expect(res.ok).toBe(true);
    expect(res.resolvedTokens).toEqual([
      'interfaces',
      'ge-0/0/0',
      'unit',
      '0',
      'family',
      'ethernet-switching',
    ]);
    expect(res.node?.exactChildren.has('interface-mode')).toBe(true);
  });

  it('looks up schema-driven syntax metadata (cardinality and syntaxKind) by config path', () => {
    const compiled = compileSchema(SAMPLE_TREE);

    const hostMeta = lookupConfigSyntaxMeta(compiled, ['system', 'host-name']);
    expect(hostMeta?.cardinality).toBe('single');
    expect(hostMeta?.syntaxKind).toBe('leaf-statement');

    const unitMeta = lookupConfigSyntaxMeta(compiled, ['interfaces', 'ge-0/0/0', 'unit']);
    expect(unitMeta?.syntaxKind).toBe('named-block');

    const modeMeta = lookupConfigSyntaxMeta(compiled, [
      'interfaces',
      'ge-0/0/0',
      'unit',
      '0',
      'family',
      'ethernet-switching',
      'interface-mode',
    ]);
    expect(modeMeta?.cardinality).toBe('single');
    expect(modeMeta?.syntaxKind).toBe('leaf-statement');
  });

  it('provides friendly official ELS migration hints for legacy EX switch keywords', () => {
    expect(getLegacyElsHint(['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'ethernet-switching', 'port-mode'], 'switch')).toContain('interface-mode');
    expect(getLegacyElsHint(['ethernet-switching-options'], 'switch')).toContain('switch-options');
    expect(getLegacyElsHint(['vlans', 'DATA', 'l3-interface', 'vlan.10'], 'switch')).toContain('irb.10');
    expect(getLegacyElsHint(['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'ethernet-switching', 'port-mode'], 'router')).toBeUndefined();
  });

  it('searches compiled schema entries by keyword or description for help apropos', () => {
    const compiled = compileSchema(SAMPLE_TREE);
    const hits = searchSchemaEntries(compiled, 'hostname', 'router');
    expect(hits.some((h) => h.path === 'system host-name')).toBe(true);
    expect(searchSchemaEntries(compiled, 'vlan', 'router')).toEqual([]);
    expect(searchSchemaEntries(compiled, 'vlan', 'switch').length).toBeGreaterThan(0);
  });

  it('completes 1,000 indexed lookups in well under 0.5 ms average', () => {
    const compiled = compileSchema(SAMPLE_TREE);
    // Warm up
    advanceCompiled(compiled, ['int', 'ge-0/0/0', 'unit', '0', 'family', 'eth'], 'switch', 'configuration');

    const t0 = performance.now();
    for (let i = 0; i < 1000; i += 1) {
      advanceCompiled(compiled, ['int', 'ge-0/0/0', 'unit', '0', 'family', 'eth'], 'switch', 'configuration');
    }
    const avgMs = (performance.now() - t0) / 1000;
    expect(avgMs).toBeLessThan(0.5);
  });
});
