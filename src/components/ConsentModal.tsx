import React from 'react';
import { ShieldCheck, Eye, Mic, Lock, ArrowRight, ClipboardCheck, LayoutDashboard } from 'lucide-react';

interface ConsentModalProps {
  onAccept: (candidateName: string) => void;
  onStartDemoOnly: (candidateName: string) => void;
  onJoinExam?: () => void;
  onOpenConductor?: () => void;
}

export const ConsentModal: React.FC<ConsentModalProps> = ({
  onAccept,
  onStartDemoOnly,
  onJoinExam,
  onOpenConductor
}) => {
  const [name, setName] = React.useState('Candidate 01');

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="consent-title">
      <div className="modal-card">
        <div className="modal-header">
          <div className="badge-pill cyan">
            <ShieldCheck size={14} />
            <span>AIRIC Ethics &amp; Biometric Privacy Notice</span>
          </div>
          <h2 id="consent-title">Welcome to Chetana VivaGuard</h2>
          <p className="modal-sub">
            Closed-Loop Project Defense &amp; Cognitive Authentication System
          </p>
        </div>

        <div className="consent-grid">
          <div className="consent-item">
            <div className="consent-icon-wrap cyan">
              <Eye size={17} className="icon-cyan" />
            </div>
            <div>
              <strong>100% On-Device Ocular Kinematics</strong>
              <p>
                MediaPipe landmark &amp; gaze tracking runs locally in browser RAM. Zero raw video frames are stored or sent to any server.
              </p>
            </div>
          </div>
          <div className="consent-item">
            <div className="consent-icon-wrap emerald">
              <Mic size={17} className="icon-emerald" />
            </div>
            <div>
              <strong>Fair Dual-Axis Assessment</strong>
              <p>
                Separates natural thinking pauses (upward recall) from off-screen reading sweeps so nervousness is never falsely penalized.
              </p>
            </div>
          </div>
          <div className="consent-item">
            <div className="consent-icon-wrap amber">
              <Lock size={17} className="icon-amber" />
            </div>
            <div>
              <strong>Patent-Pending Closed Loop</strong>
              <p>
                Every viva generates fresh, project-specific follow-up questions with zero recycled question banks.
              </p>
            </div>
          </div>
        </div>

        <label className="field-label">
          Candidate Name / Roll ID
          <input
            type="text"
            className="text-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Enter your name or roll number"
          />
        </label>

        <div className="modal-actions">
          <button
            type="button"
            className="btn-secondary"
            onClick={() => onStartDemoOnly(name.trim() || 'Demo Candidate')}
          >
            Run Simulator Mode (No Webcam)
          </button>
          <button
            type="button"
            className="btn-primary"
            onClick={() => onAccept(name.trim() || 'Candidate 01')}
          >
            <span>I Consent &amp; Enable Live Sensors</span>
            <ArrowRight size={16} />
          </button>
        </div>

        {(onJoinExam || onOpenConductor) && (
          <div className="consent-portal-links">
            {onJoinExam && (
              <button type="button" className="portal-link-pill" onClick={onJoinExam}>
                <ClipboardCheck size={14} />
                <span>Join Proctored MCQ / Hybrid Exam</span>
              </button>
            )}
            {onOpenConductor && (
              <button type="button" className="portal-link-pill" onClick={onOpenConductor}>
                <LayoutDashboard size={14} />
                <span>Open Conductor Live Monitor</span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
