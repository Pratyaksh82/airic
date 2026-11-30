import { describe, it, expect, beforeEach } from 'vitest';
import {
  OcularKinematicsTracker,
  OneEuroFilter1D,
  generateSyntheticOcularSample
} from '../engines/ocularKinematics';
import { CognitiveFrictionEngine } from '../engines/cognitiveFrictionEngine';
import { SAMPLE_PROJECTS, buildLocalConceptGraph } from '../engines/conceptGraph';
import {
  decideNextVivaTurn,
  evaluateAnswerSubstance,
  isQuestionRepeated
} from '../engines/vivaStateMachine';
import {
  clearVivaSessions,
  computeAuthenticityVerdict,
  loadVivaSessions,
  saveVivaSession
} from '../lib/sessionHistory';

describe('OneEuroFilter1D', () => {
  it('smooths noisy jitter and tracks step shifts cleanly', () => {
    const filter = new OneEuroFilter1D(1.2, 0.08, 1.0);
    const out1 = filter.filter(0.0, 0);
    const out2 = filter.filter(0.1, 33);
    const out3 = filter.filter(-0.08, 66);
    expect(out1).toBe(0);
    expect(Math.abs(out2)).toBeLessThan(0.1);
    expect(Math.abs(out3)).toBeLessThan(0.08);
    filter.reset();
    expect(filter.filter(0.5, 100)).toBe(0.5);
  });
});

describe('OcularKinematicsTracker (30 FPS)', () => {
  it('handles face_lost gracefully when no face is detected', () => {
    const tracker = new OcularKinematicsTracker();
    const out = tracker.processSample({
      timestampMs: 100,
      faceDetected: false,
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
    });
    expect(out.faceDetected).toBe(false);
    expect(out.pattern).toBe('face_lost');
    expect(out.gazeZone).toBe('no_face');
  });

  it('classifies confident on-target gaze as engaged with zero sweeps', () => {
    const tracker = new OcularKinematicsTracker();
    let last = null;
    for (let t = 0; t <= 2500; t += 33) {
      last = tracker.processSample(generateSyntheticOcularSample('confident', t));
    }
    expect(last?.faceDetected).toBe(true);
    expect(last?.pattern).toBe('engaged');
    expect(last?.recentReadingSweeps).toBe(0);
  });

  it('does not falsely trigger reading sweeps when head nods gently on target', () => {
    const tracker = new OcularKinematicsTracker();
    let maxSweeps = 0;
    for (let t = 0; t <= 2400; t += 33) {
      const out = tracker.processSample({
        timestampMs: t,
        faceDetected: true,
        headPose: {
          yawDeg: Math.sin(t / 400) * 10,
          pitchDeg: Math.cos(t / 450) * 8,
          rollDeg: 2
        },
        irisGaze: { x: 0, y: 0 },
        blendshapes: {
          lookInLeft: 0.05,
          lookOutLeft: 0.05,
          lookInRight: 0.05,
          lookOutRight: 0.05,
          lookUp: 0.05,
          lookDown: 0.05,
          blinkLeft: 0.05,
          blinkRight: 0.05
        }
      });
      maxSweeps = Math.max(maxSweeps, out.recentReadingSweeps);
    }
    expect(maxSweeps).toBe(0);
  });

  it('distinguishes upward thinking aversion from horizontal reading sweeps', () => {
    const tracker = new OcularKinematicsTracker();
    let last = null;
    for (let t = 0; t <= 2500; t += 33) {
      last = tracker.processSample(generateSyntheticOcularSample('nervous_recall', t));
    }
    expect(last?.pattern).toBe('thinking_aversion');
    expect(last?.recentReadingSweeps).toBe(0);
  });

  it('detects horizontal staircase reading sweeps off-center', () => {
    const tracker = new OcularKinematicsTracker();
    let maxSweeps = 0;
    let sawReadingSweep = false;
    for (let t = 0; t <= 4200; t += 33) {
      const out = tracker.processSample(generateSyntheticOcularSample('reading_offscreen', t));
      if (out.recentReadingSweeps > maxSweeps) maxSweeps = out.recentReadingSweeps;
      if (out.pattern === 'reading_sweep') sawReadingSweep = true;
    }
    expect(maxSweeps).toBeGreaterThanOrEqual(1);
    expect(sawReadingSweep).toBe(true);
  });
});

