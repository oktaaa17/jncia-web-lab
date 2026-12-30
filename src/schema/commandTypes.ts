import type {
  ArgType,
  CommandMode,
  CommandNode,
  DeviceRole,
  SchemaDynamicSource,
  SchemaSyntaxKind,
} from '../engine/types.ts';

export type {
  ArgType,
  CommandMode,
  CommandNode,
  DeviceRole,
  SchemaDynamicSource,
  SchemaSyntaxKind,
};

export interface HelpEntry {
  readonly keyword: string;
  readonly help: string;
  readonly cliExplorerPath?: string;
}

export interface CompletionCandidate {
  readonly text: string;
  readonly help: string;
  readonly isArg?: boolean;
}

export interface CompletionResult {
  readonly completedLine?: string;
  readonly candidates: readonly CompletionCandidate[];
  readonly error?: string;
}

export interface SchemaContext {
  readonly editPath?: readonly string[];
  readonly interfaces?: readonly string[];
  readonly vlans?: readonly string[];
  readonly filters?: readonly string[];
  readonly policies?: readonly string[];
  readonly prefixLists?: readonly string[];
  readonly routingInstances?: readonly string[];
  readonly ospfAreas?: readonly string[];
  readonly bgpGroups?: readonly string[];
  readonly files?: readonly string[];
  readonly groups?: readonly string[];
}

export interface CompiledSchemaNode {
  readonly keyword: string;
  readonly help: string;
  readonly roles?: readonly DeviceRole[];
  readonly modes?: readonly CommandMode[];
  readonly isArg: boolean;
  readonly argType?: ArgType;
  readonly argPlaceholder?: string;
  readonly executable: boolean;
  readonly cliExplorerPath?: string;
  readonly cardinality?: 'single' | 'multi';
  readonly syntaxKind?: SchemaSyntaxKind;
  readonly dynamicSource?: SchemaDynamicSource;
  readonly legacyHint?: string;
  readonly exactChildren: ReadonlyMap<string, CompiledSchemaNode>;
  readonly sortedKeywords: readonly string[];
  readonly orderedChildren: readonly CompiledSchemaNode[];
  readonly argChild?: CompiledSchemaNode;
}

export interface SchemaSyntaxMeta {
  readonly keyword: string;
  readonly cardinality?: 'single' | 'multi';
  readonly syntaxKind?: SchemaSyntaxKind;
  readonly cliExplorerPath?: string;
}

export interface SchemaSearchEntry {
  readonly path: string;
  readonly keyword: string;
  readonly help: string;
  readonly cliExplorerPath?: string;
  readonly roles?: readonly DeviceRole[];
}
