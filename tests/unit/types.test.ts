import { describe, expect, it } from 'vitest';
import {
  createEmptyConfigNode,
  createEmptyDeviceConfig,
  getDefaultInterfaces,
  type LabDocument,
} from '../../src/engine/types.ts';
import { validateLabDocument } from '../../src/engine/topologyValidation.ts';

function makeValidDoc(): LabDocument {
  return {
    schemaVersion: 1,
    id: 'lab-1',
    name: 'Basic Topology',
    nodes: [
      {
        id: 'r1',
        role: 'router',
        name: 'R1',
        position: { x: 100, y: 120 },
        interfaces: getDefaultInterfaces('router'),
        config: createEmptyDeviceConfig(),
      },
      {
        id: 'sw1',
        role: 'switch',
        name: 'SW1',
        position: { x: 300, y: 120 },
        interfaces: getDefaultInterfaces('switch'),
        config: createEmptyDeviceConfig(),
      },
      {
        id: 'pc1',
        role: 'host',
        name: 'PC1',
        position: { x: 500, y: 120 },
        interfaces: getDefaultInterfaces('host'),
        config: createEmptyDeviceConfig(),
        hostState: {
          ipv4: '10.0.1.10/24',
          gateway: '10.0.1.1',
          adminUp: true,
        },
      },
    ],
    links: [
      {
        id: 'link-1',
        a: { nodeId: 'r1', ifName: 'ge-0/0/0' },
        b: { nodeId: 'sw1', ifName: 'ge-0/0/0' },
      },
      {
        id: 'link-2',
        a: { nodeId: 'sw1', ifName: 'ge-0/0/1' },
        b: { nodeId: 'pc1', ifName: 'eth0' },
      },
    ],
  };
}

describe('domain defaults', () => {
  it('provides expected default interfaces per device role', () => {
    expect(getDefaultInterfaces('router')).toEqual([
      'ge-0/0/0',
      'ge-0/0/1',
      'ge-0/0/2',
      'ge-0/0/3',
      'ge-0/0/4',
      'ge-0/0/5',
      'ge-0/0/6',
      'ge-0/0/7',
      'lo0',
    ]);
    expect(getDefaultInterfaces('switch')).toHaveLength(13);
    expect(getDefaultInterfaces('switch')).toContain('irb');
    expect(getDefaultInterfaces('host')).toEqual(['eth0']);
  });

  it('creates an empty device config with isolated active and candidate trees', () => {
    const cfg = createEmptyDeviceConfig();
    expect(cfg.active).toEqual(createEmptyConfigNode());
    expect(cfg.candidate).toEqual(createEmptyConfigNode());
    expect(cfg.rollbacks).toEqual([]);
    expect(cfg.syslog).toEqual([]);
  });
});

