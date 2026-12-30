import {
  DEVICE_ROLES,
  type ConfigNode,
  type DeviceNode,
  type DeviceRole,
  type LabDocument,
  type LinkEdge,
} from './types.ts';

export type ValidationResult<T> =
  | { readonly valid: true; readonly document: T }
  | { readonly valid: false; readonly errors: readonly string[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isDeviceRole(value: unknown): value is DeviceRole {
  return typeof value === 'string' && (DEVICE_ROLES as readonly string[]).includes(value);
}

function isValidConfigNode(value: unknown, depth = 0): value is ConfigNode {
  if (depth > 64 || !isRecord(value)) return false;
  if (!isRecord(value.children)) return false;
  if (value.isLeaf !== undefined && typeof value.isLeaf !== 'boolean') return false;
  if (value.annotation !== undefined && typeof value.annotation !== 'string') return false;
  if (value.inactive !== undefined && typeof value.inactive !== 'boolean') return false;
  if (value.protected !== undefined && typeof value.protected !== 'boolean') return false;
  if (value.order !== undefined) {
    if (!Array.isArray(value.order) || !value.order.every((k) => typeof k === 'string')) {
      return false;
    }
  }
  for (const child of Object.values(value.children)) {
    if (!isValidConfigNode(child, depth + 1)) return false;
  }
  return true;
}

function validateDeviceConfigState(value: unknown, path: string, errors: string[]): void {
  if (!isRecord(value)) {
    errors.push(`${path}.config must be an object`);
    return;
  }
  if (!isValidConfigNode(value.active)) {
    errors.push(`${path}.config.active must be a valid ConfigNode`);
  }
  if (!isValidConfigNode(value.candidate)) {
    errors.push(`${path}.config.candidate must be a valid ConfigNode`);
  }
  if (value.rescue !== undefined && !isValidConfigNode(value.rescue)) {
    errors.push(`${path}.config.rescue must be a valid ConfigNode`);
  }
  if (!Array.isArray(value.rollbacks)) {
    errors.push(`${path}.config.rollbacks must be an array`);
  }
  if (!Array.isArray(value.syslog)) {
    errors.push(`${path}.config.syslog must be an array`);
  }
}

function validateNode(
  raw: unknown,
  index: number,
  nodeIds: Set<string>,
  nodeInterfaces: Map<string, Set<string>>,
  errors: string[],
): void {
  const path = `nodes[${index}]`;
  if (!isRecord(raw)) {
    errors.push(`${path} must be an object`);
    return;
  }
  if (!isNonEmptyString(raw.id)) {
    errors.push(`${path}.id must be a non-empty string`);
  } else if (nodeIds.has(raw.id)) {
    errors.push(`Duplicate node id "${raw.id}" at ${path}`);
  } else {
    nodeIds.add(raw.id);
  }

  if (!isDeviceRole(raw.role)) {
    errors.push(`${path}.role must be one of: ${DEVICE_ROLES.join(', ')}`);
  }
  if (!isNonEmptyString(raw.name)) {
    errors.push(`${path}.name must be a non-empty string`);
  }

  if (
    !isRecord(raw.position) ||
    typeof raw.position.x !== 'number' ||
    !Number.isFinite(raw.position.x) ||
    typeof raw.position.y !== 'number' ||
    !Number.isFinite(raw.position.y)
  ) {
    errors.push(`${path}.position must have finite numeric x and y coordinates`);
  }

  if (!Array.isArray(raw.interfaces) || !raw.interfaces.every((i) => isNonEmptyString(i))) {
    errors.push(`${path}.interfaces must be an array of non-empty strings`);
  } else if (isNonEmptyString(raw.id)) {
    nodeInterfaces.set(raw.id, new Set(raw.interfaces));
  }

  validateDeviceConfigState(raw.config, path, errors);

  if (raw.hostState !== undefined && !isRecord(raw.hostState)) {
    errors.push(`${path}.hostState must be an object when provided`);
  }

  if (raw.files !== undefined) {
    if (
      !isRecord(raw.files) ||
      !Object.values(raw.files).every((entry) => typeof entry === 'string')
    ) {
      errors.push(`${path}.files must be a string-to-string map when provided`);
    }
  }
}

function validateLinkEndpoint(
  endpoint: unknown,
  label: string,
  nodeInterfaces: Map<string, Set<string>>,
  errors: string[],
): { nodeId: string; ifName: string } | null {
  if (!isRecord(endpoint) || !isNonEmptyString(endpoint.nodeId) || !isNonEmptyString(endpoint.ifName)) {
    errors.push(`${label} must have non-empty nodeId and ifName`);
    return null;
  }
  const ifSet = nodeInterfaces.get(endpoint.nodeId);
  if (!ifSet) {
    errors.push(`${label} references unknown node "${endpoint.nodeId}"`);
    return null;
  }
  if (!ifSet.has(endpoint.ifName)) {
    errors.push(`${label} references unknown interface "${endpoint.ifName}" on node "${endpoint.nodeId}"`);
    return null;
  }
  return { nodeId: endpoint.nodeId, ifName: endpoint.ifName };
}

function validateLink(
  raw: unknown,
  index: number,
  linkIds: Set<string>,
  wiredEndpoints: Set<string>,
  nodeInterfaces: Map<string, Set<string>>,
  errors: string[],
): void {
  const path = `links[${index}]`;
  if (!isRecord(raw)) {
    errors.push(`${path} must be an object`);
    return;
  }
  if (!isNonEmptyString(raw.id)) {
    errors.push(`${path}.id must be a non-empty string`);
  } else if (linkIds.has(raw.id)) {
    errors.push(`Duplicate link id "${raw.id}" at ${path}`);
  } else {
    linkIds.add(raw.id);
  }

  const a = validateLinkEndpoint(raw.a, `${path}.a`, nodeInterfaces, errors);
  const b = validateLinkEndpoint(raw.b, `${path}.b`, nodeInterfaces, errors);

  if (a && b) {
    if (a.nodeId === b.nodeId && a.ifName === b.ifName) {
      errors.push(`${path} cannot connect "${a.nodeId}:${a.ifName}" to itself`);
      return;
    }
    const keyA = `${a.nodeId}:${a.ifName}`;
    const keyB = `${b.nodeId}:${b.ifName}`;
    if (wiredEndpoints.has(keyA)) {
      errors.push(`${path}.a endpoint "${keyA}" is already wired by another link`);
    } else {
      wiredEndpoints.add(keyA);
    }
    if (wiredEndpoints.has(keyB)) {
      errors.push(`${path}.b endpoint "${keyB}" is already wired by another link`);
    } else {
      wiredEndpoints.add(keyB);
    }
  }
}

export function validateLabDocument(input: unknown): ValidationResult<LabDocument> {
  const errors: string[] = [];

  if (!isRecord(input)) {
    return { valid: false, errors: ['LabDocument must be an object'] };
  }

  if (input.schemaVersion !== 1) {
    errors.push(`Unsupported schemaVersion: expected 1, got ${String(input.schemaVersion)}`);
  }
  if (!isNonEmptyString(input.id)) {
    errors.push('id must be a non-empty string');
  }
  if (!isNonEmptyString(input.name)) {
    errors.push('name must be a non-empty string');
  }
  if (input.activeLabId !== undefined && !isNonEmptyString(input.activeLabId)) {
    errors.push('activeLabId must be a non-empty string when provided');
  }

  const nodeIds = new Set<string>();
  const nodeInterfaces = new Map<string, Set<string>>();

  if (!Array.isArray(input.nodes)) {
    errors.push('nodes must be an array');
  } else {
    input.nodes.forEach((node, idx) => validateNode(node, idx, nodeIds, nodeInterfaces, errors));
  }

  const linkIds = new Set<string>();
  const wiredEndpoints = new Set<string>();

  if (!Array.isArray(input.links)) {
    errors.push('links must be an array');
  } else {
    input.links.forEach((link, idx) =>
      validateLink(link, idx, linkIds, wiredEndpoints, nodeInterfaces, errors),
    );
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    document: {
      schemaVersion: 1,
      id: input.id as string,
      name: input.name as string,
      nodes: input.nodes as DeviceNode[],
      links: input.links as LinkEdge[],
      ...(input.activeLabId !== undefined ? { activeLabId: input.activeLabId as string } : {}),
    },
  };
}
