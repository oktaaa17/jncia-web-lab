import { memo, useMemo, useState } from 'react';
import type { DeviceRole } from '../engine/types.ts';
import {
  getCompiledConfigSchema,
  getCompiledOperationalSchema,
} from '../schema/junosSchema.ts';
import { searchSchemaEntries } from '../schema/schemaCompiler.ts';

export interface CliReferenceModalProps {
  readonly open: boolean;
  readonly defaultRole?: DeviceRole;
  readonly onClose: () => void;
}

export const CliReferenceModal = memo(function CliReferenceModal({
  open,
  defaultRole = 'router',
  onClose,
}: CliReferenceModalProps) {
  const [role, setRole] = useState<'router' | 'switch'>(
    defaultRole === 'switch' ? 'switch' : 'router',
  );
  const [modeTab, setModeTab] = useState<'configuration' | 'operational'>('configuration');
  const [query, setQuery] = useState('');
  const [copiedPath, setCopiedPath] = useState<string | null>(null);

  const entries = useMemo(() => {
    if (!open) return [];
    const root =
      modeTab === 'configuration' ? getCompiledConfigSchema() : getCompiledOperationalSchema();
    return searchSchemaEntries(root, query, role, 60);
  }, [open, modeTab, query, role]);

  if (!open) return null;

  const handleCopy = (text: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(text);
    }
    setCopiedPath(text);
    setTimeout(() => setCopiedPath((prev) => (prev === text ? null : prev)), 1500);
  };

  return (
    <div
      className="modal-backdrop"
      data-testid="cli-reference-modal"
      role="dialog"
      aria-modal="true"
      aria-label="Juniper CLI Explorer Quick Reference"
      onClick={onClose}
    >
      <div className="modal-card cli-ref-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2>Juniper CLI Explorer Reference</h2>
            <p className="muted cli-ref-sub">
              Official MX Router &amp; EX/QFX ELS Switch commands supported in this pure-browser lab
            </p>
          </div>
          <button
            type="button"
            className="terminal-tab-close"
            aria-label="Close CLI reference"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <div className="cli-ref-controls">
          <div className="cli-ref-tabs" role="tablist" aria-label="Device platform">
            <button
              type="button"
              role="tab"
              aria-selected={role === 'router'}
              className={`btn btn-compact ${role === 'router' ? 'btn-primary' : ''}`}
              onClick={() => setRole('router')}
            >
              MX Router
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={role === 'switch'}
              className={`btn btn-compact ${role === 'switch' ? 'btn-primary' : ''}`}
              onClick={() => setRole('switch')}
            >
              EX/QFX ELS Switch
            </button>
          </div>

          <div className="cli-ref-tabs" role="tablist" aria-label="CLI mode">
            <button
              type="button"
              role="tab"
              aria-selected={modeTab === 'configuration'}
              className={`btn btn-compact ${modeTab === 'configuration' ? 'btn-primary' : ''}`}
              onClick={() => setModeTab('configuration')}
            >
              Config (#)
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={modeTab === 'operational'}
              className={`btn btn-compact ${modeTab === 'operational' ? 'btn-primary' : ''}`}
              onClick={() => setModeTab('operational')}
            >
              Operational (&gt;)
            </button>
          </div>

          <input
            type="search"
            className="text-input cli-ref-search"
            data-testid="cli-ref-search"
            placeholder="Search commands (e.g. ospf, bgp, rstp, lacp, vlan, rpf, load)..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoFocus
          />
        </div>

        <div className="cli-ref-list" data-testid="cli-ref-results">
          {entries.length === 0 ? (
            <div className="muted cli-ref-empty">
              No matching CLI Explorer statements for &quot;{query}&quot; on {role}.
            </div>
          ) : (
            entries.map((entry) => {
              const cmdText = modeTab === 'configuration' ? `set ${entry.path}` : entry.path;
              return (
                <div key={`${modeTab}-${entry.path}`} className="cli-ref-row">
                  <div className="cli-ref-main">
                    <code className="mono cli-ref-cmd">{cmdText}</code>
                    <span className="muted cli-ref-help">{entry.help}</span>
                  </div>
                  <div className="cli-ref-meta">
                    {entry.cliExplorerPath && (
                      <span className="mono cli-ref-path">{entry.cliExplorerPath}</span>
                    )}
                    <button
                      type="button"
                      className="btn btn-compact"
                      onClick={() => handleCopy(cmdText)}
                    >
                      {copiedPath === cmdText ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
});

export default CliReferenceModal;
