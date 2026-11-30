import React from 'react';
import { Award, CheckCircle2, AlertTriangle, Download, RotateCcw, X, ShieldCheck } from 'lucide-react';
import { ConceptNode } from '../engines/conceptGraph';
import { SavedVivaSession } from '../lib/sessionHistory';

interface VivaSummaryModalProps {
  session: SavedVivaSession;
  onExportPdf: () => void;
  onStartNew: () => void;
  onClose: () => void;
}

export const VivaSummaryModal: React.FC<VivaSummaryModalProps> = ({
  session,
  onExportPdf,
  onStartNew,
  onClose
}) => {
  const verdictClass =
    session.authenticityVerdict === 'High Authenticity'
      ? 'emerald'
      : session.authenticityVerdict === 'Verified with Scaffolding'
      ? 'cyan'
      : 'rose';

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Viva Session Scorecard">
      <div className="modal-card wide">
        <div className="modal-top-row">
          <div>
            <div className={`badge-pill ${verdictClass}`}>
              <ShieldCheck size={14} />
              <span>Viva Complete • {session.authenticityVerdict}</span>
            </div>
            <h2>Defense Scorecard — {session.candidateName}</h2>
            <p className="modal-sub">
              Project: <strong>{session.projectTitle}</strong> · Duration: {Math.round(session.durationSec)}s
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div className="summary-kpi-grid">
          <div className="kpi-box">
            <span className="kpi-label">Technical Mastery</span>
            <strong className="kpi-val cyan">{session.overallMastery}%</strong>
          </div>
          <div className="kpi-box">
            <span className="kpi-label">Mean Recall Load</span>
            <strong className="kpi-val">{session.meanCognitiveLoad}/100</strong>
          </div>
          <div className="kpi-box">
            <span className="kpi-label">Mean Reading Anomaly</span>
            <strong className={`kpi-val ${session.meanReadingAnomaly >= 52 ? 'rose' : 'emerald'}`}>
              {session.meanReadingAnomaly}/100
            </strong>
          </div>
          <div className="kpi-box">
            <span className="kpi-label">Counterfactual Pivots</span>
            <strong className="kpi-val amber">{session.counterfactualCount}</strong>
          </div>
        </div>

        <div className="summary-node-list">
          {session.nodes.map((node: ConceptNode) => (
            <div key={node.id} className="summary-node-row">
              {node.status === 'verified' ? (
                <CheckCircle2 size={16} className="icon-emerald" />
              ) : node.status === 'flagged' ? (
                <AlertTriangle size={16} className="icon-rose" />
              ) : (
                <Award size={16} className="icon-cyan" />
              )}
              <div className="summary-node-info">
                <strong>{node.title}</strong>
                <span>{node.askedQuestions.length} probes · Status: {node.status.toUpperCase()}</span>
              </div>
              <div className="summary-node-score">{node.masteryScore}%</div>
            </div>
          ))}
        </div>

        <div className="modal-actions">
          <button type="button" className="btn-secondary" onClick={onStartNew}>
            <RotateCcw size={15} />
            <span>Start New Defense</span>
          </button>
          <button type="button" className="btn-primary" onClick={onExportPdf}>
            <Download size={15} />
            <span>Download Full PDF Audit</span>
          </button>
        </div>
      </div>
    </div>
  );
};