describe('CognitiveFrictionEngine (Dual-Axis)', () => {
  it('converges baseline calibration after 25 samples', () => {
    const tracker = new OcularKinematicsTracker();
    const engine = new CognitiveFrictionEngine();
    for (let i = 0; i < 26; i++) {
      const oc = tracker.processSample(generateSyntheticOcularSample('confident', i * 33));
      engine.recordCalibrationSample(oc, 950);
    }
    const cal = engine.getBaseline();
    expect(cal.calibrated).toBe(true);
    expect(cal.sampleCount).toBe(26);
  });

  it('keeps readingAnomalyScore low during honest nervous recall', () => {
    const ocularTracker = new OcularKinematicsTracker();
    const frictionEngine = new CognitiveFrictionEngine();
    let snap = null;

    for (let t = 0; t <= 2800; t += 33) {
      const oc = ocularTracker.processSample(generateSyntheticOcularSample('nervous_recall', t));
      snap = frictionEngine.evaluate(oc, {
        isSpeaking: true,
        responseOnsetMs: 2800,
        pauseRatio: 0.45,
        jitter: 0.05,
        tremorDetected: true,
        speechRateWpm: 95
      });
    }

    expect(snap!.cognitiveLoadScore).toBeGreaterThanOrEqual(55);
    expect(snap!.readingAnomalyScore).toBeLessThan(30);
    expect(snap!.quadrant).toBe('honest_recall');
  });

  it('raises readingAnomalyScore when off-screen reading sweeps occur', () => {
    const ocularTracker = new OcularKinematicsTracker();
    const frictionEngine = new CognitiveFrictionEngine();
    let maxAnomaly = 0;

    for (let t = 0; t <= 5500; t += 33) {
      const oc = ocularTracker.processSample(generateSyntheticOcularSample('reading_offscreen', t));
      const snap = frictionEngine.evaluate(oc, {
        isSpeaking: true,
        responseOnsetMs: 2400,
        pauseRatio: 0.1,
        jitter: 0.01,
        tremorDetected: false,
        speechRateWpm: 175
      });
      if (snap.readingAnomalyScore > maxAnomaly) maxAnomaly = snap.readingAnomalyScore;
    }

    expect(maxAnomaly).toBeGreaterThanOrEqual(56);
  });
});

