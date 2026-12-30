import { Fragment, memo, useEffect, useRef } from 'react';
import type { GradeReport, LabPreset } from '../engine/types.ts';
import type { LabPopulationStatus } from '../labs/grader.ts';
import { JNCIA_LAB_PRESETS } from '../labs/presets.ts';

export interface LabPanelProps {
  readonly activeLabId?: string;
  readonly gradeReport: GradeReport | null;
  readonly populationStatus?: LabPopulationStatus | null;
  readonly firstDeviceName?: string;
  readonly onOpenFirstDeviceCli?: () => void;
  readonly onLoadPreset: (preset: LabPreset) => void;
  readonly onCheckLab: (preset: LabPreset) => void;
  readonly onClose: () => void;
}

function renderFormattedObjective(text: string) {
  const parts = text.split(/(`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code key={idx} className="inline-code">
          {part.slice(1, -1)}
        </code>
      );
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

export const LabPanel = memo(function LabPanel({
  activeLabId,
  gradeReport,
  populationStatus = null,
  firstDeviceName,
  onOpenFirstDeviceCli,
  onLoadPreset,
  onCheckLab,
  onClose,
}: LabPanelProps) {
  const drawerRef = useRef<HTMLElement>(null);
  const activePreset = JNCIA_LAB_PRESETS.find((p) => p.id === activeLabId);

  useEffect(() => {
    if (!activeLabId) return;
    drawerRef.current?.scrollTo({ top: 0, behavior: 'auto' });
  }, [activeLabId]);

  return (
    <aside ref={drawerRef} className="lab-drawer" aria-label="JNCIA lab scenarios and grader">
      <div className="lab-drawer-header">
        <h2>JNCIA-Junos (JN0-106) Labs</h2>
        <button
          type="button"
          className="btn btn-compact"
          onClick={onClose}
          aria-label="Close labs panel"
        >
          Close
        </button>
      </div>

      {activePreset && (
        <div className="grade-report" data-testid="active-lab-panel">
          <div className="lab-card-top">
            <strong>{activePreset.title}</strong>
            <div className="lab-panel-actions">
              {onOpenFirstDeviceCli && firstDeviceName && (
                <button
                  type="button"
                  className="btn btn-compact"
                  data-testid="open-lab-cli-btn"
                  onClick={onOpenFirstDeviceCli}
                >
                  Open {firstDeviceName} CLI
                </button>
              )}
              <button
                type="button"
                className="btn btn-primary btn-compact"
                data-testid="check-lab-btn"
                onClick={() => onCheckLab(activePreset)}
              >
                Check Lab
              </button>
            </div>
          </div>

          {populationStatus && (
            <div
              className={`population-box ${populationStatus.ok ? 'ok' : 'error'}`}
              data-testid="lab-population-status"
              role="status"
            >
              <div className="population-top">
                <span className={`state-badge ${populationStatus.ok ? 'up' : 'down'}`}>
                  {populationStatus.ok ? 'POPULATED OK' : 'LOAD ISSUE'}
                </span>
                <span className="mono population-counts">
                  {populationStatus.nodeCount}/{populationStatus.expectedNodeCount} devices ·{' '}
                  {populationStatus.linkCount}/{populationStatus.expectedLinkCount} links
                  {populationStatus.rollbackCount > 0
                    ? ` · ${populationStatus.rollbackCount} rollback`
                    : ''}
                </span>
              </div>
              {populationStatus.ok ? (
                <div className="population-devices mono">
                  {populationStatus.deviceSummaries.join(' | ')}
                </div>
              ) : (
                <ul className="population-issues">
                  {populationStatus.issues.map((issue) => (
                    <li key={issue}>{issue}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <ol className="lab-objectives">
            {activePreset.objectives.map((obj) => (
              <li key={obj}>{renderFormattedObjective(obj)}</li>
            ))}
          </ol>

          {gradeReport && gradeReport.labId === activePreset.id && (
            <div data-testid="grade-report">
              <div className={`grade-summary ${gradeReport.passed ? 'pass' : 'fail'}`}>
                <span>
                  {gradeReport.passed
                    ? 'PASS — All checks verified'
                    : gradeReport.score > 0
                      ? 'IN PROGRESS — Keep going'
                      : 'INCOMPLETE — Solve remaining checks'}
                </span>
                <span className="mono">
                  {gradeReport.score}/{gradeReport.total}
                </span>
              </div>
              <div
                className="grade-progress-track"
                role="progressbar"
                aria-valuenow={gradeReport.score}
                aria-valuemin={0}
                aria-valuemax={gradeReport.total}
                aria-label="Lab completion progress"
              >
                <div
                  className={`grade-progress-fill ${gradeReport.passed ? 'pass' : ''}`}
                  style={{
                    width: `${gradeReport.total > 0 ? Math.round((gradeReport.score / gradeReport.total) * 100) : 0}%`,
                  }}
                />
              </div>
              <ul className="grade-list">
                {gradeReport.results.map((item) => {
                  const statusClass = item.passed
                    ? 'pass'
                    : item.pendingCommit
                      ? 'pending'
                      : 'fail';
                  const statusLabel = item.passed
                    ? '[PASS]'
                    : item.pendingCommit
                      ? '[PENDING COMMIT]'
                      : '[FAIL]';
                  return (
                    <li key={item.id} className={`grade-item ${statusClass}`}>
                      <div>
                        <strong>{statusLabel}</strong> {item.description}
                      </div>
                      <div className="muted mono" style={{ fontSize: '11px', marginTop: '2px' }}>
                        {item.detail}
                      </div>
                      {!item.passed && !item.pendingCommit && item.hint && (
                        <div className="grade-hint">Hint: {item.hint}</div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      )}

      {JNCIA_LAB_PRESETS.map((preset) => {
        const isActive = preset.id === activeLabId;
        return (
          <article
            key={preset.id}
            className={`lab-card ${isActive ? 'active' : ''}`}
            data-testid={`preset-card-${preset.id}`}
          >
            <div className="lab-card-top">
              <h3>{preset.title}</h3>
              <span className="exam-pill">{preset.jnciaSection}</span>
            </div>
            <p>{preset.summary}</p>
            <div className="lab-card-top">
              <span className="muted">{preset.difficulty}</span>
              <button
                type="button"
                className="btn btn-compact"
                data-testid={`load-preset-${preset.id}`}
                onClick={() => onLoadPreset(preset)}
              >
                {isActive ? 'Reload Lab' : 'Load Lab'}
              </button>
            </div>
          </article>
        );
      })}
    </aside>
  );
});
