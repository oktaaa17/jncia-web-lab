import { describe, expect, it } from 'vitest';
import type { LinkEdge } from '../../src/engine/types.ts';
import {
  canonicalPairKey,
  computeFitViewport,
  computeLinkGeometry,
  layoutTopologyLinks,
} from '../../src/engine/linkGeometry.ts';

describe('linkGeometry', () => {
  it('normalizes canonical pair keys symmetrically regardless of endpoint order', () => {
    expect(canonicalPairKey('r1', 'r2')).toBe('r1::r2');
    expect(canonicalPairKey('r2', 'r1')).toBe('r1::r2');
  });

  it('computes straight geometry for a single link with distinct endpoint badge coordinates', () => {
    const geom = computeLinkGeometry({ x: 100, y: 100 }, { x: 300, y: 100 }, 0, 1);
    expect(geom.pathD).toBe('M 100 100 Q 200 100 300 100');
    expect(geom.mid).toEqual({ x: 200, y: 100 });
    expect(geom.labelA.x).toBeLessThan(geom.mid.x);
    expect(geom.labelB.x).toBeGreaterThan(geom.mid.x);
  });

  it('curves parallel links onto opposite sides even when link directions are reversed', () => {
    const links: LinkEdge[] = [
      { id: 'l1', a: { nodeId: 'r1', ifName: 'ge-0/0/0' }, b: { nodeId: 'r2', ifName: 'ge-0/0/0' } },
      { id: 'l2', a: { nodeId: 'r2', ifName: 'ge-0/0/1' }, b: { nodeId: 'r1', ifName: 'ge-0/0/1' } },
      { id: 'l3', a: { nodeId: 'r1', ifName: 'ge-0/0/2' }, b: { nodeId: 'r2', ifName: 'ge-0/0/2' } },
    ];

    const positions = new Map([
      ['r1', { x: 0, y: 100 }],
      ['r2', { x: 300, y: 100 }],
    ]);

    const laidOut = layoutTopologyLinks(links, positions, 148, 76);
    expect(laidOut).toHaveLength(3);

    const midYs = laidOut.map((item) => item.geometry.mid.y);
    // All three parallel links must have distinct Y midpoints (above, center, below)
    expect(new Set(midYs.map((y) => Math.round(y))).size).toBe(3);
    expect(midYs[0]!).toBeLessThan(midYs[1]!);
    expect(midYs[1]!).toBeLessThan(midYs[2]!);
  });

  it('guards against coincident node positions without producing NaN coordinates', () => {
    const geom = computeLinkGeometry({ x: 50, y: 50 }, { x: 50, y: 50 }, 0, 2);
    expect(Number.isFinite(geom.mid.x)).toBe(true);
    expect(Number.isFinite(geom.mid.y)).toBe(true);
    expect(geom.pathD).not.toContain('NaN');
  });

  it('computes fit viewport pan/zoom so wide 4-node labs fit inside a narrow canvas without clipping', () => {
    const positions = [
      { x: 60, y: 160 },
      { x: 260, y: 160 },
      { x: 480, y: 160 },
      { x: 680, y: 160 },
    ];
    const fit = computeFitViewport(positions, 660, 630, 152, 78);
    expect(fit.zoom).toBeLessThan(1);
    expect(fit.zoom).toBeGreaterThanOrEqual(0.5);
    const leftmostScreenX = 60 * fit.zoom + fit.pan.x;
    const rightmostScreenX = (680 + 152) * fit.zoom + fit.pan.x;
    expect(leftmostScreenX).toBeGreaterThanOrEqual(16);
    expect(rightmostScreenX).toBeLessThanOrEqual(660 - 16);
  });
});
