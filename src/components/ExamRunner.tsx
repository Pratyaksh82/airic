import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Bookmark,
  Camera,
  CheckCircle2,
  Clock,
  Flag,
  Maximize2,
  ShieldAlert,
  Sparkles,
  Volume2
} from 'lucide-react';
import {
  ExamConfig,
  ParticipantAttempt,
  ProctorFlagEvent
} from '../types/proctor';
import { FaceTrackingMetrics, globalFaceTracker } from '../lib/faceTrackingMediaPipe';
import { OcularKinematicsTracker, SimulationScenario, generateSyntheticOcularSample } from '../engines/ocularKinematics';
import { CognitiveFrictionEngine } from '../engines/cognitiveFrictionEngine';
import { AcousticVivaTracker } from '../engines/acousticVivaTracker';
import {
  DetectedViolationSignal,
  ProctorWatchdog,
  captureForensicScreenshot
} from '../engines/proctorMonitor';

interface ExamRunnerProps {
  exam: ExamConfig;
  initialAttempt: ParticipantAttempt;
  webcamActive: boolean;
  demoMode: boolean;
  previewMode?: boolean;
  acousticTracker: AcousticVivaTracker;
  onProceedToHybridViva: (
    updatedAttempt: ParticipantAttempt,
    mcqResult: { score: number; total: number; weakTopics: string[] }
  ) => void;
  onExitExam: () => void;
}

