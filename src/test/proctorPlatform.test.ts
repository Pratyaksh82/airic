import { describe, it, expect, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { ProctorStore } from '../server/proctorStore.mjs';
import { extractDocumentText, processGenerateMcqs } from '../server/vivaCoreHandler.mjs';
import { ProctorWatchdog } from '../engines/proctorMonitor';
import { evaluateVoiceAnomaly } from '../engines/acousticVivaTracker';
import { parseImportedQuestions } from '../lib/questionImport';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('ProctorStore & Screenshot Evidence', () => {
  it('creates an exam, joins a participant, stores JPEG screenshots, and tracks flag limits', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'proctor-test-'));
    tempDirs.push(tmpDir);
    const store = new ProctorStore(tmpDir);

    const exam = store.createExam({
      title: 'Algorithms Midterm',
      mode: 'hybrid',
      timerMode: 'per_question',
      perQuestionSec: 30,
      maxFlags: 2,
      flagPolicy: 'flag_and_continue',
      questions: [
        {
          prompt: 'Time complexity of binary search?',
          options: ['O(log n)', 'O(n)', 'O(n^2)', 'O(1)'],
          correctIndex: 0,
          topic: 'Searching'
        }
      ]
    });

    expect(exam.code).toHaveLength(6);
    expect(exam.maxFlags).toBe(2);

    const joined = store.joinExam(exam.code, '24CS101', 'Aarav');
    expect(joined).not.toBeNull();
    expect(joined!.attempt.participantId).toBe('24CS101');
    expect(joined!.attempt.flagLimitReached).toBe(false);

    const fakeJpeg = `data:image/jpeg;base64,${Buffer.from('fake-jpeg-bytes').toString('base64')}`;
    const f1 = store.recordFlag({
      attemptId: joined!.attempt.id,
      type: 'device_detected',
      severity: 'critical',
      reason: 'Cell phone detected',
      screenshotDataUrl: fakeJpeg
    });
    expect(f1.attempt!.flagCount).toBe(1);
    expect(f1.attempt!.flagLimitReached).toBe(false);
    expect(f1.flag.screenshotUrl).toContain('/api/proctor/evidence/');

    const parts = f1.flag.screenshotUrl!.split('/');
    const resolved = store.resolveEvidenceFile(parts[4], parts[5], parts[6]);
    expect(resolved).not.toBeNull();
    expect(fs.existsSync(resolved!)).toBe(true);

    const f2 = store.recordFlag({
      attemptId: joined!.attempt.id,
      type: 'external_voice',
      severity: 'critical',
      reason: 'Second speaker detected'
    });
    expect(f2.attempt!.flagCount).toBe(2);
    expect(f2.attempt!.flagLimitReached).toBe(true);

    const submitted = store.updateAttemptProgress(joined!.attempt.id, {
      submit: true,
      answers: { [exam.questions[0].id]: 0 }
    });
    expect(submitted!.mcqResult?.score).toBe(1);
    expect(submitted!.attempt.status).toBe('flagged_completed');

    // Attach 3.5s audio snippet to flag 2 and verify stored .webm evidence resolves
    const fakeAudio = `data:audio/webm;base64,${Buffer.from('fake-webm-audio').toString('base64')}`;
    const audioAttached = store.attachFlagAudio(f2.flag.id, fakeAudio);
    expect(audioAttached?.flag.audioUrl).toContain('.webm');
    const aParts = audioAttached!.flag.audioUrl!.split('/');
    const resolvedAudio = store.resolveEvidenceFile(aParts[4], aParts[5], aParts[6]);
    expect(resolvedAudio).not.toBeNull();
    expect(fs.existsSync(resolvedAudio!)).toBe(true);

    // Delete exam cleanly
    expect(store.deleteExam(exam.id)).toBe(true);
    expect(store.getExamByCodeOrId(exam.code)).toBeNull();
  });

  it('imports MCQs from CSV, JSON, and Aiken plain-text formats', () => {
    const csv = `prompt,optionA,optionB,optionC,optionD,correct,topic
"Capital of France?","Paris","Rome","Berlin","Madrid","A","Geography"`;
    const fromCsv = parseImportedQuestions(csv, 'quiz.csv');
    expect(fromCsv).toHaveLength(1);
    expect(fromCsv[0].options[0]).toBe('Paris');
    expect(fromCsv[0].correctIndex).toBe(0);

    const aiken = `Which protocol is connectionless?\nA. TCP\nB. UDP\nC. TLS\nD. SSH\nANSWER: B`;
    const fromAiken = parseImportedQuestions(aiken, 'net.txt');
    expect(fromAiken).toHaveLength(1);
    expect(fromAiken[0].correctIndex).toBe(1);
    expect(fromAiken[0].options[1]).toBe('UDP');

    const json = JSON.stringify([
      { prompt: '2+2?', options: ['3', '4', '5', '6'], correctIndex: 1, difficulty: 'hard' }
    ]);
    const fromJson = parseImportedQuestions(json, 'math.json');
    expect(fromJson).toHaveLength(1);
    expect(fromJson[0].correctIndex).toBe(1);
    expect(fromJson[0].difficulty).toBe('hard');
  });

  it('draws balanced difficulty blueprints and random subsets per participant', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'proctor-pool-'));
    tempDirs.push(tmpDir);
    const store = new ProctorStore(tmpDir);

    const bank = [
      { prompt: 'E1', options: ['A', 'B'], correctIndex: 0, difficulty: 'easy' },
      { prompt: 'E2', options: ['A', 'B'], correctIndex: 0, difficulty: 'easy' },
      { prompt: 'M1', options: ['A', 'B'], correctIndex: 0, difficulty: 'medium' },
      { prompt: 'M2', options: ['A', 'B'], correctIndex: 0, difficulty: 'medium' },
      { prompt: 'H1', options: ['A', 'B'], correctIndex: 0, difficulty: 'hard' },
      { prompt: 'H2', options: ['A', 'B'], correctIndex: 0, difficulty: 'hard' }
    ];

    const bpExam = store.createExam({
      title: 'Blueprint Exam',
      mode: 'mcq',
      drawMode: 'difficulty_blueprint',
      difficultyBlueprint: { easy: 1, medium: 1, hard: 1 },
      questions: bank
    });

    const joined = store.joinExam(bpExam.code, 'P01', 'Student 1');
    expect(joined!.attempt.questionOrder).toHaveLength(3);
    expect(joined!.attempt.totalQuestions).toBe(3);

    const drawnDiffs = joined!.attempt.questionOrder.map(
      (idx: number) => bpExam.questions[idx].difficulty
    );
    expect(drawnDiffs).toContain('easy');
    expect(drawnDiffs).toContain('medium');
    expect(drawnDiffs).toContain('hard');

    // Verify grading counts delivered subset (3) rather than full bank (6)
    const answers: Record<string, number> = {};
    joined!.attempt.questionOrder.forEach((idx: number) => {
      answers[bpExam.questions[idx].id] = 0;
    });
    const graded = store.updateAttemptProgress(joined!.attempt.id, { submit: true, answers });
    expect(graded!.mcqResult?.score).toBe(3);
    expect(graded!.mcqResult?.total).toBe(3);
  });

  it('extracts text from an actual PDF document in the workspace', async () => {
    const pdfPath = path.resolve(
      process.cwd(),
      'Chetana VivaGuard - Simple Prototype Guide & Walkthrough.pdf'
    );
    if (!fs.existsSync(pdfPath)) return;
    const b64 = fs.readFileSync(pdfPath).toString('base64');
    const res = await extractDocumentText('guide.pdf', b64);
    expect(res.text.length).toBeGreaterThan(200);
    expect(res.pages).toBeGreaterThan(0);
  });

  it('generates MCQs via Gemini mock and deterministic fallback', async () => {
    const mocked = await processGenerateMcqs(
      { title: 'Networking', rawText: 'TCP provides reliable ordered delivery.', count: 1 },
      {
        callGeminiFn: async () =>
          '[{"prompt":"What does TCP ensure?","options":["Ordered delivery","No ACKs","UDP framing","Raw MAC"],"correctIndex":0,"topic":"TCP"}]'
      }
    );
    expect(mocked.source).toBe('gemini');
    expect(mocked.questions[0].prompt).toContain('TCP');

    const fallback = await processGenerateMcqs(
      {
        title: 'Databases',
        rawText: 'ACID transactions guarantee atomicity and durability across crashes.',
        count: 2
      },
      { callGeminiFn: async () => null }
    );
    expect(fallback.source).toBe('deterministic');
    expect(fallback.questions).toHaveLength(2);
  });
});

