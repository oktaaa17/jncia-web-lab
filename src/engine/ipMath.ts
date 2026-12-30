import type { RouteEntry, RoutingTableName } from './types.ts';

export interface ParsedIpv4Cidr {
  readonly ip: number;
  readonly prefixLen: number;
  readonly network: number;
  readonly ipStr: string;
  readonly canonicalNetwork: string;
}

export interface ParsedIpv6Cidr {
  readonly ip: bigint;
  readonly prefixLen: number;
  readonly network: bigint;
  readonly ipStr: string;
  readonly canonicalNetwork: string;
}

const IPV4_ALL_ONES = 0xffffffff;
const IPV6_ALL_ONES = (1n << 128n) - 1n;

const IPV4_CACHE = new Map<string, number | null>();
const IPV4_CIDR_CACHE = new Map<string, ParsedIpv4Cidr | null>();
const MAX_IP_CACHE = 4096;

export function parseIpv4(ip: string): number | null {
  const cached = IPV4_CACHE.get(ip);
  if (cached !== undefined) return cached;

  let value = 0;
  let octets = 0;
  let start = 0;
  const len = ip.length;

  for (let i = 0; i <= len; i += 1) {
    if (i === len || ip.charCodeAt(i) === 46) {
      const partLen = i - start;
      if (partLen === 0 || partLen > 3) {
        if (IPV4_CACHE.size < MAX_IP_CACHE) IPV4_CACHE.set(ip, null);
        return null;
      }
      if (partLen > 1 && ip.charCodeAt(start) === 48) {
        if (IPV4_CACHE.size < MAX_IP_CACHE) IPV4_CACHE.set(ip, null);
        return null;
      }
      let octet = 0;
      for (let j = start; j < i; j += 1) {
        const ch = ip.charCodeAt(j) - 48;
        if (ch < 0 || ch > 9) {
          if (IPV4_CACHE.size < MAX_IP_CACHE) IPV4_CACHE.set(ip, null);
          return null;
        }
        octet = octet * 10 + ch;
      }
      if (octet > 255) {
        if (IPV4_CACHE.size < MAX_IP_CACHE) IPV4_CACHE.set(ip, null);
        return null;
      }
      value = ((value << 8) | octet) >>> 0;
      octets += 1;
      start = i + 1;
    }
  }

  const result = octets === 4 ? (value >>> 0) : null;
  if (IPV4_CACHE.size < MAX_IP_CACHE) IPV4_CACHE.set(ip, result);
  return result;
}

export function formatIpv4(value: number): string {
  const v = value >>> 0;
  return `${(v >>> 24) & 255}.${(v >>> 16) & 255}.${(v >>> 8) & 255}.${v & 255}`;
}

export function ipv4Mask(prefixLen: number): number {
  if (prefixLen <= 0) return 0;
  if (prefixLen >= 32) return IPV4_ALL_ONES;
  return ((IPV4_ALL_ONES << (32 - prefixLen)) >>> 0);
}

export function parseIpv4Cidr(cidr: string): ParsedIpv4Cidr | null {
  const cached = IPV4_CIDR_CACHE.get(cidr);
  if (cached !== undefined) return cached;

  const slash = cidr.indexOf('/');
  if (slash <= 0) {
    if (IPV4_CIDR_CACHE.size < MAX_IP_CACHE) IPV4_CIDR_CACHE.set(cidr, null);
    return null;
  }
  const ipPart = cidr.slice(0, slash);
  const lenPart = cidr.slice(slash + 1);
  if (lenPart.length === 0 || lenPart.length > 2) {
    if (IPV4_CIDR_CACHE.size < MAX_IP_CACHE) IPV4_CIDR_CACHE.set(cidr, null);
    return null;
  }
  let prefixLen = 0;
  for (let i = 0; i < lenPart.length; i += 1) {
    const d = lenPart.charCodeAt(i) - 48;
    if (d < 0 || d > 9) {
      if (IPV4_CIDR_CACHE.size < MAX_IP_CACHE) IPV4_CIDR_CACHE.set(cidr, null);
      return null;
    }
    prefixLen = prefixLen * 10 + d;
  }
  if (prefixLen < 0 || prefixLen > 32) {
    if (IPV4_CIDR_CACHE.size < MAX_IP_CACHE) IPV4_CIDR_CACHE.set(cidr, null);
    return null;
  }
  const ip = parseIpv4(ipPart);
  if (ip === null) {
    if (IPV4_CIDR_CACHE.size < MAX_IP_CACHE) IPV4_CIDR_CACHE.set(cidr, null);
    return null;
  }
  const network = (ip & ipv4Mask(prefixLen)) >>> 0;
  const parsed: ParsedIpv4Cidr = {
    ip,
    prefixLen,
    network,
    ipStr: formatIpv4(ip),
    canonicalNetwork: `${formatIpv4(network)}/${prefixLen}`,
  };
  if (IPV4_CIDR_CACHE.size < MAX_IP_CACHE) IPV4_CIDR_CACHE.set(cidr, parsed);
  return parsed;
}

