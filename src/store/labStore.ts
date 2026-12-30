import { CLISession } from '../engine/cliSession.ts';
import {
  createDefaultLabDocument,
  LabStoreCore,
  type DeletedNodeSnapshot,
  type LabStoreOptions,
  type LabStoreSnapshot,
} from './labStoreCore.ts';

export { createDefaultLabDocument, LabStoreCore };
export type { DeletedNodeSnapshot, LabStoreOptions, LabStoreSnapshot };

/**
 * Synchronous LabStore subclass pre-wired with CLISession (used in Node/Vitest tests).
 * Browser App uses LabStoreCore directly so CLISession + Junos schema stay in lazy chunk-junos-cli.
 */
export class LabStore extends LabStoreCore {
  constructor(options: LabStoreOptions = {}) {
    super({
      ...options,
      sessionCtor: options.sessionCtor ?? CLISession,
    });
  }
}