describe('Gaze-Triggered State Machine, Concept Graph & History', () => {
  it('branches to COUNTERFACTUAL_CHALLENGE when readingAnomalyScore crosses threshold', () => {
    const nodes = SAMPLE_PROJECTS[0].nodes;
    const decision = decideNextVivaTurn({
      currentState: 'BASELINE_ASK',
      activeNodeIndex: 0,
      nodes,
      studentAnswer: 'Redis stores session keys in memory and falls back to Postgres.',
      friction: {
        timestampMs: 5000,
        cognitiveLoadScore: 22,
        readingAnomalyScore: 68,
        compositeFrictionScore: 53,
        quadrant: 'smooth_reading_assist',
        drivers: ['Horizontal reading-sweep pattern detected']
      },
      sessionStartMs: 0,
      nowMs: 12000
    });

    expect(decision.nextState).toBe('COUNTERFACTUAL_CHALLENGE');
    expect(decision.examinerDirective.emotion).toBe('surprised');
  });

  it('branches to COGNITIVE_SCAFFOLD on high recall load with low anomaly', () => {
    const nodes = SAMPLE_PROJECTS[0].nodes;
    const decision = decideNextVivaTurn({
      currentState: 'BASELINE_ASK',
      activeNodeIndex: 0,
      nodes,
      studentAnswer: 'Um it checks something first.',
      friction: {
        timestampMs: 5000,
        cognitiveLoadScore: 66,
        readingAnomalyScore: 14,
        compositeFrictionScore: 36,
        quadrant: 'honest_recall',
        drivers: ['Upward recall gaze aversion']
      },
      sessionStartMs: 0,
      nowMs: 12000
    });

    expect(decision.nextState).toBe('COGNITIVE_SCAFFOLD');
    expect(decision.examinerDirective.gesture).toBe('heart_empathy');
  });

  it('advances through nodes cleanly and concludes with SESSION_COMPLETE on final node', () => {
    const nodes = SAMPLE_PROJECTS[0].nodes;
    const lastIdx = nodes.length - 1;
    const decision = decideNextVivaTurn({
      currentState: 'DEEP_PROBE',
      activeNodeIndex: lastIdx,
      nodes,
      studentAnswer:
        'Parameterized queries separate SQL structure from parameters because concatenated inputs allow injection, and we log hashed emails for privacy.',
      friction: {
        timestampMs: 10000,
        cognitiveLoadScore: 15,
        readingAnomalyScore: 8,
        compositeFrictionScore: 11,
        quadrant: 'authentic_mastery',
        drivers: ['Engaged gaze']
      },
      sessionStartMs: 0,
      nowMs: 25000
    });

    expect(decision.nextState).toBe('SESSION_COMPLETE');
  });

  it('evaluates empty answers as 0 substance and checks duplicate wording', () => {
    const node = SAMPLE_PROJECTS[0].nodes[0];
    expect(evaluateAnswerSubstance('   ', node)).toBe(0);

    const prev = ['Walk me through how getSession handles a Redis cache miss?'];
    expect(isQuestionRepeated('Walk me through how getSession handles a Redis cache miss!', prev)).toBe(true);
    expect(isQuestionRepeated('Suppose Postgres connection pool fails right after cache miss, what breaks?', prev)).toBe(false);
  });

  it('includes 3 sample projects and parses custom Python/TS code into Concept Nodes', () => {
    expect(SAMPLE_PROJECTS.length).toBeGreaterThanOrEqual(3);

    const custom = buildLocalConceptGraph(
      'Custom Neural Pipeline',
      `def normalize_frames(frames):\n    return [f / 255.0 for f in frames]\n\ndef classify_window(seq):\n    return sum(seq) / len(seq)`
    );
    expect(custom.nodes.length).toBeGreaterThanOrEqual(2);
    expect(custom.title).toBe('Custom Neural Pipeline');
  });
});

describe('Session History & Authenticity Verdict', () => {
  beforeEach(() => {
    clearVivaSessions();
  });

  it('assigns accurate authenticity verdicts across risk tiers', () => {
    expect(computeAuthenticityVerdict(14, 0, 82)).toBe('High Authenticity');
    expect(computeAuthenticityVerdict(22, 1, 75)).toBe('Verified with Scaffolding');
    expect(computeAuthenticityVerdict(60, 2, 48)).toBe('Needs Manual Review');
  });

  it('saves, loads, and clears sessions in localStorage', () => {
    saveVivaSession({
      id: 'sess-1',
      candidateName: 'Aarav',
      projectTitle: 'Redis Auth',
      completedAtIso: new Date().toISOString(),
      durationSec: 120,
      overallMastery: 84,
      meanCognitiveLoad: 22,
      meanReadingAnomaly: 11,
      counterfactualCount: 0,
      authenticityVerdict: 'High Authenticity',
      nodes: [],
      transitions: []
    });
    expect(loadVivaSessions()).toHaveLength(1);
    expect(loadVivaSessions()[0].candidateName).toBe('Aarav');
    clearVivaSessions();
    expect(loadVivaSessions()).toHaveLength(0);
  });
});
