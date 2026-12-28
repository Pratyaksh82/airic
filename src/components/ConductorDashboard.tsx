import React, { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  Camera,
  Check,
  Clock,
  Copy,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  Flag,
  Plus,
  QrCode,
  Radio,
  Sparkles,
  Trash2,
  Upload,
  Users,
  Volume2,
  X
} from 'lucide-react';
import {
  ExamConfig,
  ExamMode,
  McqQuestion,
  ParticipantAttempt,
  ProctorFlagEvent,
  QuestionDifficulty,
  QuestionDrawMode,
  TimerMode
} from '../types/proctor';
import { exportProctorEvidencePdf } from '../lib/vivaReportPdf';
import { SAMPLE_CSV_TEMPLATE, parseImportedQuestions } from '../lib/questionImport';

interface ConductorDashboardProps {
  onBackToViva?: () => void;
  onPreviewExam?: (exam: ExamConfig) => void;
}

export const ConductorDashboard: React.FC<ConductorDashboardProps> = ({
  onPreviewExam
}) => {
  const [tab, setTab] = useState<'monitor' | 'create'>('monitor');
  const [exams, setExams] = useState<ExamConfig[]>([]);
  const [selectedExamId, setSelectedExamId] = useState<string>('all');
  const [attempts, setAttempts] = useState<ParticipantAttempt[]>([]);
  const [selectedAttemptId, setSelectedAttemptId] = useState<string | null>(null);
  const [sseConnected, setSseConnected] = useState(false);
  const [liveAlert, setLiveAlert] = useState<ProctorFlagEvent | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [qrModalExam, setQrModalExam] = useState<ExamConfig | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [importFeedback, setImportFeedback] = useState<string>('');
  const [pasteModalOpen, setPasteModalOpen] = useState(false);
  const [pasteRawText, setPasteRawText] = useState('');
  const [extractingDoc, setExtractingDoc] = useState(false);
  const importFileRef = useRef<HTMLInputElement | null>(null);
  const docFileRef = useRef<HTMLInputElement | null>(null);

  // Create Exam Form State
  const [title, setTitle] = useState('CS-402: Operating Systems & Concurrency');
  const [mode, setMode] = useState<ExamMode>('hybrid');
  const [timerMode, setTimerMode] = useState<TimerMode>('global');
  const [durationMin, setDurationMin] = useState(15);
  const [perQuestionSec, setPerQuestionSec] = useState(45);
  const [maxFlags, setMaxFlags] = useState(5);
  const [shuffleQuestions, setShuffleQuestions] = useState(true);
  const [shuffleOptions, setShuffleOptions] = useState(true);
  const [drawMode, setDrawMode] = useState<QuestionDrawMode>('all');
  const [drawCount, setDrawCount] = useState(5);
  const [bpEasy, setBpEasy] = useState(2);
  const [bpMedium, setBpMedium] = useState(2);
  const [bpHard, setBpHard] = useState(1);
  const [projectNotes, setProjectNotes] = useState('');
  const [aiGenCount, setAiGenCount] = useState(4);
  const [generatingMcqs, setGeneratingMcqs] = useState(false);
  const [creatingExam, setCreatingExam] = useState(false);
  const [createdExamBanner, setCreatedExamBanner] = useState<ExamConfig | null>(null);

  const [questions, setQuestions] = useState<McqQuestion[]>([
    {
      id: 'draft-1',
      prompt: 'Which condition is NOT one of the four Coffman conditions required for a deadlock?',
      options: [
        'Preemptive scheduling priority boost',
        'Mutual exclusion',
        'Hold and wait',
        'Circular wait'
      ],
      correctIndex: 0,
      topic: 'Deadlocks',
      difficulty: 'medium'
    }
  ]);

  const loadSnapshot = useCallback(async () => {
    try {
      const [examsResp, monResp] = await Promise.all([
        fetch('/api/proctor/exams'),
        fetch(`/api/proctor/exams/${encodeURIComponent(selectedExamId || 'all')}/monitor`)
      ]);
      if (examsResp.ok) {
        const eData = await examsResp.json();
        if (Array.isArray(eData?.exams)) setExams(eData.exams);
      }
      if (monResp.ok) {
        const mData = await monResp.json();
        if (Array.isArray(mData?.attempts)) {
          setAttempts(mData.attempts);
          setSelectedAttemptId((prev) => prev || mData.attempts[0]?.id || null);
        }
      }
    } catch {
      // Ignore network hiccup
    }
  }, [selectedExamId]);

  useEffect(() => {
    loadSnapshot();
  }, [loadSnapshot]);

  // Real-time SSE subscription for live flags, screenshots & participant updates
  useEffect(() => {
    if (typeof EventSource === 'undefined') return;
    const es = new EventSource('/api/proctor/stream');

    es.addEventListener('connected', () => setSseConnected(true));
    es.onerror = () => setSseConnected(false);

    const upsertAttempt = (att: ParticipantAttempt) => {
      if (!att) return;
      setAttempts((prev) => {
        const idx = prev.findIndex((a) => a.id === att.id);
        if (idx === -1) return [att, ...prev];
        const next = [...prev];
        next[idx] = att;
        return next;
      });
    };

    es.addEventListener('attempt_joined', (ev) => {
      const data = JSON.parse((ev as MessageEvent).data || '{}');
      if (data.attempt) upsertAttempt(data.attempt);
    });

    es.addEventListener('attempt_progress', (ev) => {
      const data = JSON.parse((ev as MessageEvent).data || '{}');
      if (data.attempt) upsertAttempt(data.attempt);
    });

    es.addEventListener('attempt_submitted', (ev) => {
      const data = JSON.parse((ev as MessageEvent).data || '{}');
      if (data.attempt) upsertAttempt(data.attempt);
    });

    es.addEventListener('flag_recorded', (ev) => {
      const data = JSON.parse((ev as MessageEvent).data || '{}');
      if (data.attempt) {
        upsertAttempt(data.attempt);
        setSelectedAttemptId((prev) => prev || data.attempt.id);
      }
      if (data.flag) {
        setLiveAlert(data.flag);
        setTimeout(() => setLiveAlert((p) => (p?.id === data.flag.id ? null : p)), 6000);
      }
    });

    es.addEventListener('flag_updated', (ev) => {
      const data = JSON.parse((ev as MessageEvent).data || '{}');
      if (data.attempt) {
        upsertAttempt(data.attempt);
      }
    });

    es.addEventListener('exam_created', (ev) => {
      const data = JSON.parse((ev as MessageEvent).data || '{}');
      if (data.exam) {
        setExams((prev) => [data.exam, ...prev.filter((e) => e.id !== data.exam.id)]);
      }
    });

    es.addEventListener('exam_deleted', (ev) => {
      const data = JSON.parse((ev as MessageEvent).data || '{}');
      if (data.examId) {
        setExams((prev) => prev.filter((e) => e.id !== data.examId && e.code !== data.examId));
        setSelectedExamId((cur) => (cur === data.examId ? 'all' : cur));
      }
    });

    return () => {
      es.close();
      setSseConnected(false);
    };
  }, []);

  const visibleAttempts =
    selectedExamId === 'all'
      ? attempts
      : attempts.filter((a) => a.examId === selectedExamId);

  const selectedAttempt =
    visibleAttempts.find((a) => a.id === selectedAttemptId) || visibleAttempts[0] || null;

  const selectedExamForBanner =
    selectedExamId !== 'all'
      ? exams.find((e) => e.id === selectedExamId) || exams[0]
      : exams[0];

  const handleCopy = (label: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(label);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const handleOpenQr = async (exam: ExamConfig) => {
    const joinUrl = `${window.location.origin}/?exam=${exam.code}`;
    try {
      const url = await QRCode.toDataURL(joinUrl, {
        width: 240,
        margin: 2,
        color: { dark: '#0f172a', light: '#ffffff' }
      });
      setQrDataUrl(url);
      setQrModalExam(exam);
    } catch {
      setQrDataUrl('');
      setQrModalExam(exam);
    }
  };

  const handleDeleteExam = async (examId: string) => {
    const resp = await fetch(`/api/proctor/exams/${encodeURIComponent(examId)}`, {
      method: 'DELETE'
    });
    if (resp.ok) {
      setExams((prev) => prev.filter((e) => e.id !== examId && e.code !== examId));
      setSelectedExamId('all');
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const parsed = parseImportedQuestions(text, file.name);
    if (parsed.length > 0) {
      setQuestions((prev) => [...prev.filter((q) => q.prompt.trim()), ...parsed]);
      setImportFeedback(`Imported ${parsed.length} questions from ${file.name}`);
    } else {
      setImportFeedback(`Could not parse MCQs from ${file.name}. Try CSV, JSON, or Aiken format.`);
    }
    e.target.value = '';
    setTimeout(() => setImportFeedback(''), 4000);
  };

  const handleDownloadCsvTemplate = () => {
    const blob = new Blob([SAMPLE_CSV_TEMPLATE], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'chetana_mcq_template.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSyllabusUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setExtractingDoc(true);
    try {
      const base64Data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      const resp = await fetch('/api/proctor/extract-document', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName: file.name, base64Data })
      });
      const data = await resp.json();
      if (resp.ok && data?.text) {
        setProjectNotes(String(data.text).slice(0, 12000));
        setImportFeedback(
          `Extracted ${String(data.text).length} chars from ${file.name}${data.pages ? ` (${data.pages} pages)` : ''}. Click Auto-Generate MCQs!`
        );
      } else {
        setImportFeedback(data?.error || `Could not extract text from ${file.name}.`);
      }
    } catch {
      setImportFeedback(`Failed to read ${file.name}.`);
    } finally {
      setExtractingDoc(false);
      e.target.value = '';
      setTimeout(() => setImportFeedback(''), 5000);
    }
  };

  const previewParsedPaste = pasteRawText.trim()
    ? parseImportedQuestions(pasteRawText, 'pasted.txt')
    : [];

  const handleCommitPaste = () => {
    if (previewParsedPaste.length === 0) return;
    setQuestions((prev) => [...prev.filter((q) => q.prompt.trim()), ...previewParsedPaste]);
    setImportFeedback(`Added ${previewParsedPaste.length} parsed questions from pasted text.`);
    setPasteRawText('');
    setPasteModalOpen(false);
    setTimeout(() => setImportFeedback(''), 4000);
  };

  const buildDraftExamConfig = (): ExamConfig => {
    const validQs = questions.filter((q) => q.prompt.trim());
    return {
      id: `preview-${Date.now()}`,
      code: 'PREVIEW',
      title: title || 'Draft Preview Assessment',
      mode,
      timerMode,
      durationSec: durationMin * 60,
      perQuestionSec,
      maxFlags,
      flagPolicy: 'flag_and_continue',
      shuffleQuestions,
      shuffleOptions,
      drawMode,
      drawCount,
      difficultyBlueprint: { easy: bpEasy, medium: bpMedium, hard: bpHard },
      projectTitle: title,
      projectNotes,
      createdAtIso: new Date().toISOString(),
      questions: validQs
    };
  };

  const tierCounts = questions.reduce(
    (acc, q) => {
      const d = q.difficulty || 'medium';
      acc[d]++;
      return acc;
    },
    { easy: 0, medium: 0, hard: 0 }
  );

  const handleAddBlankQuestion = () => {
    setQuestions((prev) => [
      ...prev,
      {
        id: `draft-${Date.now()}`,
        prompt: '',
        options: ['', '', '', ''],
        correctIndex: 0,
        topic: ''
      }
    ]);
  };

  const handleGenerateMcqs = async () => {
    if (!projectNotes.trim()) return;
    setGeneratingMcqs(true);
    try {
      const resp = await fetch('/api/proctor/generate-mcqs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          rawText: projectNotes,
          count: aiGenCount
        })
      });
      if (resp.ok) {
        const data = await resp.json();
        if (Array.isArray(data?.questions) && data.questions.length > 0) {
          setQuestions((prev) => [...prev.filter((q) => q.prompt.trim()), ...data.questions]);
        }
      }
    } finally {
      setGeneratingMcqs(false);
    }
  };

  const handleCreateExam = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingExam(true);
    try {
      const resp = await fetch('/api/proctor/exams', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          mode,
          timerMode,
          durationSec: durationMin * 60,
          perQuestionSec,
          maxFlags,
          flagPolicy: 'flag_and_continue',
          shuffleQuestions,
          shuffleOptions,
          drawMode,
          drawCount,
          difficultyBlueprint: { easy: bpEasy, medium: bpMedium, hard: bpHard },
          projectTitle: title,
          projectNotes,
          questions: mode === 'viva' ? [] : questions.filter((q) => q.prompt.trim())
        })
      });
      if (resp.ok) {
        const data = await resp.json();
        if (data?.exam) {
          setCreatedExamBanner(data.exam);
          setSelectedExamId(data.exam.id);
          setTab('monitor');
        }
      }
    } finally {
      setCreatingExam(false);
    }
  };

  return (
    <div className="conductor-shell">
      {/* Conductor Sub-Header */}
      <div className="conductor-header">
        <div>
          <h1 className="conductor-title">Conductor Proctoring Control Center</h1>
          <p className="conductor-sub">
            Manage timed MCQ &amp; AI Viva exams, set flag thresholds, and inspect real-time webcam evidence.
          </p>
        </div>

        <div className="conductor-header-right">
          <div className={`sse-pill ${sseConnected ? 'live' : ''}`}>
            <Radio size={13} />
            <span>{sseConnected ? 'Live Stream Active' : 'Connecting Stream...'}</span>
          </div>

          <div className="hud-tabs" style={{ width: 290 }}>
            <span
              className="hud-tab-glider"
              style={{ transform: tab === 'create' ? 'translateX(100%)' : 'translateX(0%)' }}
            />
            <button
              type="button"
              className={`hud-tab ${tab === 'monitor' ? 'active' : ''}`}
              onClick={() => setTab('monitor')}
            >
              <Users size={13} />
              <span>Live Monitor</span>
              <span className="tab-count">{visibleAttempts.length}</span>
            </button>
            <button
              type="button"
              className={`hud-tab ${tab === 'create' ? 'active' : ''}`}
              onClick={() => setTab('create')}
            >
              <Plus size={13} />
              <span>Create Exam</span>
            </button>
          </div>
        </div>
      </div>

      {/* Real-time incoming violation alert banner */}
      {liveAlert && (
        <div className="conductor-live-alert">
          <AlertTriangle size={16} className="icon-rose" />
          <div className="alert-copy">
            <strong>
              Live Flag · {liveAlert.participantId} ({liveAlert.participantName})
            </strong>
            <span>{liveAlert.reason}</span>
          </div>
          {liveAlert.screenshotUrl && (
            <img
              src={liveAlert.screenshotUrl}
              alt="Live violation capture"
              className="alert-thumb"
            />
          )}
        </div>
      )}

      {tab === 'monitor' ? (
        <div className="conductor-monitor-grid">
          {/* Left: Exam Selector + Participant Grid */}
          <div className="monitor-list-col">
            <div className="hud-card share-exam-bar">
              <div className="share-left">
                <label className="mono-sub">Filter Assessment</label>
                <select
                  className="text-input compact-select"
                  value={selectedExamId}
                  onChange={(e) => setSelectedExamId(e.target.value)}
                >
                  <option value="all">All Assessments ({attempts.length} participants)</option>
                  {exams.map((ex) => (
                    <option key={ex.id} value={ex.id}>
                      {ex.title} [{ex.code}] · {ex.mode.toUpperCase()}
                    </option>
                  ))}
                </select>
              </div>

              {selectedExamForBanner && (
                <div className="share-right">
                  <div className="invite-code-pill">
                    <span>Code:</span>
                    <strong>{selectedExamForBanner.code}</strong>
                  </div>
                  <button
                    type="button"
                    className="btn-upload-file"
                    onClick={() => handleOpenQr(selectedExamForBanner)}
                    title="Show scannable QR code for mobile candidates"
                  >
                    <QrCode size={13} />
                    <span>QR Code</span>
                  </button>
                  {onPreviewExam && selectedExamForBanner.questions.length > 0 && (
                    <button
                      type="button"
                      className="btn-upload-file"
                      onClick={() => onPreviewExam(selectedExamForBanner)}
                      title="Preview this exam as a student"
                    >
                      <Eye size={13} />
                      <span>Preview</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn-upload-file"
                    onClick={() =>
                      handleCopy(
                        'link',
                        `${window.location.origin}/?exam=${selectedExamForBanner.code}`
                      )
                    }
                  >
                    {copiedKey === 'link' ? <Check size={13} /> : <Copy size={13} />}
                    <span>{copiedKey === 'link' ? 'Copied Link' : 'Copy Link'}</span>
                  </button>
                  {selectedExamId !== 'all' && (
                    <button
                      type="button"
                      className="icon-btn danger-hover"
                      onClick={() => handleDeleteExam(selectedExamForBanner.id)}
                      title="Delete selected exam"
                      aria-label="Delete selected exam"
                    >
                      <Trash2 size={15} />
                    </button>
                  )}
                </div>
              )}
            </div>

            {createdExamBanner && (
              <div className="created-banner">
                <Sparkles size={15} className="icon-cyan" />
                <span>
                  Exam published! Share join code <strong>{createdExamBanner.code}</strong> with candidates.
                </span>
              </div>
            )}

            {visibleAttempts.length === 0 ? (
              <div className="hud-card empty-monitor">
                <Users size={28} className="icon-muted" />
                <strong>No participants joined yet</strong>
                <p>
                  Share code <strong>{selectedExamForBanner?.code || 'AIR301'}</strong> or switch to{' '}
                  <strong>Participant Portal</strong> in the header to test a live candidate session.
                </p>
              </div>
            ) : (
              <div className="participant-cards-grid">
                {visibleAttempts.map((att) => {
                  const pct = Math.min(100, Math.round((att.flagCount / Math.max(1, att.maxFlags)) * 100));
                  const isSelected = selectedAttempt?.id === att.id;
                  return (
                    <button
                      key={att.id}
                      type="button"
                      className={`participant-card ${isSelected ? 'selected' : ''} ${
                        att.flagLimitReached ? 'flagged' : ''
                      }`}
                      onClick={() => setSelectedAttemptId(att.id)}
                    >
                      <div className="p-card-top">
                        <div>
                          <div className="p-id-badge">{att.participantId}</div>
                          <div className="p-name">{att.participantName}</div>
                        </div>
                        <span
                          className={`pattern-badge ${
                            att.flagLimitReached
                              ? 'danger'
                              : att.status === 'submitted'
                              ? 'ok'
                              : 'info'
                          }`}
                        >
                          {att.flagLimitReached
                            ? 'FLAGGED'
                            : att.status === 'submitted'
                            ? 'SUBMITTED'
                            : 'LIVE'}
                        </span>
                      </div>

                      <div className="p-meta-row">
                        <span>
                          Progress: {att.answeredCount}/{att.totalQuestions || 'Viva'}
                        </span>
                        <span>
                          Flags: <strong>{att.flagCount}/{att.maxFlags}</strong>
                        </span>
                      </div>

                      <div className="meter-track" style={{ margin: '6px 0' }}>
                        <div
                          className={`meter-fill ${
                            att.flagLimitReached ? 'rose' : att.flagCount > 0 ? 'amber' : 'cyan'
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>

                      <div className="p-status-line">{att.latestStatusText}</div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right: Selected Participant Forensic Evidence Inspector */}
          <div className="hud-card evidence-inspector">
            {!selectedAttempt ? (
              <div className="empty-monitor">
                <Camera size={24} className="icon-muted" />
                <span>Select a participant to inspect live flags &amp; screenshots.</span>
              </div>
            ) : (
              <>
                <div className="evidence-head">
                  <div>
                    <div className="hud-title-wrap">
                      <span>{selectedAttempt.participantName}</span>
                      <span className="mono-chip">{selectedAttempt.participantId}</span>
                    </div>
                    <div className="mono-sub">
                      Exam {selectedAttempt.examCode} · Flags {selectedAttempt.flagCount}/{selectedAttempt.maxFlags}
                      {typeof selectedAttempt.mcqScore === 'number'
                        ? ` · MCQ ${selectedAttempt.mcqScore}/${selectedAttempt.mcqTotal}`
                        : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn-export"
                    onClick={() => {
                      const ex =
                        exams.find((e) => e.id === selectedAttempt.examId) ||
                        selectedExamForBanner;
                      if (ex) exportProctorEvidencePdf(ex, selectedAttempt);
                    }}
                  >
                    <Download size={13} />
                    <span>Evidence PDF</span>
                  </button>
                </div>

                <div className="evidence-timeline">
                  {selectedAttempt.flags.length === 0 ? (
                    <div className="log-empty">
                      No suspicious activity flagged for {selectedAttempt.participantId}.
                    </div>
                  ) : (
                    [...selectedAttempt.flags].reverse().map((flag) => (
                      <div key={flag.id} className={`evidence-item ${flag.severity}`}>
                        <div className="evidence-item-head">
                          <span className={`pattern-badge ${flag.severity === 'medium' ? 'info' : 'danger'}`}>
                            {flag.type.replace(/_/g, ' ')}
                          </span>
                          <span className="mono-time">
                            {flag.elapsedSec}s · {new Date(flag.timestampIso).toLocaleTimeString()}
                          </span>
                        </div>
                        <div className="evidence-reason">{flag.reason}</div>
                        {flag.audioUrl && (
                          <div className="evidence-audio-box">
                            <div className="mono-sub" style={{ display: 'flex', alignItems: 'center', gap: 5, marginBottom: 4 }}>
                              <Volume2 size={12} />
                              <span>Captured Voice Clip (3.5s)</span>
                            </div>
                            <audio controls src={flag.audioUrl} className="evidence-audio" />
                          </div>
                        )}
                        {flag.screenshotUrl && (
                          <a
                            href={flag.screenshotUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="evidence-img-link"
                          >
                            <img
                              src={flag.screenshotUrl}
                              alt={`Flag evidence for ${flag.participantId}`}
                              className="evidence-img"
                            />
                          </a>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      ) : (
        /* Create Exam Tab */
        <form onSubmit={handleCreateExam} className="create-exam-grid">
          <div className="hud-card create-settings-col">
            <div className="hud-card-label">
              <Clock size={14} />
              <span>Exam Rules, Timers &amp; Flag Policy</span>
            </div>

            <label className="field-label" style={{ marginBottom: 10 }}>
              Assessment Title
              <input
                type="text"
                className="text-input"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
              />
            </label>

            <div className="hud-row-2" style={{ marginBottom: 10 }}>
              <label className="field-label" style={{ marginBottom: 0 }}>
                Assessment Mode
                <select
                  className="text-input"
                  value={mode}
                  onChange={(e) => setMode(e.target.value as ExamMode)}
                >
                  <option value="mcq">MCQ Exam Only</option>
                  <option value="viva">AI Oral Viva Only</option>
                  <option value="hybrid">Hybrid (MCQ + AI Viva)</option>
                </select>
              </label>

              <label className="field-label" style={{ marginBottom: 0 }}>
                Timer Enforcement
                <select
                  className="text-input"
                  value={timerMode}
                  onChange={(e) => setTimerMode(e.target.value as TimerMode)}
                >
                  <option value="global">Whole Exam Timer</option>
                  <option value="per_question">Per-Question Timer</option>
                </select>
              </label>
            </div>

            <div className="hud-row-2" style={{ marginBottom: 10 }}>
              {timerMode === 'global' ? (
                <label className="field-label" style={{ marginBottom: 0 }}>
                  Total Duration (minutes)
                  <input
                    type="number"
                    min={1}
                    max={180}
                    className="text-input"
                    value={durationMin}
                    onChange={(e) => setDurationMin(Number(e.target.value) || 1)}
                  />
                </label>
              ) : (
                <label className="field-label" style={{ marginBottom: 0 }}>
                  Seconds Per Question
                  <input
                    type="number"
                    min={10}
                    max={300}
                    className="text-input"
                    value={perQuestionSec}
                    onChange={(e) => setPerQuestionSec(Number(e.target.value) || 30)}
                  />
                </label>
              )}

              <label className="field-label" style={{ marginBottom: 0 }}>
                Allowed Flags (Flag &amp; Continue)
                <input
                  type="number"
                  min={1}
                  max={25}
                  className="text-input"
                  value={maxFlags}
                  onChange={(e) => setMaxFlags(Number(e.target.value) || 3)}
                />
              </label>
            </div>

            <div className="toggle-checks-row">
              <label className="checkbox-pill">
                <input
                  type="checkbox"
                  checked={shuffleQuestions}
                  onChange={(e) => setShuffleQuestions(e.target.checked)}
                />
                <span>Shuffle Questions</span>
              </label>
              <label className="checkbox-pill">
                <input
                  type="checkbox"
                  checked={shuffleOptions}
                  onChange={(e) => setShuffleOptions(e.target.checked)}
                />
                <span>Shuffle A/B/C/D</span>
              </label>
            </div>

            <div className="pool-strategy-box">
              <label className="field-label" style={{ marginBottom: 8 }}>
                Question Pool &amp; Difficulty Strategy
                <select
                  className="text-input"
                  value={drawMode}
                  onChange={(e) => setDrawMode(e.target.value as QuestionDrawMode)}
                >
                  <option value="all">Deliver All Bank Questions ({questions.length})</option>
                  <option value="random_draw">Random Subset Draw per Student</option>
                  <option value="difficulty_blueprint">Balanced Difficulty Blueprint</option>
                </select>
              </label>

              {drawMode === 'random_draw' && (
                <label className="field-label" style={{ marginBottom: 0 }}>
                  Questions Drawn per Student (from {questions.length} in bank)
                  <input
                    type="number"
                    min={1}
                    max={Math.max(1, questions.length)}
                    className="text-input"
                    value={drawCount}
                    onChange={(e) => setDrawCount(Number(e.target.value) || 1)}
                  />
                </label>
              )}

              {drawMode === 'difficulty_blueprint' && (
                <div>
                  <div className="mono-sub" style={{ marginBottom: 6 }}>
                    Available in Bank: {tierCounts.easy} Easy · {tierCounts.medium} Med · {tierCounts.hard} Hard
                  </div>
                  <div className="blueprint-grid">
                    <label className="field-label" style={{ marginBottom: 0 }}>
                      Easy
                      <input
                        type="number"
                        min={0}
                        className="text-input"
                        value={bpEasy}
                        onChange={(e) => setBpEasy(Number(e.target.value) || 0)}
                      />
                    </label>
                    <label className="field-label" style={{ marginBottom: 0 }}>
                      Medium
                      <input
                        type="number"
                        min={0}
                        className="text-input"
                        value={bpMedium}
                        onChange={(e) => setBpMedium(Number(e.target.value) || 0)}
                      />
                    </label>
                    <label className="field-label" style={{ marginBottom: 0 }}>
                      Hard
                      <input
                        type="number"
                        min={0}
                        className="text-input"
                        value={bpHard}
                        onChange={(e) => setBpHard(Number(e.target.value) || 0)}
                      />
                    </label>
                  </div>
                </div>
              )}
            </div>

            <div className="ai-mcq-box">
              <div className="form-header-row" style={{ marginBottom: 6, flexWrap: 'wrap' }}>
                <span className="form-section-title">
                  <Sparkles size={14} className="icon-cyan" />
                  Syllabus / PDF / Notes → AI MCQs
                </span>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <input
                    ref={docFileRef}
                    type="file"
                    accept=".pdf,.docx,.txt,.md"
                    className="hidden-file-input"
                    onChange={handleSyllabusUpload}
                  />
                  <button
                    type="button"
                    className="btn-upload-file"
                    onClick={() => docFileRef.current?.click()}
                    disabled={extractingDoc}
                    title="Upload PDF, Word (.docx), or text syllabus"
                  >
                    <FileText size={12} />
                    <span>{extractingDoc ? 'Reading...' : 'Upload PDF/DOCX'}</span>
                  </button>
                  <input
                    type="number"
                    min={1}
                    max={15}
                    className="text-input"
                    style={{ width: 58, padding: '4px 8px' }}
                    value={aiGenCount}
                    onChange={(e) => setAiGenCount(Number(e.target.value) || 4)}
                    title="Number of questions to generate"
                  />
                </div>
              </div>
              <textarea
                className="textarea-input"
                rows={4}
                value={projectNotes}
                onChange={(e) => setProjectNotes(e.target.value)}
                placeholder="Upload a PDF/DOCX above or paste lecture notes / code architecture to auto-generate MCQs..."
              />
              <button
                type="button"
                className="btn-secondary"
                style={{ marginTop: 8, width: '100%', justifyContent: 'center' }}
                onClick={handleGenerateMcqs}
                disabled={generatingMcqs || !projectNotes.trim()}
              >
                <Sparkles size={14} />
                <span>{generatingMcqs ? 'Generating MCQs...' : 'Auto-Generate MCQs from Material'}</span>
              </button>
            </div>

            <div className="hud-row-2" style={{ marginTop: 14 }}>
              {onPreviewExam && mode !== 'viva' && (
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ justifyContent: 'center' }}
                  disabled={questions.filter((q) => q.prompt.trim()).length === 0}
                  onClick={() => onPreviewExam(buildDraftExamConfig())}
                >
                  <Eye size={14} />
                  <span>Preview as Student</span>
                </button>
              )}
              <button
                type="submit"
                className="btn-primary"
                style={{ justifyContent: 'center', gridColumn: onPreviewExam && mode !== 'viva' ? undefined : '1 / -1' }}
                disabled={creatingExam || !title.trim()}
              >
                <Flag size={15} />
                <span>{creatingExam ? 'Publishing...' : 'Publish Exam'}</span>
              </button>
            </div>
          </div>

          {/* Right: Question Authoring List */}
          <div className="hud-card create-questions-col">
            <div className="form-header-row" style={{ marginBottom: 10, flexWrap: 'wrap' }}>
              <div className="hud-card-label" style={{ marginBottom: 0 }}>
                <span>MCQ Question Bank ({questions.length})</span>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <input
                  ref={importFileRef}
                  type="file"
                  accept=".csv,.json,.txt"
                  className="hidden-file-input"
                  onChange={handleImportFile}
                />
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ padding: '5px 10px', fontSize: 11.5 }}
                  onClick={handleDownloadCsvTemplate}
                  title="Download sample CSV format"
                >
                  <FileSpreadsheet size={13} />
                  <span>CSV Template</span>
                </button>
                <button
                  type="button"
                  className="btn-upload-file"
                  onClick={() => setPasteModalOpen(true)}
                  title="Paste Aiken / quiz text directly"
                >
                  <FileText size={13} />
                  <span>Paste Text</span>
                </button>
                <button
                  type="button"
                  className="btn-upload-file"
                  onClick={() => importFileRef.current?.click()}
                  title="Import CSV, JSON, or Aiken TXT questions"
                >
                  <Upload size={13} />
                  <span>Import File</span>
                </button>
                <button
                  type="button"
                  className="btn-upload-file"
                  onClick={handleAddBlankQuestion}
                >
                  <Plus size={13} />
                  <span>Add Question</span>
                </button>
              </div>
            </div>

            {importFeedback && (
              <div className="created-banner" style={{ marginBottom: 10 }}>
                <Sparkles size={14} className="icon-cyan" />
                <span>{importFeedback}</span>
              </div>
            )}

            <div className="draft-questions-scroll">
              {questions.map((q, qIdx) => (
                <div key={q.id} className="draft-q-card">
                  <div className="form-header-row">
                    <span className="concept-kicker">Q{qIdx + 1}</span>
                    <select
                      className="text-input diff-select"
                      value={q.difficulty || 'medium'}
                      onChange={(e) =>
                        setQuestions((prev) =>
                          prev.map((item, idx) =>
                            idx === qIdx
                              ? { ...item, difficulty: e.target.value as QuestionDifficulty }
                              : item
                          )
                        )
                      }
                      title="Question difficulty tier"
                    >
                      <option value="easy">Easy</option>
                      <option value="medium">Medium</option>
                      <option value="hard">Hard</option>
                    </select>
                    <input
                      type="text"
                      className="text-input"
                      style={{ flex: 1, padding: '5px 9px' }}
                      placeholder="Topic tag (optional)"
                      value={q.topic || ''}
                      onChange={(e) =>
                        setQuestions((prev) =>
                          prev.map((item, idx) =>
                            idx === qIdx ? { ...item, topic: e.target.value } : item
                          )
                        )
                      }
                    />
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() =>
                        setQuestions((prev) => prev.filter((_, idx) => idx !== qIdx))
                      }
                      aria-label="Remove question"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>

                  <textarea
                    className="textarea-input"
                    rows={2}
                    placeholder="Enter question prompt..."
                    value={q.prompt}
                    onChange={(e) =>
                      setQuestions((prev) =>
                        prev.map((item, idx) =>
                          idx === qIdx ? { ...item, prompt: e.target.value } : item
                        )
                      )
                    }
                  />

                  <div className="draft-options-grid">
                    {q.options.map((opt, oIdx) => (
                      <div key={oIdx} className="draft-opt-row">
                        <input
                          type="radio"
                          name={`correct-${q.id}`}
                          checked={q.correctIndex === oIdx}
                          onChange={() =>
                            setQuestions((prev) =>
                              prev.map((item, idx) =>
                                idx === qIdx ? { ...item, correctIndex: oIdx } : item
                              )
                            )
                          }
                          title="Mark as correct option"
                        />
                        <input
                          type="text"
                          className="text-input"
                          style={{ padding: '6px 9px' }}
                          placeholder={`Option ${String.fromCharCode(65 + oIdx)}`}
                          value={opt}
                          onChange={(e) =>
                            setQuestions((prev) =>
                              prev.map((item, idx) => {
                                if (idx !== qIdx) return item;
                                const nextOpts = [...item.options];
                                nextOpts[oIdx] = e.target.value;
                                return { ...item, options: nextOpts };
                              })
                            )
                          }
                        />
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </form>
      )}

      {pasteModalOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Paste Quiz Text">
          <div className="modal-card wide">
            <div className="modal-top-row">
              <div>
                <div className="badge-pill cyan">
                  <FileText size={14} />
                  <span>Direct Quiz Text Parser (Aiken / CSV / JSON)</span>
                </div>
                <h2>Paste Questions &amp; Preview</h2>
                <p className="modal-sub">
                  Paste plain-text MCQs (e.g., Question, A. ..., B. ..., ANSWER: A) to parse instantly.
                </p>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setPasteModalOpen(false)}
                aria-label="Close paste parser"
              >
                <X size={16} />
              </button>
            </div>

            <textarea
              className="textarea-input"
              rows={7}
              value={pasteRawText}
              onChange={(e) => setPasteRawText(e.target.value)}
              placeholder={`Example:\nWhich data structure uses LIFO?\nA. Queue\nB. Stack\nC. Heap\nD. Graph\nANSWER: B\nDIFFICULTY: easy`}
            />

            <div className="form-header-row" style={{ marginTop: 10 }}>
              <span className="mono-sub">
                {previewParsedPaste.length > 0
                  ? `Detected ${previewParsedPaste.length} valid MCQ(s) ready to add`
                  : 'Waiting for formatted questions...'}
              </span>
              <div className="modal-actions" style={{ marginTop: 0 }}>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setPasteModalOpen(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={previewParsedPaste.length === 0}
                  onClick={handleCommitPaste}
                >
                  <Plus size={14} />
                  <span>Add {previewParsedPaste.length} Question(s)</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {qrModalExam && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Exam QR Code">
          <div className="modal-card" style={{ maxWidth: 380, textAlign: 'center' }}>
            <div className="modal-top-row" style={{ alignItems: 'center' }}>
              <div className="badge-pill cyan">
                <QrCode size={14} />
                <span>Scan to Join on Mobile / PC</span>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setQrModalExam(null)}
                aria-label="Close QR modal"
              >
                <X size={16} />
              </button>
            </div>
            <h2 style={{ fontSize: 18, marginBottom: 4 }}>{qrModalExam.title}</h2>
            <p className="modal-sub" style={{ marginBottom: 14 }}>
              Exam Code: <strong>{qrModalExam.code}</strong>
            </p>
            {qrDataUrl && (
              <div className="qr-frame">
                <img src={qrDataUrl} alt={`QR code for ${qrModalExam.code}`} className="qr-img" />
              </div>
            )}
            <div className="mono-sub" style={{ wordBreak: 'break-all', marginTop: 10 }}>
              {`${window.location.origin}/?exam=${qrModalExam.code}`}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