describe('validateLabDocument', () => {
  it('accepts a valid schemaVersion 1 LabDocument', () => {
    const doc = makeValidDoc();
    const res = validateLabDocument(doc);
    expect(res.valid).toBe(true);
    if (res.valid) {
      expect(res.document.id).toBe('lab-1');
      expect(res.document.nodes).toHaveLength(3);
      expect(res.document.links).toHaveLength(2);
    }
  });

  it('rejects non-object inputs and unsupported schemaVersion', () => {
    expect(validateLabDocument(null).valid).toBe(false);
    expect(validateLabDocument('bad').valid).toBe(false);

    const wrongVersion = { ...makeValidDoc(), schemaVersion: 2 };
    const res = validateLabDocument(wrongVersion);
    expect(res.valid).toBe(false);
    if (!res.valid) {
      expect(res.errors.some((e) => e.includes('schemaVersion'))).toBe(true);
    }
  });

  it('rejects duplicate node IDs and invalid device roles', () => {
    const base = makeValidDoc();
    const dupNodes = {
      ...base,
      nodes: [base.nodes[0], { ...base.nodes[1]!, id: 'r1' }],
      links: [],
    };
    const dupRes = validateLabDocument(dupNodes);
    expect(dupRes.valid).toBe(false);
    if (!dupRes.valid) {
      expect(dupRes.errors.some((e) => e.includes('Duplicate node id'))).toBe(true);
    }

    const badRole = {
      ...base,
      nodes: [{ ...base.nodes[0]!, role: 'firewall' }],
      links: [],
    };
    const roleRes = validateLabDocument(badRole);
    expect(roleRes.valid).toBe(false);
    if (!roleRes.valid) {
      expect(roleRes.errors.some((e) => e.includes('role'))).toBe(true);
    }
  });

  it('rejects links referencing missing nodes or unknown interfaces', () => {
    const base = makeValidDoc();
    const missingNode = {
      ...base,
      links: [
        {
          id: 'l-bad',
          a: { nodeId: 'r1', ifName: 'ge-0/0/0' },
          b: { nodeId: 'ghost', ifName: 'eth0' },
        },
      ],
    };
    const r1 = validateLabDocument(missingNode);
    expect(r1.valid).toBe(false);
    if (!r1.valid) {
      expect(r1.errors.some((e) => e.includes('unknown node'))).toBe(true);
    }

    const missingIf = {
      ...base,
      links: [
        {
          id: 'l-bad-if',
          a: { nodeId: 'r1', ifName: 'ge-0/0/99' },
          b: { nodeId: 'sw1', ifName: 'ge-0/0/0' },
        },
      ],
    };
    const r2 = validateLabDocument(missingIf);
    expect(r2.valid).toBe(false);
    if (!r2.valid) {
      expect(r2.errors.some((e) => e.includes('unknown interface'))).toBe(true);
    }
  });

  it('rejects self-looping endpoints and double-wired interfaces', () => {
    const base = makeValidDoc();
    const selfLoop = {
      ...base,
      links: [
        {
          id: 'l-self',
          a: { nodeId: 'r1', ifName: 'ge-0/0/0' },
          b: { nodeId: 'r1', ifName: 'ge-0/0/0' },
        },
      ],
    };
    expect(validateLabDocument(selfLoop).valid).toBe(false);

    const doubleWired = {
      ...base,
      links: [
        {
          id: 'l1',
          a: { nodeId: 'r1', ifName: 'ge-0/0/0' },
          b: { nodeId: 'sw1', ifName: 'ge-0/0/0' },
        },
        {
          id: 'l2',
          a: { nodeId: 'r1', ifName: 'ge-0/0/0' },
          b: { nodeId: 'sw1', ifName: 'ge-0/0/2' },
        },
      ],
    };
    const res = validateLabDocument(doubleWired);
    expect(res.valid).toBe(false);
    if (!res.valid) {
      expect(res.errors.some((e) => e.includes('already wired'))).toBe(true);
    }
  });

  it('rejects malformed node config trees or non-finite positions', () => {
    const base = makeValidDoc();
    const badPos = {
      ...base,
      nodes: [{ ...base.nodes[0]!, position: { x: Number.NaN, y: 10 } }],
      links: [],
    };
    expect(validateLabDocument(badPos).valid).toBe(false);

    const badConfig = {
      ...base,
      nodes: [{ ...base.nodes[0]!, config: { active: null, candidate: {} } }],
      links: [],
    };
    expect(validateLabDocument(badConfig).valid).toBe(false);
  });

  it('accepts optional v2 ConfigNode flags (inactive, protected) and DeviceNode files while rejecting invalid types', () => {
    const base = makeValidDoc();
    const withV2 = {
      ...base,
      nodes: [
        {
          ...base.nodes[0]!,
          config: {
            ...base.nodes[0]!.config,
            active: {
              children: {
                interfaces: {
                  children: {},
                  inactive: true,
                  protected: true,
                },
              },
            },
          },
          files: {
            'backup.conf': 'set system host-name R1',
          },
        },
      ],
      links: [],
    };
    expect(validateLabDocument(withV2).valid).toBe(true);

    const badFiles = {
      ...base,
      nodes: [{ ...base.nodes[0]!, files: { bad: 123 } }],
      links: [],
    };
    expect(validateLabDocument(badFiles).valid).toBe(false);

    const badFlags = {
      ...base,
      nodes: [
        {
          ...base.nodes[0]!,
          config: {
            ...base.nodes[0]!.config,
            active: { children: {}, inactive: 'yes' },
          },
        },
      ],
      links: [],
    };
    expect(validateLabDocument(badFlags).valid).toBe(false);
  });
});
