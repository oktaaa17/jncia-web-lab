import type { DeviceNode, LinkEdge, Position } from './types.ts';

export interface Point2D {
  readonly x: number;
  readonly y: number;
}

export interface CurvedLinkGeometry {
  readonly pathD: string;
  readonly control: Point2D;
  readonly mid: Point2D;
  readonly labelA: Point2D;
  readonly labelB: Point2D;
}

export interface LinkLayoutItem {
  readonly link: LinkEdge;
  readonly geometry: CurvedLinkGeometry;
  readonly parallelIndex: number;
  readonly parallelCount: number;
}

const PARALLEL_CURVE_STEP = 56;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function canonicalPairKey(nodeIdA: string, nodeIdB: string): string {
  return nodeIdA < nodeIdB ? `${nodeIdA}::${nodeIdB}` : `${nodeIdB}::${nodeIdA}`;
}

function quadPoint(ax: number, ay: number, cx: number, cy: number, bx: number, by: number, t: number): Point2D {
  const u = 1 - t;
  const uu = u * u;
  const ut2 = 2 * u * t;
  const tt = t * t;
  return {
    x: round2(uu * ax + ut2 * cx + tt * bx),
    y: round2(uu * ay + ut2 * cy + tt * by),
  };
}

export function computeLinkGeometry(
  a: Point2D,
  b: Point2D,
  parallelIndex: number,
  parallelCount: number,
  isCanonicalDirection = true,
): CurvedLinkGeometry {
  const midX = round2((a.x + b.x) * 0.5);
  const midY = round2((a.y + b.y) * 0.5);

  if (parallelCount <= 1) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    return {
      pathD: `M ${a.x} ${a.y} Q ${midX} ${midY} ${b.x} ${b.y}`,
      control: { x: midX, y: midY },
      mid: { x: midX, y: midY },
      labelA: { x: round2(a.x + dx * 0.24), y: round2(a.y + dy * 0.24) },
      labelB: { x: round2(a.x + dx * 0.76), y: round2(a.y + dy * 0.76) },
    };
  }

  const refDx = isCanonicalDirection ? b.x - a.x : a.x - b.x;
  const refDy = isCanonicalDirection ? b.y - a.y : a.y - b.y;
  const dist = Math.hypot(refDx, refDy);

  const offset = (parallelIndex - (parallelCount - 1) * 0.5) * PARALLEL_CURVE_STEP;

  const nx = dist > 0.001 ? -refDy / dist : 0;
  const ny = dist > 0.001 ? refDx / dist : 1;

  const cx = round2(midX + nx * offset);
  const cy = round2(midY + ny * offset);

  return {
    pathD: `M ${a.x} ${a.y} Q ${cx} ${cy} ${b.x} ${b.y}`,
    control: { x: cx, y: cy },
    mid: quadPoint(a.x, a.y, cx, cy, b.x, b.y, 0.5),
    labelA: quadPoint(a.x, a.y, cx, cy, b.x, b.y, 0.24),
    labelB: quadPoint(a.x, a.y, cx, cy, b.x, b.y, 0.76),
  };
}

interface ParallelLinkMeta {
  readonly parallelIndex: number;
  readonly parallelCount: number;
  readonly isCanonicalDirection: boolean;
}

interface LinkLayoutCacheEntry {
  readonly metaList: readonly ParallelLinkMeta[];
  nodeWidth: number;
  nodeHeight: number;
  readonly lastAx: Float64Array;
  readonly lastAy: Float64Array;
  readonly lastBx: Float64Array;
  readonly lastBy: Float64Array;
  readonly lastItems: Array<LinkLayoutItem | undefined>;
}

const LAYOUT_CACHE = new WeakMap<readonly LinkEdge[], LinkLayoutCacheEntry>();

