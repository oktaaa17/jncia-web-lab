import { validateLabDocument } from '../engine/topologyValidation.ts';
import type { LabDocument } from '../engine/types.ts';

export const STORAGE_KEY = 'jncia-web-lab:document:v1';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type StorageLoadResult =
  | { readonly ok: true; readonly document: LabDocument }
  | { readonly ok: false; readonly reason: 'empty' | 'corrupt'; readonly warning?: string };

export type JsonImportResult =
  | { readonly ok: true; readonly document: LabDocument }
  | { readonly ok: false; readonly errors: readonly string[] };

function getDefaultStorage(): StorageLike | undefined {
  if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
    try {
      return globalThis.localStorage;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export function saveLabToStorage(doc: LabDocument, storage: StorageLike | undefined = getDefaultStorage()): boolean {
  if (!storage) return false;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(doc));
    return true;
  } catch {
    return false;
  }
}

export function loadLabFromStorage(
  storage: StorageLike | undefined = getDefaultStorage(),
): StorageLoadResult {
  if (!storage) return { ok: false, reason: 'empty' };
  let raw: string | null;
  try {
    raw = storage.getItem(STORAGE_KEY);
  } catch {
    return {
      ok: false,
      reason: 'corrupt',
      warning: 'Browser storage could not be read; started with a fresh lab workspace.',
    };
  }

  if (raw === null || raw.trim().length === 0) {
    return { ok: false, reason: 'empty' };
  }

  const parsed = importLabFromJson(raw);
  if (!parsed.ok) {
    return {
      ok: false,
      reason: 'corrupt',
      warning: `Saved lab data was invalid (${parsed.errors[0] ?? 'parse error'}); loaded default workspace instead.`,
    };
  }

  return { ok: true, document: parsed.document };
}

export function buildExportFilename(labName: string, extension = '.json'): string {
  const cleaned = labName
    .trim()
    .toLowerCase()
    .replace(/[<>:"/\\|?*]+/g, ' ')
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 80);

  const stem = cleaned.length > 0 ? cleaned : 'jncia-lab';
  const ext = extension.startsWith('.') ? extension : `.${extension}`;
  return stem.endsWith(ext) ? stem : `${stem}${ext}`;
}

export function exportLabToJson(doc: LabDocument): string {
  return JSON.stringify(doc, null, 2);
}

export function importLabFromJson(rawJson: string): JsonImportResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    return {
      ok: false,
      errors: [`Invalid JSON syntax: ${err instanceof Error ? err.message : String(err)}`],
    };
  }

  const validation = validateLabDocument(parsed);
  if (!validation.valid) {
    return { ok: false, errors: validation.errors };
  }
  return { ok: true, document: validation.document };
}
