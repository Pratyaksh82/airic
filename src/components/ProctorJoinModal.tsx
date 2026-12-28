import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Camera,
  CheckCircle2,
  KeyRound,
  Mic,
  ShieldCheck,
  Sparkles,
  UserCheck,
  X
} from 'lucide-react';
import { ExamConfig, ParticipantAttempt, VoiceCalibrationProfile } from '../types/proctor';
import { globalFaceTracker } from '../lib/faceTrackingMediaPipe';
import { AcousticVivaTracker } from '../engines/acousticVivaTracker';

interface ProctorJoinModalProps {
  initialCode?: string;
  acousticTracker: AcousticVivaTracker;
  onJoined: (payload: {
    exam: ExamConfig;
    attempt: ParticipantAttempt;
    webcamActive: boolean;
    micActive: boolean;
    voiceProfile: VoiceCalibrationProfile;
    demoMode: boolean;
  }) => void;
  onClose?: () => void;
}

export const ProctorJoinModal: React.FC<ProctorJoinModalProps> = ({
  initialCode = '',
  acousticTracker,
  onJoined,
  onClose
}) => {
  const [examCode, setExamCode] = useState(initialCode || 'AIR301');
  const [participantId, setParticipantId] = useState('24CS042');
  const [participantName, setParticipantName] = useState('Candidate 01');
  const [step, setStep] = useState<'details' | 'calibrate'>('details');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const [pendingExam, setPendingExam] = useState<ExamConfig | null>(null);
  const [pendingAttempt, setPendingAttempt] = useState<ParticipantAttempt | null>(null);
  const [camOk, setCamOk] = useState(false);
  const [micOk, setMicOk] = useState(false);
  const [faceDetected, setFaceDetected] = useState(false);
  const [voiceProgress, setVoiceProgress] = useState(0);
  const [calibratingVoice, setCalibratingVoice] = useState(false);
  const [voiceProfile, setVoiceProfile] = useState<VoiceCalibrationProfile>(() =>
    acousticTracker.getVoiceProfile()
  );

  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    return () => {
      // Only cleanup if user closes without starting
    };
  }, []);

  const handleLookupAndJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    const code = examCode.trim().toUpperCase();
    const pid = participantId.trim();
    const pname = participantName.trim() || pid;
    if (!code || !pid) {
      setErrorMsg('Please enter both Exam Code and Participant ID.');
      return;
    }

    setLoading(true);
    try {
      const resp = await fetch(`/api/proctor/exams/${encodeURIComponent(code)}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ participantId: pid, participantName: pname })
      });
      const data = await resp.json();
      if (!resp.ok || !data?.exam || !data?.attempt) {
        setErrorMsg(data?.error || 'Exam code not found. Try AIR301 or MCQ45S.');
        setLoading(false);
        return;
      }
      setPendingExam(data.exam);
      setPendingAttempt(data.attempt);
      setStep('calibrate');
      setLoading(false);

      // Start camera & mic check automatically after switching view
      setTimeout(async () => {
        if (videoRef.current) {
          const ok = await globalFaceTracker.startWebcam(videoRef.current, (m) => {
            setFaceDetected(m.isFaceDetected);
          });
          setCamOk(ok);
        }
        const mOk = await acousticTracker.start();
        setMicOk(mOk);
      }, 120);
    } catch {
      setErrorMsg('Unable to reach proctoring server.');
      setLoading(false);
    }
  };

  const handleVoiceSample = () => {
    if (calibratingVoice) return;
    setCalibratingVoice(true);
    setVoiceProgress(0);
    acousticTracker.beginVoiceCalibration();

    let ticks = 0;
    const totalTicks = 24; // ~2.4s sampling
    const timer = window.setInterval(() => {
      ticks++;
      acousticTracker.recordVoiceCalibrationSample();
      setVoiceProgress(Math.round((ticks / totalTicks) * 100));
      if (ticks >= totalTicks) {
        window.clearInterval(timer);
        const prof = acousticTracker.finalizeVoiceCalibration();
        setVoiceProfile(prof);
        setCalibratingVoice(false);
      }
    }, 100);
  };

  const handleStartExam = (demoMode: boolean) => {
    if (!pendingExam || !pendingAttempt) return;
    if (demoMode) {
      globalFaceTracker.stopWebcam();
    }
    onJoined({
      exam: pendingExam,
      attempt: pendingAttempt,
      webcamActive: !demoMode && camOk,
      micActive: !demoMode && micOk,
      voiceProfile,
      demoMode
    });
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Join Proctored Assessment">
      <div className="modal-card">
        <div className="modal-top-row">
          <div>
            <div className="badge-pill cyan">
              <ShieldCheck size={14} />
              <span>AI-Proctored Exam &amp; Viva Portal</span>
            </div>
            <h2>
              {step === 'details' ? 'Join Assessment Session' : 'Hardware & Voice Calibration'}
            </h2>
            <p className="modal-sub">
              {step === 'details'
                ? 'Enter your Exam Code and Participant ID to begin.'
                : `${pendingExam?.title} (${pendingExam?.mode.toUpperCase()})`}
            </p>
          </div>
          {onClose && (
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
              <X size={18} />
            </button>
          )}
        </div>

        {step === 'details' ? (
          <form onSubmit={handleLookupAndJoin} className="custom-ingest-form">
            <div className="quick-test-row" style={{ marginBottom: 4 }}>
              <span className="quick-label">
                <Sparkles size={12} /> Demo Codes:
              </span>
              <button
                type="button"
                className="quick-chip"
                onClick={() => setExamCode('AIR301')}
              >
                AIR301 (Hybrid MCQ + Viva)
              </button>
              <button
                type="button"
                className="quick-chip"
                onClick={() => setExamCode('MCQ45S')}
              >
                MCQ45S (45s/Q Timed)
              </button>
            </div>

            <label className="field-label" style={{ marginBottom: 4 }}>
              Exam Code
              <div className="input-with-icon">
                <KeyRound size={15} className="input-icon" />
                <input
                  type="text"
                  className="text-input padded-left"
                  value={examCode}
                  onChange={(e) => setExamCode(e.target.value.toUpperCase())}
                  placeholder="e.g., AIR301"
                />
              </div>
            </label>

            <div className="hud-row-2">
              <label className="field-label" style={{ marginBottom: 4 }}>
                Participant ID / Roll No.
                <input
                  type="text"
                  className="text-input"
                  value={participantId}
                  onChange={(e) => setParticipantId(e.target.value)}
                  placeholder="e.g., 24CS042"
                />
              </label>

              <label className="field-label" style={{ marginBottom: 4 }}>
                Candidate Name
                <input
                  type="text"
                  className="text-input"
                  value={participantName}
                  onChange={(e) => setParticipantName(e.target.value)}
                  placeholder="Full Name"
                />
              </label>
            </div>

            {errorMsg && <div className="error-banner">{errorMsg}</div>}

            <div className="modal-actions" style={{ marginTop: 10 }}>
              {onClose && (
                <button type="button" className="btn-secondary" onClick={onClose}>
                  Back
                </button>
              )}
              <button type="submit" className="btn-primary" disabled={loading}>
                <span>{loading ? 'Connecting...' : 'Verify & Check Sensors'}</span>
                <ArrowRight size={15} />
              </button>
            </div>
          </form>
        ) : (
          <div className="calibration-step">
            <div className="cal-preview-grid">
              <div className="cal-video-box">
                <video ref={videoRef} muted playsInline className="cal-video" />
                {!camOk && (
                  <div className="cal-video-fallback">
                    <Camera size={22} className="icon-muted" />
                    <span>Camera unavailable or blocked</span>
                  </div>
                )}
                <div className={`cal-pill ${faceDetected ? 'ok' : ''}`}>
                  <span className={`state-dot ${faceDetected ? 'ok' : 'danger'}`} />
                  <span>{faceDetected ? 'Face Locked' : 'Waiting for Face'}</span>
                </div>
              </div>

              <div className="cal-checks">
                <div className="consent-item" style={{ padding: 10 }}>
                  <div className="consent-icon-wrap cyan">
                    <UserCheck size={16} className="icon-cyan" />
                  </div>
                  <div>
                    <strong>Participant: {pendingAttempt?.participantId}</strong>
                    <p>
                      Max Flags: {pendingExam?.maxFlags} ({pendingExam?.flagPolicy === 'flag_and_continue' ? 'Flag & Continue' : 'Auto-Submit'})
                    </p>
                  </div>
                </div>

                <div className="consent-item" style={{ padding: 10 }}>
                  <div className="consent-icon-wrap emerald">
                    <Mic size={16} className="icon-emerald" />
                  </div>
                  <div style={{ width: '100%' }}>
                    <strong>Voice Print Calibration ({micOk ? 'Mic Ready' : 'Mic Off'})</strong>
                    <p>
                      Say: <em>&ldquo;I am ready for my proctored exam&rdquo;</em> so AI distinguishes your voice from external speakers.
                    </p>
                    <div className="voice-cal-row">
                      <button
                        type="button"
                        className="btn-upload-file"
                        onClick={handleVoiceSample}
                        disabled={!micOk || calibratingVoice}
                      >
                        {calibratingVoice
                          ? `Sampling ${voiceProgress}%...`
                          : voiceProfile.calibrated
                          ? `Calibrated (${voiceProfile.baselineF0Mean} Hz)`
                          : 'Record 2.5s Voice Baseline'}
                      </button>
                      {voiceProfile.calibrated && <CheckCircle2 size={16} className="icon-emerald" />}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="modal-actions" style={{ marginTop: 14 }}>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => handleStartExam(true)}
              >
                Simulator Mode (No Cam/Mic)
              </button>
              <button
                type="button"
                className="btn-primary"
                onClick={() => handleStartExam(false)}
              >
                <span>Start Proctored Session</span>
                <ArrowRight size={15} />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