function getLayoutCacheEntry(links: readonly LinkEdge[]): LinkLayoutCacheEntry {
  const cached = LAYOUT_CACHE.get(links);
  if (cached) return cached;

  const n = links.length;
  const counts = new Map<string, number>();
  const keys = new Array<string>(n);
  for (let i = 0; i < n; i += 1) {
    const link = links[i]!;
    const key = canonicalPairKey(link.a.nodeId, link.b.nodeId);
    keys[i] = key;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  const seen = new Map<string, number>();
  const metaList = new Array<ParallelLinkMeta>(n);
  for (let i = 0; i < n; i += 1) {
    const link = links[i]!;
    const key = keys[i]!;
    const parallelCount = counts.get(key)!;
    const parallelIndex = parallelCount === 1 ? 0 : (seen.get(key) ?? 0);
    if (parallelCount > 1) {
      seen.set(key, parallelIndex + 1);
    }
    metaList[i] = {
      parallelIndex,
      parallelCount,
      isCanonicalDirection: link.a.nodeId < link.b.nodeId,
    };
  }

  const lastAx = new Float64Array(n);
  const lastAy = new Float64Array(n);
  const lastBx = new Float64Array(n);
  const lastBy = new Float64Array(n);
  lastAx.fill(Number.NaN);

  const entry: LinkLayoutCacheEntry = {
    metaList,
    nodeWidth: Number.NaN,
    nodeHeight: Number.NaN,
    lastAx,
    lastAy,
    lastBx,
    lastBy,
    lastItems: new Array<LinkLayoutItem | undefined>(n),
  };

  LAYOUT_CACHE.set(links, entry);
  return entry;
}

export function layoutTopologyLinks(
  links: readonly LinkEdge[],
  positions: ReadonlyMap<string, Position>,
  nodeWidth: number,
  nodeHeight: number,
): LinkLayoutItem[] {
  const n = links.length;
  if (n === 0) return [];

  const cache = getLayoutCacheEntry(links);
  const dimsMatch = cache.nodeWidth === nodeWidth && cache.nodeHeight === nodeHeight;
  if (!dimsMatch) {
    cache.nodeWidth = nodeWidth;
    cache.nodeHeight = nodeHeight;
    cache.lastAx.fill(Number.NaN);
  }

  const halfW = nodeWidth * 0.5;
  const halfH = nodeHeight * 0.5;
  const { metaList, lastAx, lastAy, lastBx, lastBy, lastItems } = cache;
  const result: LinkLayoutItem[] = [];

  for (let i = 0; i < n; i += 1) {
    const link = links[i]!;
    const posA = positions.get(link.a.nodeId);
    const posB = positions.get(link.b.nodeId);
    if (!posA || !posB) continue;

    if (
      lastAx[i] === posA.x &&
      lastAy[i] === posA.y &&
      lastBx[i] === posB.x &&
      lastBy[i] === posB.y
    ) {
      const reused = lastItems[i];
      if (reused) {
        result.push(reused);
        continue;
      }
    }

    const meta = metaList[i]!;
    const ax = posA.x + halfW;
    const ay = posA.y + halfH;
    const bx = posB.x + halfW;
    const by = posB.y + halfH;

    let geometry: CurvedLinkGeometry;
    if (meta.parallelCount <= 1) {
      const midX = round2((ax + bx) * 0.5);
      const midY = round2((ay + by) * 0.5);
      const dx = bx - ax;
      const dy = by - ay;
      const midPt = { x: midX, y: midY };
      geometry = {
        pathD: `M ${ax} ${ay} Q ${midX} ${midY} ${bx} ${by}`,
        control: midPt,
        mid: midPt,
        labelA: { x: round2(ax + dx * 0.24), y: round2(ay + dy * 0.24) },
        labelB: { x: round2(ax + dx * 0.76), y: round2(ay + dy * 0.76) },
      };
    } else {
      geometry = computeLinkGeometry(
        { x: ax, y: ay },
        { x: bx, y: by },
        meta.parallelIndex,
        meta.parallelCount,
        meta.isCanonicalDirection,
      );
    }

    const item: LinkLayoutItem = {
      link,
      geometry,
      parallelIndex: meta.parallelIndex,
      parallelCount: meta.parallelCount,
    };
    lastAx[i] = posA.x;
    lastAy[i] = posA.y;
    lastBx[i] = posB.x;
    lastBy[i] = posB.y;
    lastItems[i] = item;
    result.push(item);
  }

  return result;
}

export function getPhysicalInterfaces(node: DeviceNode): string[] {
  return node.interfaces.filter((ifName) => ifName !== 'lo0' && ifName !== 'irb');
}

export function getFirstFreePhysicalPort(
  node: DeviceNode,
  wiredEndpoints: ReadonlySet<string>,
): string | undefined {
  return getPhysicalInterfaces(node).find(
    (ifName) => !wiredEndpoints.has(`${node.id}:${ifName}`),
  );
}

export interface FitViewportResult {
  readonly zoom: number;
  readonly pan: Position;
}

export function computeFitViewport(
  positions: readonly Position[],
  canvasWidth: number,
  canvasHeight: number,
  nodeWidth = 152,
  nodeHeight = 78,
  padding = 40,
): FitViewportResult {
  if (positions.length === 0 || canvasWidth <= 0 || canvasHeight <= 0) {
    return { zoom: 1, pan: { x: 0, y: 0 } };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const pos of positions) {
    if (pos.x < minX) minX = pos.x;
    if (pos.y < minY) minY = pos.y;
    if (pos.x + nodeWidth > maxX) maxX = pos.x + nodeWidth;
    if (pos.y + nodeHeight > maxY) maxY = pos.y + nodeHeight;
  }

  const contentW = Math.max(1, maxX - minX);
  const contentH = Math.max(1, maxY - minY);
  const availW = Math.max(120, canvasWidth - padding * 2);
  const availH = Math.max(120, canvasHeight - padding * 2);

  const rawZoom = Math.min(1, availW / contentW, availH / contentH);
  const zoom = Math.max(0.5, Math.min(1.2, round2(rawZoom)));

  const scaledW = contentW * zoom;
  const scaledH = contentH * zoom;
  const panX = Math.round((canvasWidth - scaledW) * 0.5 - minX * zoom);
  const panY = Math.round((canvasHeight - scaledH) * 0.45 - minY * zoom);

  return { zoom, pan: { x: panX, y: panY } };
}