export const ExamRunner: React.FC<ExamRunnerProps> = ({
  exam,
  initialAttempt,
  webcamActive,
  demoMode,
  previewMode = false,
  acousticTracker,
  onProceedToHybridViva,
  onExitExam
}) => {
  const [attempt, setAttempt] = useState<ParticipantAttempt>(initialAttempt);
  const [displayPos, setDisplayPos] = useState(0);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [markedIds, setMarkedIds] = useState<Record<string, boolean>>({});
  const [toastAlert, setToastAlert] = useState<ProctorFlagEvent | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submittedResult, setSubmittedResult] = useState<{
    score: number;
    total: number;
    weakTopics: string[];
  } | null>(null);
  const [simScenario, setSimScenario] = useState<SimulationScenario>('none');
  const [audioMutedAlert, setAudioMutedAlert] = useState(false);
  const [liveDetections, setLiveDetections] = useState<{
    faceCount: number;
    objects: string[];
    voiceActive: boolean;
  }>({ faceCount: 1, objects: [], voiceActive: false });

  // Timers
  const [globalRemainingSec, setGlobalRemainingSec] = useState(() =>
    Math.max(0, Math.round((initialAttempt.expiresAtMs - Date.now()) / 1000))
  );
  const [questionRemainingSec, setQuestionRemainingSec] = useState(exam.perQuestionSec);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const faceMetricsRef = useRef<FaceTrackingMetrics | null>(null);
  const ocularRef = useRef(new OcularKinematicsTracker());
  const frictionRef = useRef(new CognitiveFrictionEngine());
  const watchdogRef = useRef(new ProctorWatchdog());
  const displayPosRef = useRef(displayPos);
  displayPosRef.current = displayPos;

  const questionOrder =
    attempt.questionOrder.length > 0
      ? attempt.questionOrder
      : exam.questions.map((_, i) => i);
  const totalExamQuestions = questionOrder.length;

  const activeOrigIdx = questionOrder[displayPos] ?? 0;
  const activeQuestion = exam.questions[activeOrigIdx];
  const optionOrder =
    attempt.optionOrders?.[activeOrigIdx]?.length === activeQuestion?.options.length
      ? attempt.optionOrders[activeOrigIdx]
      : (activeQuestion?.options || []).map((_, i) => i);

  const reportFlag = useCallback(
    async (signal: DetectedViolationSignal) => {
      if (previewMode) return;
      const qIdx = displayPosRef.current;
      const screenshotDataUrl = captureForensicScreenshot(videoRef.current, {
        participantId: attempt.participantId,
        examCode: exam.code,
        reason: signal.reason,
        questionIndex: qIdx
      });

      try {
        const resp = await fetch('/api/proctor/flags', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            attemptId: attempt.id,
            examId: exam.id,
            participantId: attempt.participantId,
            participantName: attempt.participantName,
            type: signal.type,
            severity: signal.severity,
            reason: signal.reason,
            questionIndex: qIdx,
            screenshotDataUrl,
            faceCount: signal.faceCount,
            detectedObjects: signal.detectedObjects,
            audioPeakRms: signal.audioPeakRms,
            detectedF0: signal.detectedF0
          })
        });
        if (resp.ok) {
          const data = await resp.json();
          if (data?.attempt) {
            setAttempt(data.attempt);
          }
          if (data?.flag) {
            setToastAlert(data.flag);
            setTimeout(() => setToastAlert((prev) => (prev?.id === data.flag.id ? null : prev)), 5500);

            if (signal.type === 'external_voice' || signal.type === 'speech_during_mcq') {
              acousticTracker.captureAudioSnippet(3500).then((audioDataUrl) => {
                if (!audioDataUrl) return;
                fetch(`/api/proctor/flags/${encodeURIComponent(data.flag.id)}/audio`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ audioDataUrl })
                }).catch(() => {});
              });
            }
          }
        }
      } catch {
        // Local UI update fallback if offline
      }
    },
    [acousticTracker, attempt.id, attempt.participantId, attempt.participantName, exam.code, exam.id, previewMode]
  );

  // Attach webcam stream to PIP video
  useEffect(() => {
    if (previewMode || !webcamActive || demoMode || !videoRef.current) return;
    globalFaceTracker.startWebcam(videoRef.current, (m) => {
      faceMetricsRef.current = m;
    });
  }, [previewMode, webcamActive, demoMode]);

  // Continuous Proctoring Sensor Loop (4 Hz evaluation)
  useEffect(() => {
    if (submittedResult || previewMode) return;

    const timer = window.setInterval(() => {
      const now = performance.now();
      const rawOcular =
        simScenario !== 'none'
          ? generateSyntheticOcularSample(simScenario, now)
          : faceMetricsRef.current?.rawOcular ?? {
              timestampMs: now,
              faceDetected: demoMode ? true : false,
              headPose: { yawDeg: 0, pitchDeg: 0, rollDeg: 0 },
              irisGaze: { x: 0, y: 0 },
              blendshapes: {
                lookInLeft: 0,
                lookOutLeft: 0,
                lookInRight: 0,
                lookOutRight: 0,
                lookUp: 0,
                lookDown: 0,
                blinkLeft: 0,
                blinkRight: 0
              }
            };

      const ocularOut = ocularRef.current.processSample(rawOcular);
      const acousticSnap = acousticTracker.getSnapshot();
      const frictionOut = frictionRef.current.evaluate(ocularOut, acousticSnap);
      const audioTel = acousticTracker.getAudioTelemetry();

      const faceMetrics: FaceTrackingMetrics | null =
        simScenario !== 'none'
          ? {
              yawDeg: ocularOut.headYawDeg,
              pitchDeg: ocularOut.headPitchDeg,
              rollDeg: ocularOut.headRollDeg,
              leftEyeBlink: 0,
              rightEyeBlink: 0,
              jawOpen: 0,
              mouthSmile: 0,
              isFaceDetected: ocularOut.faceDetected,
              faceCount: ocularOut.faceDetected ? 1 : 0,
              personCount: ocularOut.faceDetected ? 1 : 0,
              detectedObjects: [],
              cameraObstructed: false
            }
          : faceMetricsRef.current;

      setLiveDetections({
        faceCount: faceMetrics?.faceCount ?? (ocularOut.faceDetected ? 1 : 0),
        objects: faceMetrics?.detectedObjects ?? [],
        voiceActive: audioTel.isVoiced
      });

      // Only trigger sensor watchdog if live webcam is active or simulator scenario is selected
      if (webcamActive || simScenario !== 'none') {
        const signal = watchdogRef.current.evaluate({
          nowMs: now,
          allowCandidateSpeech: false,
          face: faceMetrics,
          ocular: ocularOut,
          friction: frictionOut,
          audio: audioTel
        });
        if (signal) {
          reportFlag(signal);
        }
      }
    }, 250);

    return () => window.clearInterval(timer);
  }, [acousticTracker, demoMode, reportFlag, simScenario, submittedResult, webcamActive]);

  // Browser anti-cheat listeners (tab switch, focus loss, copy/paste block)
  useEffect(() => {
    if (submittedResult || previewMode) return;

    const onVisibility = () => {
      if (document.hidden) {
        const sig = watchdogRef.current.recordBrowserViolation(
          'tab_switch',
          'Candidate switched browser tab or minimized window'
        );
        if (sig) reportFlag(sig);
      }
    };
    const onBlur = () => {
      const sig = watchdogRef.current.recordBrowserViolation(
        'tab_switch',
        'Exam window lost focus'
      );
      if (sig) reportFlag(sig);
    };
    const onFullscreenChange = () => {
      if (!document.fullscreenElement) {
        const sig = watchdogRef.current.recordBrowserViolation(
          'fullscreen_exit',
          'Candidate exited fullscreen exam mode'
        );
        if (sig) reportFlag(sig);
      }
    };
    const blockClipboard = (e: ClipboardEvent) => {
      e.preventDefault();
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('copy', blockClipboard);
    document.addEventListener('paste', blockClipboard);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      document.removeEventListener('copy', blockClipboard);
      document.removeEventListener('paste', blockClipboard);
    };
  }, [reportFlag, submittedResult]);

  // Periodic progress heartbeat
  useEffect(() => {
    if (submittedResult || previewMode) return;
    const hb = window.setInterval(() => {
      fetch(`/api/proctor/attempts/${encodeURIComponent(attempt.id)}/progress`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentQuestionIndex: displayPosRef.current,
          answeredCount: Object.keys(answers).length,
          latestStatusText: `Answering Q${displayPosRef.current + 1}/${totalExamQuestions}`
        })
      }).catch(() => {});
    }, 5000);
    return () => window.clearInterval(hb);
  }, [answers, attempt.id, previewMode, submittedResult, totalExamQuestions]);

  const handleSubmitExam = useCallback(async () => {
    if (submitting || submittedResult) return;
    if (previewMode) {
      let score = 0;
      const weakTopics: string[] = [];
      questionOrder.forEach((origIdx) => {
        const q = exam.questions[origIdx];
        if (!q) return;
        if (answers[q.id] === q.correctIndex) score++;
        else if (q.topic && !weakTopics.includes(q.topic)) weakTopics.push(q.topic);
      });
      setSubmittedResult({ score, total: totalExamQuestions, weakTopics });
      return;
    }
    setSubmitting(true);
    try {
      const resp = await fetch(`/api/proctor/attempts/${encodeURIComponent(attempt.id)}/progress`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          submit: true,
          keepOpenForViva: exam.mode === 'hybrid',
          currentQuestionIndex: displayPosRef.current,
          answeredCount: Object.keys(answers).length,
          answers
        })
      });
      const data = await resp.json();
      const updatedAttempt = data?.attempt || attempt;
      setAttempt(updatedAttempt);

      const breakdown = data?.mcqResult?.breakdown || [];
      const weakTopics = Array.from(
        new Set(
          breakdown
            .filter((b: any) => !b.isCorrect && b.topic)
            .map((b: any) => String(b.topic))
        )
      ) as string[];

      setSubmittedResult({
        score: data?.mcqResult?.score ?? 0,
        total: data?.mcqResult?.total ?? totalExamQuestions,
        weakTopics
      });
    } catch {
      setSubmittedResult({ score: 0, total: totalExamQuestions, weakTopics: [] });
    } finally {
      setSubmitting(false);
    }
  }, [answers, attempt, exam.mode, exam.questions, previewMode, questionOrder, submittedResult, submitting, totalExamQuestions]);

  // Countdown Timers
  useEffect(() => {
    if (submittedResult) return;
    const t = window.setInterval(() => {
      const remGlobal = Math.max(0, Math.round((attempt.expiresAtMs - Date.now()) / 1000));
      setGlobalRemainingSec(remGlobal);

      if (exam.timerMode === 'global' && remGlobal <= 0) {
        handleSubmitExam();
        return;
      }

      if (exam.timerMode === 'per_question') {
        setQuestionRemainingSec((prev) => {
          if (prev <= 1) {
            if (displayPosRef.current < totalExamQuestions - 1) {
              setDisplayPos((p) => p + 1);
              return exam.perQuestionSec;
            }
            handleSubmitExam();
            return 0;
          }
          return prev - 1;
        });
      }
    }, 1000);
    return () => window.clearInterval(t);
  }, [attempt.expiresAtMs, exam.perQuestionSec, exam.timerMode, handleSubmitExam, submittedResult, totalExamQuestions]);

  const formatClock = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const requestFullscreen = () => {
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      document.documentElement.requestFullscreen().catch(() => {});
    }
  };

  if (submittedResult) {
    return (
      <div className="exam-shell">
        <div className="modal-card wide" style={{ margin: 'auto' }}>
          <div className="modal-top-row">
            <div>
              <div className={`badge-pill ${attempt.flagLimitReached ? 'rose' : 'emerald'}`}>
                <CheckCircle2 size={14} />
                <span>
                  {attempt.flagLimitReached
                    ? `Exam Submitted — Flagged for Review (${attempt.flagCount}/${attempt.maxFlags})`
                    : 'Proctored MCQ Assessment Completed'}
                </span>
              </div>
              <h2>{exam.title}</h2>
              <p className="modal-sub">
                Participant: <strong>{attempt.participantId}</strong> ({attempt.participantName})
              </p>
            </div>
          </div>

          <div className="summary-kpi-grid">
            <div className="kpi-box">
              <span className="kpi-label">MCQ Score</span>
              <strong className="kpi-val cyan">
                {submittedResult.score} / {submittedResult.total}
              </strong>
            </div>
            <div className="kpi-box">
              <span className="kpi-label">Accuracy</span>
              <strong className="kpi-val emerald">
                {submittedResult.total > 0
                  ? Math.round((submittedResult.score / submittedResult.total) * 100)
                  : 0}
                %
              </strong>
            </div>
            <div className="kpi-box">
              <span className="kpi-label">Flags Recorded</span>
              <strong className={`kpi-val ${attempt.flagLimitReached ? 'rose' : 'amber'}`}>
                {attempt.flagCount} / {attempt.maxFlags}
              </strong>
            </div>
            <div className="kpi-box">
              <span className="kpi-label">Mode</span>
              <strong className="kpi-val">{exam.mode.toUpperCase()}</strong>
            </div>
          </div>

          <div className="modal-actions" style={{ marginTop: 18 }}>
            <button type="button" className="btn-secondary" onClick={onExitExam}>
              Return to Portal
            </button>
            {exam.mode === 'hybrid' && (
              <button
                type="button"
                className="btn-primary"
                onClick={() => onProceedToHybridViva(attempt, submittedResult)}
              >
                <Sparkles size={15} />
                <span>Proceed to Chetana AI Oral Viva</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="exam-shell">
      {/* Top Distraction-Free Exam Header */}
      <header className="exam-topbar">
        <div className="brand-group">
          <div className="brand-mark">CV</div>
          <div className="brand-copy">
            <div className="brand-title">{exam.title}</div>
            <div className="brand-sub">
              ID: {attempt.participantId} · Code: {exam.code} · {exam.mode.toUpperCase()}
            </div>
          </div>
        </div>

        <div className="exam-status-strip">
          <div className={`timer-pill ${(exam.timerMode === 'per_question' ? questionRemainingSec : globalRemainingSec) <= 15 ? 'urgent' : ''}`}>
            <Clock size={14} />
            <span>
              {exam.timerMode === 'per_question'
                ? `Q Timer: ${formatClock(questionRemainingSec)}`
                : `Remaining: ${formatClock(globalRemainingSec)}`}
            </span>
          </div>

          <div className={`flag-counter-pill ${attempt.flagLimitReached ? 'danger' : attempt.flagCount > 0 ? 'warn' : ''}`}>
            <Flag size={13} />
            <span>
              Flags: {attempt.flagCount} / {attempt.maxFlags}
            </span>
          </div>

          <button
            type="button"
            className="tool-btn"
            onClick={requestFullscreen}
            title="Enter Fullscreen"
          >
            <Maximize2 size={14} />
            <span>Fullscreen</span>
          </button>

          {previewMode && (
            <button type="button" className="btn-export" onClick={onExitExam}>
              <span>Exit Preview</span>
            </button>
          )}
        </div>
      </header>

      {previewMode && (
        <div className="created-banner" style={{ borderRadius: 0, justifyContent: 'center' }}>
          <Sparkles size={14} className="icon-cyan" />
          <span>
            <strong>Conductor Preview Mode:</strong> Testing timed student flow ({totalExamQuestions} drawn from {exam.questions.length} bank questions). Proctoring flags are paused.
          </span>
        </div>
      )}

      {/* Flag & Continue Warning Banner */}
      {attempt.flagLimitReached && (
        <div className="flag-limit-banner">
          <ShieldAlert size={16} />
          <span>
            Flag limit ({attempt.maxFlags}) reached. Your session has been marked for Conductor review with captured evidence — please continue and submit your exam.
          </span>
        </div>
      )}

      {/* Real-Time Toast Notification on Flag */}
      {toastAlert && (
        <div className="proctor-toast" role="alert">
          <AlertTriangle size={16} className="icon-rose" />
          <div>
            <strong>Proctoring Flag Logged ({attempt.flagCount}/{attempt.maxFlags})</strong>
            <div>{toastAlert.reason}</div>
          </div>
        </div>
      )}

      <div className="exam-workspace">
        {/* Main Question Card */}
        <section className="exam-question-col">
          {activeQuestion && (
            <div className="exam-question-card" key={activeQuestion.id}>
              <div className="exam-q-head">
                <span className="concept-kicker">
                  Question {displayPos + 1} of {totalExamQuestions}
                </span>
                {activeQuestion.difficulty && (
                  <span className={`diff-pill ${activeQuestion.difficulty}`}>
                    {activeQuestion.difficulty.toUpperCase()}
                  </span>
                )}
                {activeQuestion.topic && (
                  <span className="tradeoff-tag">{activeQuestion.topic}</span>
                )}
                <button
                  type="button"
                  className={`code-toggle-btn ${markedIds[activeQuestion.id] ? 'marked' : ''}`}
                  onClick={() =>
                    setMarkedIds((prev) => ({
                      ...prev,
                      [activeQuestion.id]: !prev[activeQuestion.id]
                    }))
                  }
                >
                  <Bookmark size={13} />
                  <span>{markedIds[activeQuestion.id] ? 'Marked' : 'Mark for Review'}</span>
                </button>
              </div>

              <h2 className="exam-q-prompt">{activeQuestion.prompt}</h2>

              <div className="exam-options-list">
                {optionOrder.map((origOptIdx, visualIdx) => {
                  const optText = activeQuestion.options[origOptIdx];
                  const selected = answers[activeQuestion.id] === origOptIdx;
                  const letter = String.fromCharCode(65 + visualIdx);
                  return (
                    <button
                      key={origOptIdx}
                      type="button"
                      className={`exam-option-btn ${selected ? 'selected' : ''}`}
                      onClick={() =>
                        setAnswers((prev) => ({ ...prev, [activeQuestion.id]: origOptIdx }))
                      }
                    >
                      <span className="opt-letter">{letter}</span>
                      <span className="opt-text">{optText}</span>
                    </button>
                  );
                })}
              </div>

              <div className="exam-nav-row">
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={exam.timerMode === 'per_question' || displayPos === 0}
                  onClick={() => setDisplayPos((p) => Math.max(0, p - 1))}
                >
                  <ArrowLeft size={15} />
                  <span>Previous</span>
                </button>

                {displayPos < totalExamQuestions - 1 ? (
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={() => {
                      setDisplayPos((p) => p + 1);
                      if (exam.timerMode === 'per_question') {
                        setQuestionRemainingSec(exam.perQuestionSec);
                      }
                    }}
                  >
                    <span>Next Question</span>
                    <ArrowRight size={15} />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={handleSubmitExam}
                    disabled={submitting}
                  >
                    <CheckCircle2 size={15} />
                    <span>{submitting ? 'Submitting...' : 'Submit Exam'}</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </section>

        {/* Compact Proctoring Sidebar */}
        <aside className="exam-side-col">
          {/* Self-view Camera PIP + Live AI Indicators */}
          <div className="hud-card">
            <div className="hud-card-label">
              <Camera size={13} />
              <span>AI Proctoring Active</span>
              <span className="mono-chip">
                {liveDetections.faceCount === 1 ? 'FACE OK' : `${liveDetections.faceCount} FACES`}
              </span>
            </div>

            <div className="exam-pip-wrap">
              <video
                ref={videoRef}
                muted
                playsInline
                className={`pip-video ${webcamActive && !demoMode ? 'visible' : 'hidden'}`}
              />
              {(!webcamActive || demoMode) && (
                <div className="pip-placeholder">
                  <span>{demoMode ? 'Simulator Active' : 'Camera Initializing'}</span>
                </div>
              )}
            </div>

            <div className="sensor-badge-row">
              <span className={`sensor-chip ${liveDetections.voiceActive ? 'alert' : 'ok'}`}>
                <Volume2 size={11} />
                {liveDetections.voiceActive ? 'Voice Detected' : 'Audio Quiet'}
              </span>
              <span className={`sensor-chip ${liveDetections.objects.length > 0 ? 'alert' : 'ok'}`}>
                {liveDetections.objects.length > 0
                  ? `Obj: ${liveDetections.objects.join(', ')}`
                  : 'No Devices'}
              </span>
            </div>

            {demoMode && (
              <div className="sim-demo-box">
                <div className="mono-sub" style={{ marginBottom: 5 }}>
                  Test Proctoring Flags (Demo Mode):
                </div>
                <div className="sim-pills">
                  <button
                    type="button"
                    className="sim-pill"
                    onClick={() =>
                      reportFlag({
                        type: 'device_detected',
                        severity: 'critical',
                        reason: 'Simulated: Cell phone detected in frame',
                        detectedObjects: ['cell phone']
                      })
                    }
                  >
                    Phone Flag
                  </button>
                  <button
                    type="button"
                    className="sim-pill"
                    onClick={() =>
                      reportFlag({
                        type: 'external_voice',
                        severity: 'critical',
                        reason: 'Simulated: External speaker voice detected (238 Hz)',
                        audioPeakRms: 0.34,
                        detectedF0: 238
                      })
                    }
                  >
                    Other Voice
                  </button>
                  <button
                    type="button"
                    className="sim-pill"
                    onClick={() => setSimScenario('reading_offscreen')}
                  >
                    Reading Sweep
                  </button>
                  <button
                    type="button"
                    className="sim-pill"
                    onClick={() => setSimScenario('none')}
                  >
                    Clear Sim
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Question Palette */}
          <div className="hud-card">
            <div className="hud-card-label">
              <span>Question Palette</span>
              <span className="mono-chip">
                {Object.keys(answers).length}/{totalExamQuestions}
              </span>
            </div>
            <div className="q-palette-grid">
              {questionOrder.map((origIdx, idx) => {
                const q = exam.questions[origIdx];
                const isAns = answers[q.id] !== undefined;
                const isMarked = Boolean(markedIds[q.id]);
                const isCur = idx === displayPos;
                return (
                  <button
                    key={q.id}
                    type="button"
                    disabled={exam.timerMode === 'per_question'}
                    className={`q-num-btn ${isCur ? 'current' : ''} ${isAns ? 'answered' : ''} ${
                      isMarked ? 'marked' : ''
                    }`}
                    onClick={() => setDisplayPos(idx)}
                  >
                    {idx + 1}
                  </button>
                );
              })}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
};