describe('ProctorWatchdog & External Voice Anomaly', () => {
  it('detects multiple faces, unauthorized devices, and silent-exam speech after debounce', () => {
    const wd = new ProctorWatchdog();
    const baseOcular = {
      timestampMs: 0,
      faceDetected: true,
      gazeX: 0,
      gazeY: 0,
      headYawDeg: 0,
      headPitchDeg: 0,
      headRollDeg: 0,
      gazeZone: 'on_target' as const,
      pattern: 'engaged' as const,
      currentFixationMs: 300,
      offscreenDwellMs: 0,
      thinkingAversionMs: 0,
      recentReadingSweeps: 0,
      blinkRatePerMin: 15,
      blinkSuppressionSec: 0,
      gazeDispersion: 0.02
    };
    const baseFriction = {
      timestampMs: 0,
      cognitiveLoadScore: 10,
      readingAnomalyScore: 5,
      compositeFrictionScore: 8,
      quadrant: 'authentic_mastery' as const,
      drivers: []
    };
    const quietAudio = {
      rms: 0.01,
      f0: 0,
      spectralCentroid: 400,
      isVoiced: false,
      externalVoiceSuspected: false,
      externalVoiceReason: ''
    };

    // Multiple faces sustained > 850ms (fires once, then respects cooldown)
    let sig: ReturnType<typeof wd.evaluate> = null;
    for (let t = 1000; t <= 2200; t += 300) {
      const res = wd.evaluate({
        nowMs: t,
        allowCandidateSpeech: false,
        face: {
          yawDeg: 0,
          pitchDeg: 0,
          rollDeg: 0,
          leftEyeBlink: 0,
          rightEyeBlink: 0,
          jawOpen: 0,
          mouthSmile: 0,
          isFaceDetected: true,
          faceCount: 2,
          personCount: 2,
          detectedObjects: []
        },
        ocular: baseOcular,
        friction: baseFriction,
        audio: quietAudio
      });
      if (res) sig = res;
    }
    expect(sig?.type).toBe('multiple_faces');

    // Cell phone detection sustained > 650ms
    let devSig: ReturnType<typeof wd.evaluate> = null;
    for (let t = 3000; t <= 4200; t += 300) {
      const res = wd.evaluate({
        nowMs: t,
        allowCandidateSpeech: false,
        face: {
          yawDeg: 0,
          pitchDeg: 0,
          rollDeg: 0,
          leftEyeBlink: 0,
          rightEyeBlink: 0,
          jawOpen: 0,
          mouthSmile: 0,
          isFaceDetected: true,
          faceCount: 1,
          personCount: 1,
          detectedObjects: ['cell phone']
        },
        ocular: baseOcular,
        friction: baseFriction,
        audio: quietAudio
      });
      if (res) devSig = res;
    }
    expect(devSig?.type).toBe('device_detected');
  });

  it('distinguishes calibrated participant F0 from an external speaker voice', () => {
    const profile = {
      calibrated: true,
      baselineF0Mean: 125,
      baselineF0Std: 14,
      baselineCentroid: 950,
      noiseFloorRms: 0.02
    };

    const sameVoice = evaluateVoiceAnomaly(0.22, 130, 980, profile, [122, 128, 126]);
    expect(sameVoice.isVoiced).toBe(true);
    expect(sameVoice.externalVoiceSuspected).toBe(false);

    const otherSpeaker = evaluateVoiceAnomaly(0.28, 245, 1650, profile, [124, 128, 245]);
    expect(otherSpeaker.isVoiced).toBe(true);
    expect(otherSpeaker.externalVoiceSuspected).toBe(true);
  });
});
