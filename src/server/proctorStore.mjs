/**
 * File-backed Proctoring Store & Real-Time SSE Pub/Sub (ESM)
 *
 * Persists ExamConfigs, ParticipantAttempts, Flag Events, and JPEG Evidence
 * Screenshots under <cwd>/data/proctor/ and streams live events via SSE.
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

const DEFAULT_EXAMS = [
  {
    id: 'exam-cs301-hybrid',
    code: 'AIR301',
    title: 'CS-301: Distributed Systems & AI Viva',
    mode: 'hybrid',
    timerMode: 'global',
    durationSec: 600,
    perQuestionSec: 45,
    maxFlags: 5,
    flagPolicy: 'flag_and_continue',
    shuffleQuestions: true,
    shuffleOptions: true,
    projectTitle: 'Distributed Auth & Redis Cache Service',
    projectNotes:
      'Cache-aside Redis fallback, JWT stateless verification with revocation blocklist, and sliding-window login rate limiter.',
    createdAtIso: '2026-12-28T00:00:00.000Z',
    questions: [
      {
        id: 'q1',
        prompt:
          'In a cache-aside pattern with Redis and PostgreSQL, what happens if a hot key expires while 500 concurrent requests arrive simultaneously?',
        options: [
          'A cache stampede (thundering herd) hits the database unless mitigated by locking or request coalescing',
          'Redis automatically reconstructs the missing key from WAL logs',
          'PostgreSQL converts the SELECT into an asynchronous pub/sub stream',
          'The JWT secret rotates to prevent stale reads'
        ],
        correctIndex: 0,
        topic: 'Cache-Aside Fallback & Failover',
        explanation: 'Simultaneous cache misses cause a thundering herd directly against the primary DB.'
      },
      {
        id: 'q2',
        prompt:
          'Why is a Redis blocklist checked by jti claim when instant logout is required for JWT authentication?',
        options: [
          'Because pure stateless JWTs remain valid until their exp timestamp unless explicitly revoked',
          'Because JWT payloads are encrypted with AES-GCM and cannot be read on the server',
          'Because Redis is required to compute HMAC-SHA256 signatures',
          'Because browsers strip Authorization headers after 60 seconds'
        ],
        correctIndex: 0,
        topic: 'JWT Statelessness vs. Instant Revocation',
        explanation: 'Stateless JWTs cannot be invalidated early without server-side revocation state.'
      },
      {
        id: 'q3',
        prompt:
          'What edge case occurs in a naive Redis INCR + EXPIRE fixed-window rate limiter if the process crashes right after INCR?',
        options: [
          'The key persists without a TTL, permanently locking out that IP until manual cleanup',
          'Redis automatically drops the counter after 10 seconds',
          'The client IP is promoted to admin bypass mode',
          'PostgreSQL rolls back the previous authentication query'
        ],
        correctIndex: 0,
        topic: 'Sliding-Window Login Rate Limiter',
        explanation: 'Non-atomic INCR followed by EXPIRE can leave a key without expiration if interrupted.'
      },
      {
        id: 'q4',
        prompt:
          'Which defense prevents horizontal reading sweeps from passing undetected while still allowing natural upward thinking pauses?',
        options: [
          'Dual-axis cognitive friction separating upward I-DT aversion from rhythmic horizontal saccades and blink suppression',
          'Disabling the microphone whenever the candidate looks away',
          'Blocking all keyboard input during oral examination',
          'Evaluating only total speaking time in seconds'
        ],
        correctIndex: 0,
        topic: 'Dual-Axis Cognitive Friction',
        explanation: 'Upward thinking aversion is normal recall effort, whereas rhythmic horizontal sweeps indicate off-screen reading.'
      },
      {
        id: 'q5',
        prompt:
          'Why should parameterized SQL queries ($1 placeholders) be paired with sanitized public API errors?',
        options: [
          'To stop SQL injection while preventing internal table/column names from leaking in stack traces',
          'To bypass connection pooling overhead on high-traffic endpoints',
          'To allow client browsers to cache raw database rows safely',
          'To convert relational tables into Redis hashes automatically'
        ],
        correctIndex: 0,
        topic: 'Parameterized Queries & Error Leakage',
        explanation: 'Parameterized queries block injection and error masking avoids exposing schema internals.'
      }
    ]
  },
  {
    id: 'exam-ai101-timed',
    code: 'MCQ45S',
    title: 'AI-101: Rapid Per-Question Proctored Quiz',
    mode: 'mcq',
    timerMode: 'per_question',
    durationSec: 180,
    perQuestionSec: 45,
    maxFlags: 3,
    flagPolicy: 'flag_and_continue',
    shuffleQuestions: false,
    shuffleOptions: true,
    createdAtIso: '2026-12-28T00:00:00.000Z',
    questions: [
      {
        id: 'r1',
        prompt:
          'Which signal most reliably indicates a second person may be assisting a candidate during a silent MCQ exam?',
        options: [
          'Multiple faces detected in frame or speech with a different F0 pitch profile than calibrated baseline',
          'A single natural eye blink lasting 150ms',
          'Looking slightly upward for 1 second while thinking',
          'Maintaining steady posture centered in the camera frame'
        ],
        correctIndex: 0,
        topic: 'Multi-Modal Proctoring'
      },
      {
        id: 'r2',
        prompt:
          'Why does per-question countdown enforcement reduce search-engine cheating compared to an open global timer?',
        options: [
          'Each question locks automatically on expiry, leaving insufficient time to transcribe and search externally',
          'It lowers webcam frame rate to 1 FPS',
          'It disables JavaScript event listeners on the client',
          'It stores answers inside browser cookies instead of memory'
        ],
        correctIndex: 0,
        topic: 'Exam Integrity Design'
      },
      {
        id: 'r3',
        prompt:
          'In browser-based privacy-preserving proctoring, when should a webcam frame be transmitted to the conductor?',
        options: [
          'Only as a timestamped forensic screenshot when a suspicious event crosses its duration threshold',
          'Continuously at 60 FPS uncompressed raw video for every candidate',
          'Only after the candidate deletes their browser history',
          'Never, even when unauthorized devices or multiple faces appear'
        ],
        correctIndex: 0,
        topic: 'Privacy-First Evidence Capture'
      }
    ]
  }
];

function sanitizeSegment(raw) {
  return String(raw || 'unknown')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 64) || 'unknown';
}

function generateExamCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += chars[crypto.randomInt(0, chars.length)];
  }
  return out;
}

function seededShuffle(length, seedStr) {
  const arr = Array.from({ length }, (_, i) => i);
  let hash = 2166136261;
  for (let i = 0; i < seedStr.length; i++) {
    hash ^= seedStr.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  for (let i = arr.length - 1; i > 0; i--) {
    hash ^= hash << 13;
    hash ^= hash >>> 17;
    hash ^= hash << 5;
    const j = Math.abs(hash) % (i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export class ProctorStore {
  constructor(baseDir = path.resolve(process.cwd(), 'data', 'proctor')) {
    this.baseDir = baseDir;
    this.storeFile = path.join(baseDir, 'store.json');
    this.evidenceDir = path.join(baseDir, 'evidence');
    this.sseClients = new Set();
    this.state = { exams: [], attempts: [] };
    this.load();
  }

  ensureDirs() {
    fs.mkdirSync(this.baseDir, { recursive: true });
    fs.mkdirSync(this.evidenceDir, { recursive: true });
  }

  load() {
    this.ensureDirs();
    if (fs.existsSync(this.storeFile)) {
      try {
        const raw = fs.readFileSync(this.storeFile, 'utf-8');
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.exams) && Array.isArray(parsed.attempts)) {
          this.state = parsed;
          return;
        }
      } catch {
        // Re-seed below on corrupted JSON
      }
    }
    this.state = {
      exams: JSON.parse(JSON.stringify(DEFAULT_EXAMS)),
      attempts: []
    };
    this.persist();
  }

  persist() {
    this.ensureDirs();
    const tmpPath = `${this.storeFile}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(this.state, null, 2), 'utf-8');
    fs.renameSync(tmpPath, this.storeFile);
  }

  subscribeSse(res) {
    this.sseClients.add(res);
    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, ts: Date.now() })}\n\n`);
    const pingTimer = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(pingTimer);
        this.sseClients.delete(res);
      }
    }, 20000);

    return () => {
      clearInterval(pingTimer);
      this.sseClients.delete(res);
    };
  }

  broadcast(eventName, payload) {
    const msg = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of this.sseClients) {
      try {
        res.write(msg);
      } catch {
        this.sseClients.delete(res);
      }
    }
  }

  listExams() {
    return this.state.exams;
  }

  getExamByCodeOrId(codeOrId) {
    const needle = String(codeOrId || '').trim().toUpperCase();
    return (
      this.state.exams.find(
        (e) => e.code.toUpperCase() === needle || e.id.toUpperCase() === needle
      ) || null
    );
  }

  createExam(input) {
    let code = String(input.code || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 8);
    if (!code || this.getExamByCodeOrId(code)) {
      do {
        code = generateExamCode();
      } while (this.getExamByCodeOrId(code));
    }

    const questions = Array.isArray(input.questions)
      ? input.questions
          .filter((q) => q && typeof q.prompt === 'string' && q.prompt.trim().length > 0)
          .map((q, idx) => ({
            id: String(q.id || `q-${idx + 1}`),
            prompt: q.prompt.trim(),
            options: Array.isArray(q.options) && q.options.length >= 2
              ? q.options.map((o) => String(o).trim())
              : ['Option A', 'Option B', 'Option C', 'Option D'],
            correctIndex: Math.max(0, Math.min((q.options?.length || 4) - 1, Number(q.correctIndex) || 0)),
            topic: q.topic ? String(q.topic).trim() : undefined,
            difficulty: ['easy', 'medium', 'hard'].includes(String(q.difficulty || '').toLowerCase())
              ? String(q.difficulty).toLowerCase()
              : 'medium',
            explanation: q.explanation ? String(q.explanation).trim() : undefined
          }))
      : [];

    const drawMode = ['all', 'random_draw', 'difficulty_blueprint'].includes(input.drawMode)
      ? input.drawMode
      : 'all';
    const bp = input.difficultyBlueprint || {};

    const exam = {
      id: `exam-${Date.now()}-${crypto.randomInt(100, 999)}`,
      code,
      title: String(input.title || 'Untitled Proctored Exam').trim(),
      mode: ['mcq', 'viva', 'hybrid'].includes(input.mode) ? input.mode : 'mcq',
      timerMode: input.timerMode === 'per_question' ? 'per_question' : 'global',
      durationSec: Math.max(30, Number(input.durationSec) || 600),
      perQuestionSec: Math.max(10, Number(input.perQuestionSec) || 45),
      maxFlags: Math.max(1, Number(input.maxFlags) || 5),
      flagPolicy: input.flagPolicy === 'auto_submit' ? 'auto_submit' : 'flag_and_continue',
      shuffleQuestions: Boolean(input.shuffleQuestions),
      shuffleOptions: Boolean(input.shuffleOptions),
      drawMode,
      drawCount: Math.max(0, Number(input.drawCount) || 0),
      difficultyBlueprint: {
        easy: Math.max(0, Number(bp.easy) || 0),
        medium: Math.max(0, Number(bp.medium) || 0),
        hard: Math.max(0, Number(bp.hard) || 0)
      },
      projectTitle: input.projectTitle ? String(input.projectTitle).trim() : undefined,
      projectNotes: input.projectNotes ? String(input.projectNotes).trim() : undefined,
      createdAtIso: new Date().toISOString(),
      questions
    };

    this.state.exams.unshift(exam);
    this.persist();
    this.broadcast('exam_created', { exam });
    return exam;
  }

  deleteExam(examId) {
    const before = this.state.exams.length;
    this.state.exams = this.state.exams.filter((e) => e.id !== examId && e.code !== examId);
    if (this.state.exams.length !== before) {
      this.persist();
      this.broadcast('exam_deleted', { examId });
      return true;
    }
    return false;
  }

  joinExam(codeOrId, participantIdRaw, participantNameRaw) {
    const exam = this.getExamByCodeOrId(codeOrId);
    if (!exam) return null;

    const participantId = String(participantIdRaw || '').trim() || `PID-${crypto.randomInt(1000, 9999)}`;
    const participantName = String(participantNameRaw || participantId).trim();

    // Resume active attempt for same exam + participantId if still in progress
    const existing = this.state.attempts.find(
      (a) =>
        a.examId === exam.id &&
        a.participantId.toLowerCase() === participantId.toLowerCase() &&
        a.status === 'in_progress'
    );
    if (existing) {
      existing.lastHeartbeatAtIso = new Date().toISOString();
      this.persist();
      return { exam, attempt: existing };
    }

    const bankCount = exam.questions.length;
    let questionOrder = Array.from({ length: bankCount }, (_, i) => i);

    if (bankCount > 0 && exam.drawMode === 'difficulty_blueprint' && exam.difficultyBlueprint) {
      const tiers = { easy: [], medium: [], hard: [] };
      exam.questions.forEach((q, idx) => {
        const d = ['easy', 'medium', 'hard'].includes(q.difficulty) ? q.difficulty : 'medium';
        tiers[d].push(idx);
      });

      const pickTier = (arr, limit, tag) => {
        if (limit <= 0 || arr.length === 0) return [];
        const order = seededShuffle(arr.length, `${exam.id}:${participantId}:${tag}`);
        return order.slice(0, Math.min(limit, arr.length)).map((k) => arr[k]);
      };

      const picked = [
        ...pickTier(tiers.easy, exam.difficultyBlueprint.easy, 'easy'),
        ...pickTier(tiers.medium, exam.difficultyBlueprint.medium, 'medium'),
        ...pickTier(tiers.hard, exam.difficultyBlueprint.hard, 'hard')
      ];

      if (picked.length > 0) {
        if (exam.shuffleQuestions) {
          const perm = seededShuffle(picked.length, `${exam.id}:${participantId}:bp`);
          questionOrder = perm.map((k) => picked[k]);
        } else {
          questionOrder = picked;
        }
      }
    } else if (bankCount > 0 && exam.drawMode === 'random_draw' && exam.drawCount > 0) {
      const shuffled = seededShuffle(bankCount, `${exam.id}:${participantId}:pool`);
      questionOrder = shuffled.slice(0, Math.min(bankCount, exam.drawCount));
    } else if (exam.shuffleQuestions) {
      questionOrder = seededShuffle(bankCount, `${exam.id}:${participantId}`);
    }

    const totalQuestions = questionOrder.length;

    const optionOrders = exam.questions.map((q, qIdx) =>
      exam.shuffleOptions
        ? seededShuffle(q.options.length, `${exam.id}:${participantId}:${qIdx}`)
        : Array.from({ length: q.options.length }, (_, i) => i)
    );

    const startedAtMs = Date.now();
    const totalDurationMs =
      exam.timerMode === 'per_question' && totalQuestions > 0
        ? exam.perQuestionSec * totalQuestions * 1000
        : exam.durationSec * 1000;

    const attempt = {
      id: `att-${startedAtMs}-${crypto.randomInt(100, 999)}`,
      examId: exam.id,
      examCode: exam.code,
      participantId,
      participantName,
      mode: exam.mode,
      startedAtMs,
      expiresAtMs: startedAtMs + totalDurationMs,
      status: 'in_progress',
      currentQuestionIndex: 0,
      totalQuestions,
      answeredCount: 0,
      flagCount: 0,
      maxFlags: exam.maxFlags,
      flagLimitReached: false,
      latestStatusText: 'Calibrating camera & voice profile',
      lastHeartbeatAtIso: new Date(startedAtMs).toISOString(),
      questionOrder,
      optionOrders,
      flags: []
    };

    this.state.attempts.unshift(attempt);
    this.persist();
    this.broadcast('attempt_joined', { attempt });
    return { exam, attempt };
  }

  updateAttemptProgress(attemptId, payload = {}) {
    const attempt = this.state.attempts.find((a) => a.id === attemptId);
    if (!attempt) return null;
    const exam = this.state.exams.find((e) => e.id === attempt.examId);

    if (typeof payload.currentQuestionIndex === 'number') {
      attempt.currentQuestionIndex = Math.max(0, payload.currentQuestionIndex);
    }
    if (typeof payload.answeredCount === 'number') {
      attempt.answeredCount = Math.max(0, payload.answeredCount);
    }
    if (typeof payload.latestStatusText === 'string' && payload.latestStatusText.trim()) {
      attempt.latestStatusText = payload.latestStatusText.trim().slice(0, 140);
    }
    if (typeof payload.vivaMastery === 'number') {
      attempt.vivaMastery = Math.round(payload.vivaMastery);
    }
    if (typeof payload.authenticityVerdict === 'string') {
      attempt.authenticityVerdict = payload.authenticityVerdict;
    }

    attempt.lastHeartbeatAtIso = new Date().toISOString();

    let mcqResult = null;
    if (payload.submit) {
      if (exam && exam.questions.length > 0 && payload.answers && typeof payload.answers === 'object') {
        const deliveredIndices =
          Array.isArray(attempt.questionOrder) && attempt.questionOrder.length > 0
            ? attempt.questionOrder
            : exam.questions.map((_, idx) => idx);
        const deliveredQuestions = deliveredIndices
          .map((idx) => exam.questions[idx])
          .filter(Boolean);

        let correct = 0;
        const breakdown = deliveredQuestions.map((q) => {
          const chosenOriginalIdx = payload.answers[q.id];
          const isCorrect = Number(chosenOriginalIdx) === q.correctIndex;
          if (isCorrect) correct++;
          return {
            questionId: q.id,
            topic: q.topic || 'General',
            chosenIndex: chosenOriginalIdx ?? null,
            correctIndex: q.correctIndex,
            isCorrect
          };
        });
        attempt.mcqScore = correct;
        attempt.mcqTotal = deliveredQuestions.length;
        mcqResult = { score: correct, total: deliveredQuestions.length, breakdown };
      }

      if (!payload.keepOpenForViva) {
        attempt.status = attempt.flagLimitReached ? 'flagged_completed' : 'submitted';
        attempt.submittedAtIso = new Date().toISOString();
        attempt.latestStatusText = attempt.flagLimitReached
          ? `Completed (${attempt.flagCount} flags — review required)`
          : 'Submitted cleanly';
        this.broadcast('attempt_submitted', { attempt, mcqResult });
      } else {
        this.broadcast('attempt_progress', { attempt });
      }
    } else {
      this.broadcast('attempt_progress', { attempt });
    }

    this.persist();
    return { attempt, mcqResult };
  }

  recordFlag(payload = {}) {
    const {
      attemptId,
      examId,
      participantId,
      participantName,
      type = 'suspicious_head_pose',
      severity = 'medium',
      reason = 'Suspicious activity detected',
      questionIndex,
      screenshotDataUrl,
      audioDataUrl,
      faceCount,
      detectedObjects,
      audioPeakRms,
      detectedF0
    } = payload;

    const attempt = this.state.attempts.find((a) => a.id === attemptId);
    const resolvedExamId = attempt?.examId || String(examId || 'adhoc');
    const resolvedPid = sanitizeSegment(attempt?.participantId || participantId || 'candidate');
    const resolvedName = attempt?.participantName || String(participantName || resolvedPid);

    const flagId = `flag-${Date.now()}-${crypto.randomInt(100, 999)}`;
    let screenshotUrl = '';
    let audioUrl = '';

    if (typeof screenshotDataUrl === 'string' && screenshotDataUrl.startsWith('data:image/')) {
      const base64Part = screenshotDataUrl.split(',')[1];
      if (base64Part) {
        const targetDir = path.join(this.evidenceDir, sanitizeSegment(resolvedExamId), resolvedPid);
        fs.mkdirSync(targetDir, { recursive: true });
        const fileName = `${flagId}.jpg`;
        fs.writeFileSync(path.join(targetDir, fileName), Buffer.from(base64Part, 'base64'));
        screenshotUrl = `/api/proctor/evidence/${encodeURIComponent(
          sanitizeSegment(resolvedExamId)
        )}/${encodeURIComponent(resolvedPid)}/${encodeURIComponent(fileName)}`;
      }
    }

    if (typeof audioDataUrl === 'string' && audioDataUrl.startsWith('data:audio/')) {
      audioUrl = this.saveAudioFile(resolvedExamId, resolvedPid, flagId, audioDataUrl);
    }

    const elapsedSec = attempt
      ? +Math.max(0, (Date.now() - attempt.startedAtMs) / 1000).toFixed(1)
      : 0;

    const flag = {
      id: flagId,
      examId: resolvedExamId,
      attemptId: attempt?.id || String(attemptId || ''),
      participantId: attempt?.participantId || String(participantId || resolvedPid),
      participantName: resolvedName,
      type: String(type),
      severity: ['medium', 'high', 'critical'].includes(severity) ? severity : 'medium',
      reason: String(reason).slice(0, 220),
      questionIndex: typeof questionIndex === 'number' ? questionIndex : undefined,
      timestampIso: new Date().toISOString(),
      elapsedSec,
      screenshotUrl: screenshotUrl || undefined,
      audioUrl: audioUrl || undefined,
      faceCount: typeof faceCount === 'number' ? faceCount : undefined,
      detectedObjects: Array.isArray(detectedObjects) ? detectedObjects.slice(0, 6) : undefined,
      audioPeakRms: typeof audioPeakRms === 'number' ? +audioPeakRms.toFixed(3) : undefined,
      detectedF0: typeof detectedF0 === 'number' ? Math.round(detectedF0) : undefined
    };

    if (attempt) {
      attempt.flags.push(flag);
      attempt.flagCount = attempt.flags.length;
      attempt.flagLimitReached = attempt.flagCount >= attempt.maxFlags;
      attempt.latestStatusText = `Flag ${attempt.flagCount}/${attempt.maxFlags}: ${flag.reason}`;
      attempt.lastHeartbeatAtIso = flag.timestampIso;
    }

    this.persist();
    this.broadcast('flag_recorded', { flag, attempt: attempt || null });
    return { flag, attempt: attempt || null };
  }

  saveAudioFile(examId, participantSegment, flagId, audioDataUrl) {
    const [header, base64Part] = String(audioDataUrl).split(',');
    if (!base64Part) return '';
    const ext = header.includes('mp4') ? 'm4a' : header.includes('ogg') ? 'ogg' : 'webm';
    const safeExam = sanitizeSegment(examId);
    const safePid = sanitizeSegment(participantSegment);
    const targetDir = path.join(this.evidenceDir, safeExam, safePid);
    fs.mkdirSync(targetDir, { recursive: true });
    const fileName = `${flagId}.${ext}`;
    fs.writeFileSync(path.join(targetDir, fileName), Buffer.from(base64Part, 'base64'));
    return `/api/proctor/evidence/${encodeURIComponent(safeExam)}/${encodeURIComponent(
      safePid
    )}/${encodeURIComponent(fileName)}`;
  }

  attachFlagAudio(flagId, audioDataUrl) {
    if (typeof audioDataUrl !== 'string' || !audioDataUrl.startsWith('data:audio/')) {
      return null;
    }
    for (const attempt of this.state.attempts) {
      const flag = attempt.flags.find((f) => f.id === flagId);
      if (flag) {
        const audioUrl = this.saveAudioFile(attempt.examId, attempt.participantId, flag.id, audioDataUrl);
        if (!audioUrl) return null;
        flag.audioUrl = audioUrl;
        this.persist();
        this.broadcast('flag_updated', { flag, attempt });
        return { flag, attempt };
      }
    }
    return null;
  }

  getMonitorSnapshot(examIdOrCode) {
    const exam = examIdOrCode ? this.getExamByCodeOrId(examIdOrCode) : null;
    const attempts = exam
      ? this.state.attempts.filter((a) => a.examId === exam.id)
      : this.state.attempts;
    return { exam, attempts };
  }

  resolveEvidenceFile(examSegment, participantSegment, fileName) {
    const safeExam = sanitizeSegment(examSegment);
    const safePid = sanitizeSegment(participantSegment);
    const safeFile = path.basename(String(fileName || ''));
    const allowedExt = ['.jpg', '.png', '.webm', '.ogg', '.m4a', '.wav'];
    if (!allowedExt.some((ext) => safeFile.endsWith(ext))) return null;

    const fullPath = path.resolve(this.evidenceDir, safeExam, safePid, safeFile);
    const expectedPrefix = path.resolve(this.evidenceDir);
    if (!fullPath.startsWith(expectedPrefix) || !fs.existsSync(fullPath)) {
      return null;
    }
    return fullPath;
  }
}

export const globalProctorStore = new ProctorStore();