export function parseIpv6(ip: string): bigint | null {
  if (ip.length === 0 || ip.includes(':::')) return null;
  const halves = ip.split('::');
  if (halves.length > 2) return null;

  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];

  let groups: string[];
  if (halves.length === 1) {
    if (left.length !== 8) return null;
    groups = left;
  } else {
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    groups = [...left, ...Array<string>(missing).fill('0'), ...right];
  }

  let value = 0n;
  for (const g of groups) {
    if (!/^[0-9a-fA-F]{1,4}$/.test(g)) return null;
    value = (value << 16n) | BigInt(parseInt(g, 16));
  }
  return value;
}

export function formatIpv6(value: bigint): string {
  const groups: number[] = [];
  for (let i = 7; i >= 0; i -= 1) {
    groups.push(Number((value >> BigInt(i * 16)) & 0xffffn));
  }

  let bestStart = -1;
  let bestLen = 0;
  let curStart = -1;
  let curLen = 0;

  for (let i = 0; i < 8; i += 1) {
    if (groups[i] === 0) {
      if (curStart === -1) {
        curStart = i;
        curLen = 1;
      } else {
        curLen += 1;
      }
      if (curLen > bestLen) {
        bestStart = curStart;
        bestLen = curLen;
      }
    } else {
      curStart = -1;
      curLen = 0;
    }
  }

  if (bestLen < 2) {
    return groups.map((g) => g.toString(16)).join(':');
  }

  const before = groups.slice(0, bestStart).map((g) => g.toString(16)).join(':');
  const after = groups.slice(bestStart + bestLen).map((g) => g.toString(16)).join(':');
  return `${before}::${after}`;
}

export function ipv6Mask(prefixLen: number): bigint {
  if (prefixLen <= 0) return 0n;
  if (prefixLen >= 128) return IPV6_ALL_ONES;
  return (IPV6_ALL_ONES << BigInt(128 - prefixLen)) & IPV6_ALL_ONES;
}

export function parseIpv6Cidr(cidr: string): ParsedIpv6Cidr | null {
  const slash = cidr.indexOf('/');
  if (slash <= 0) return null;
  const ipPart = cidr.slice(0, slash);
  const lenPart = cidr.slice(slash + 1);
  if (!/^\d{1,3}$/.test(lenPart)) return null;
  const prefixLen = Number(lenPart);
  if (prefixLen < 0 || prefixLen > 128) return null;
  const ip = parseIpv6(ipPart);
  if (ip === null) return null;
  const network = ip & ipv6Mask(prefixLen);
  return {
    ip,
    prefixLen,
    network,
    ipStr: formatIpv6(ip),
    canonicalNetwork: `${formatIpv6(network)}/${prefixLen}`,
  };
}

export function detectIpFamily(ipOrCidr: string): 'inet' | 'inet6' | null {
  const base = ipOrCidr.includes('/') ? ipOrCidr.slice(0, ipOrCidr.indexOf('/')) : ipOrCidr;
  if (parseIpv4(base) !== null) return 'inet';
  if (parseIpv6(base) !== null) return 'inet6';
  return null;
}

export function canonicalizeCidr(cidr: string): string {
  const v4 = parseIpv4Cidr(cidr);
  if (v4) return v4.canonicalNetwork;
  const v6 = parseIpv6Cidr(cidr);
  if (v6) return v6.canonicalNetwork;
  return cidr;
}

export function prefixLengthOf(cidr: string): number {
  const slash = cidr.indexOf('/');
  if (slash < 0) return -1;
  return Number(cidr.slice(slash + 1));
}

export function ipInCidr(ip: string, cidr: string): boolean {
  const v4Ip = parseIpv4(ip);
  if (v4Ip !== null) {
    const v4Net = parseIpv4Cidr(cidr);
    if (!v4Net) return false;
    return ((v4Ip & ipv4Mask(v4Net.prefixLen)) >>> 0) === v4Net.network;
  }

  const v6Ip = parseIpv6(ip);
  if (v6Ip !== null) {
    const v6Net = parseIpv6Cidr(cidr);
    if (!v6Net) return false;
    return (v6Ip & ipv6Mask(v6Net.prefixLen)) === v6Net.network;
  }

  return false;
}

export function cidrContainsCidr(outerCidr: string, innerCidr: string): boolean {
  const o4 = parseIpv4Cidr(outerCidr);
  const i4 = parseIpv4Cidr(innerCidr);
  if (o4 && i4) {
    if (i4.prefixLen < o4.prefixLen) return false;
    return ((i4.network & ipv4Mask(o4.prefixLen)) >>> 0) === o4.network;
  }

  const o6 = parseIpv6Cidr(outerCidr);
  const i6 = parseIpv6Cidr(innerCidr);
  if (o6 && i6) {
    if (i6.prefixLen < o6.prefixLen) return false;
    return (i6.network & ipv6Mask(o6.prefixLen)) === o6.network;
  }

  return false;
}

export function longestPrefixMatch(
  destIp: string,
  routes: readonly RouteEntry[],
  table: RoutingTableName,
): RouteEntry | undefined {
  let best: RouteEntry | undefined;
  let bestLen = -1;

  for (const route of routes) {
    if (route.table !== table || !route.active) continue;
    if (!ipInCidr(destIp, route.prefix)) continue;
    const len = prefixLengthOf(route.prefix);
    if (len > bestLen || (len === bestLen && best && route.preference < best.preference)) {
      best = route;
      bestLen = len;
    }
  }

  return best;
}
