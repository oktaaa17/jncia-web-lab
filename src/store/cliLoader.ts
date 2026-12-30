import type { CLISession, SessionRuntimeHooks } from '../engine/cliSession.ts';
import type { DeviceNode } from '../engine/types.ts';

export type CLISessionConstructor = new (
  node: DeviceNode,
  hooks?: SessionRuntimeHooks,
) => CLISession;

let cachedCtor: CLISessionConstructor | null = null;
let pendingPromise: Promise<CLISessionConstructor> | null = null;

export function getLoadedCliSessionCtor(): CLISessionConstructor | null {
  return cachedCtor;
}

export function loadCliSessionCtor(): Promise<CLISessionConstructor> {
  if (cachedCtor) {
    return Promise.resolve(cachedCtor);
  }
  if (!pendingPromise) {
    pendingPromise = import('../engine/cliSession.ts').then((mod) => {
      cachedCtor = mod.CLISession;
      return cachedCtor;
    });
  }
  return pendingPromise;
}

export function preloadCliModule(): void {
  if (cachedCtor || pendingPromise) return;
  if (typeof globalThis !== 'undefined' && 'requestIdleCallback' in globalThis) {
    const ric = (globalThis as { requestIdleCallback?: (cb: () => void) => number })
      .requestIdleCallback;
    ric?.(() => {
      void loadCliSessionCtor();
    });
    return;
  }
  setTimeout(() => {
    void loadCliSessionCtor();
  }, 400);
}
