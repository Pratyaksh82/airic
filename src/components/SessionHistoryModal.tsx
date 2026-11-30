import React from 'react';
import { History, Download, Trash2, X } from 'lucide-react';
import { SavedVivaSession } from '../lib/sessionHistory';

interface SessionHistoryModalProps {
  sessions: SavedVivaSession[];
  onExportSession: (session: SavedVivaSession) => void;
  onClearAll: () => void;
  onClose: () => void;
}

export const SessionHistoryModal: React.FC<SessionHistoryModalProps> = ({
  sessions,
  onExportSession,
  onClearAll,
  onClose
}) => {
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Past Viva Sessions">
      <div className="modal-card wide">
        <div className="modal-top-row">
          <div>
            <div className="badge-pill cyan">
              <History size={14} />
              <span>Saved Candidate Viva Audits</span>
            </div>
            <h2>Faculty Session History ({sessions.length})</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        {sessions.length === 0 ? (
          <div className="empty-history">
            No completed viva sessions saved yet. Finish a defense session to record its audit scorecard automatically.
          </div>
        ) : (
          <div className="history-list">
            {sessions.map((s) => (
              <div key={s.id} className="history-row">
                <div className="history-main">
                  <strong>{s.candidateName}</strong> — <span>{s.projectTitle}</span>
                  <div className="history-meta">
                    {new Date(s.completedAtIso).toLocaleString()} · Mastery {s.overallMastery}% ·{' '}
                    {s.authenticityVerdict} · Counterfactuals: {s.counterfactualCount}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn-export"
                  onClick={() => onExportSession(s)}
                >
                  <Download size={13} />
                  <span>PDF</span>
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="modal-actions">
          {sessions.length > 0 && (
            <button type="button" className="btn-secondary" onClick={onClearAll}>
              <Trash2 size={14} />
              <span>Clear History</span>
            </button>
          )}
          <button type="button" className="btn-primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
