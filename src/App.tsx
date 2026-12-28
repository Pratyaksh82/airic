import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Code2,
  Eye,
  EyeOff,
  History,
  Languages,
  LayoutDashboard,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  ShieldAlert,
  Sparkles,
  Volume2,
  VolumeX
} from 'lucide-react';
import { ChetanaMasterAnimeStage } from './components/ChetanaMasterAnimeStage';
import { ConsentModal } from './components/ConsentModal';
import { ProjectSetupModal } from './components/ProjectSetupModal';
import { ObserverHud } from './components/ObserverHud';
import { VivaSummaryModal } from './components/VivaSummaryModal';
import { SessionHistoryModal } from './components/SessionHistoryModal';
import { ProctorJoinModal } from './components/ProctorJoinModal';
import { ExamRunner } from './components/ExamRunner';
import { ConductorDashboard } from './components/ConductorDashboard';
import { ExamConfig, ParticipantAttempt } from './types/proctor';
import { ProctorWatchdog, captureForensicScreenshot } from './engines/proctorMonitor';
import {
  OcularKinematicsTracker,
  OcularTelemetry,
  SimulationScenario,
  generateSyntheticOcularSample
} from './engines/ocularKinematics';
import {
  CalibrationBaseline,
  CognitiveFrictionEngine,
  CognitiveFrictionSnapshot
} from './engines/cognitiveFrictionEngine';
import { AcousticVivaTracker } from './engines/acousticVivaTracker';
import {
  ConceptNode,
  ProjectArtifact,
  SAMPLE_PROJECTS,
  buildLocalConceptGraph
} from './engines/conceptGraph';
import {
  StateTransitionEvent,
  VivaState,
  decideNextVivaTurn,
  evaluateAnswerSubstance,
  getExaminerDirective,
  isQuestionRepeated
} from './engines/vivaStateMachine';
import {
  FaceTrackingMetrics,
  globalFaceTracker
} from './lib/faceTrackingMediaPipe';
import { SpeechService } from './lib/speechService';
import {
  SavedVivaSession,
  clearVivaSessions,
  computeAuthenticityVerdict,
  loadVivaSessions,
  saveVivaSession
} from './lib/sessionHistory';

interface DialogueTurn {
  id: string;
  speaker: 'chetana' | 'candidate';
  text: string;
  vivaState?: VivaState;
  feedbackNote?: string;
  timestamp: string;
}

const INITIAL_OCULAR: OcularTelemetry = {
  timestampMs: 0,
  faceDetected: false,
  gazeX: 0,
  gazeY: 0,
  headYawDeg: 0,
  headPitchDeg: 0,
  headRollDeg: 0,
  gazeZone: 'no_face',
  pattern: 'face_lost',
  currentFixationMs: 0,
  offscreenDwellMs: 0,
  thinkingAversionMs: 0,
  recentReadingSweeps: 0,
  blinkRatePerMin: 0,
  blinkSuppressionSec: 0,
  gazeDispersion: 0
};

const INITIAL_FRICTION: CognitiveFrictionSnapshot = {
  timestampMs: 0,
  cognitiveLoadScore: 10,
  readingAnomalyScore: 5,
  compositeFrictionScore: 8,
  quadrant: 'authentic_mastery',
  drivers: ['Waiting for session start']
};

export const App: React.FC = () => {
  // Modals & layout
  const [portalView, setPortalView] = useState<'viva' | 'exam' | 'conductor'>('viva');
  const [joinModalOpen, setJoinModalOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return Boolean(new URLSearchParams(window.location.search).get('exam'));
  });
  const [initialExamCode] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    return (new URLSearchParams(window.location.search).get('exam') || '').toUpperCase();
  });
  const [activeExam, setActiveExam] = useState<ExamConfig | null>(null);
  const [activeAttempt, setActiveAttempt] = useState<ParticipantAttempt | null>(null);
  const [examDemoMode, setExamDemoMode] = useState(false);
  const [examPreviewMode, setExamPreviewMode] = useState(false);

  const [consentGiven, setConsentGiven] = useState(false);
  const [candidateName, setCandidateName] = useState('Candidate 01');
  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [summarySession, setSummarySession] = useState<SavedVivaSession | null>(null);
  const [showObserverHud, setShowObserverHud] = useState(true);
  const [showCodeDrawer, setShowCodeDrawer] = useState(false);

  // Preferences
  const [languageMode, setLanguageMode] = useState<'english' | 'hinglish'>('english');
  const [proactiveMode, setProactiveMode] = useState(true);
  const [savedSessions, setSavedSessions] = useState<SavedVivaSession[]>(() =>
    loadVivaSessions()
  );

  // Project Concept Graph & State Machine
  const [project, setProject] = useState<ProjectArtifact>(() => ({
    ...SAMPLE_PROJECTS[0],
    nodes: SAMPLE_PROJECTS[0].nodes.map((n) => ({ ...n, askedQuestions: [] }))
  }));
  const [activeNodeIndex, setActiveNodeIndex] = useState(0);
  const [vivaState, setVivaState] = useState<VivaState>('CALIBRATION');
  const [transitions, setTransitions] = useState<StateTransitionEvent[]>([]);

  // Sensors & Engines
  const ocularTrackerRef = useRef(new OcularKinematicsTracker());
  const frictionEngineRef = useRef(new CognitiveFrictionEngine());
  const acousticTrackerRef = useRef(new AcousticVivaTracker());
  const vivaProctorWatchdogRef = useRef(new ProctorWatchdog());
  const speechServiceRef = useRef<SpeechService | null>(null);
  const webcamVideoRef = useRef<HTMLVideoElement | null>(null);
  const latestFaceMetricsRef = useRef<FaceTrackingMetrics | null>(null);
  const sessionStartRef = useRef<number>(Date.now());
  const answerStartedAtRef = useRef<number>(performance.now());
  const sustainedAnomalyMsRef = useRef<number>(0);
  const lastProactiveAtRef = useRef<number>(0);

  const [webcamActive, setWebcamActive] = useState(false);
  const [webcamMetrics, setWebcamMetrics] = useState<FaceTrackingMetrics | null>(null);
  const [simulation, setSimulation] = useState<SimulationScenario>('none');
  const [ocular, setOcular] = useState<OcularTelemetry>(INITIAL_OCULAR);
  const [friction, setFriction] = useState<CognitiveFrictionSnapshot>(INITIAL_FRICTION);
  const [frictionHistory, setFrictionHistory] = useState<CognitiveFrictionSnapshot[]>([]);
  const [baseline, setBaseline] = useState<CalibrationBaseline>(() =>
    frictionEngineRef.current.getBaseline()
  );

  // Chetana UI & Dialogue
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isAudioMuted, setIsAudioMuted] = useState(false);
  const [isListeningStt, setIsListeningStt] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [answerInput, setAnswerInput] = useState('');
  const [dialogue, setDialogue] = useState<DialogueTurn[]>([]);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const activeNode: ConceptNode = project.nodes[activeNodeIndex] ?? project.nodes[0];
  const directive = getExaminerDirective(vivaState);

  useEffect(() => {
    speechServiceRef.current = new SpeechService();
    return () => {
      globalFaceTracker.stopWebcam();
      acousticTrackerRef.current.stop();
    };
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [dialogue]);

  const speakChetana = useCallback(
    (text: string) => {
      if (isAudioMuted || !speechServiceRef.current) {
        acousticTrackerRef.current.markQuestionEnded(performance.now());
        answerStartedAtRef.current = performance.now();
        return;
      }
      speechServiceRef.current.speak(
        text,
        () => setIsSpeaking(true),
        () => {
          setIsSpeaking(false);
          const now = performance.now();
          acousticTrackerRef.current.markQuestionEnded(now);
          answerStartedAtRef.current = now;
        },
        languageMode
      );
    },
    [isAudioMuted, languageMode]
  );

  const launchOpeningTurn = useCallback(
    (proj: ProjectArtifact, lang: 'english' | 'hinglish' = languageMode) => {
      const opening =
        lang === 'hinglish'
          ? `Namaste! Main Chetana hoon, "${proj.title}" ke liye aapki project examiner. Shuru karne se pehle apne project ka main goal do line me batayein.`
          : `Namaste! I am Chetana, your oral project defense examiner for "${proj.title}". Briefly introduce what problem your project solves so I can calibrate to your natural speaking pace.`;
      setDialogue([
        {
          id: `turn-open-${Date.now()}`,
          speaker: 'chetana',
          text: opening,
          vivaState: 'CALIBRATION',
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        }
      ]);
      speakChetana(opening);
    },
    [languageMode, speakChetana]
  );

  const handleConsentAccept = async (name: string) => {
    setCandidateName(name);
    setConsentGiven(true);
    setSimulation('none');
    sessionStartRef.current = Date.now();

    if (webcamVideoRef.current) {
      const camOk = await globalFaceTracker.startWebcam(webcamVideoRef.current, (metrics) => {
        latestFaceMetricsRef.current = metrics;
        setWebcamMetrics(metrics);
      });
      setWebcamActive(camOk);
      if (!camOk) {
        setSimulation('confident');
      }
    }
    await acousticTrackerRef.current.start();
    launchOpeningTurn(project);
  };

  const handleConsentDemoOnly = (name: string) => {
    setCandidateName(name);
    setConsentGiven(true);
    setWebcamActive(false);
    setSimulation('confident');
    sessionStartRef.current = Date.now();
    launchOpeningTurn(project);
  };

  const buildCompletedSummary = useCallback(
    (
      finalNodes: ConceptNode[],
      finalTransitions: StateTransitionEvent[],
      history: CognitiveFrictionSnapshot[]
    ): SavedVivaSession => {
      const durationSec = Math.max(1, (Date.now() - sessionStartRef.current) / 1000);
      const overallMastery =
        finalNodes.length > 0
          ? Math.round(
              finalNodes.reduce((s, n) => s + n.masteryScore, 0) / finalNodes.length
            )
          : 0;
      const meanCognitiveLoad =
        history.length > 0
          ? Math.round(
              history.reduce((s, f) => s + f.cognitiveLoadScore, 0) / history.length
            )
          : 0;
      const meanReadingAnomaly =
        history.length > 0
          ? Math.round(
              history.reduce((s, f) => s + f.readingAnomalyScore, 0) / history.length
            )
          : 0;
      const counterfactualCount = finalTransitions.filter(
        (t) => t.toState === 'COUNTERFACTUAL_CHALLENGE'
      ).length;

      return {
        id: `viva-${Date.now()}`,
        candidateName,
        projectTitle: project.title,
        completedAtIso: new Date().toISOString(),
        durationSec,
        overallMastery,
        meanCognitiveLoad,
        meanReadingAnomaly,
        counterfactualCount,
        authenticityVerdict: computeAuthenticityVerdict(
          meanReadingAnomaly,
          counterfactualCount,
          overallMastery
        ),
        nodes: finalNodes,
        transitions: finalTransitions
      };
    },
    [candidateName, project.title]
  );

  const triggerProactiveInterrupt = useCallback(
    async (liveFriction: CognitiveFrictionSnapshot) => {
      if (isGenerating || isSpeaking) return;
      if (vivaState !== 'BASELINE_ASK' && vivaState !== 'DEEP_PROBE') return;

      const nowMs = Date.now();
      lastProactiveAtRef.current = nowMs;
      sustainedAnomalyMsRef.current = 0;

      const elapsedSec = +((nowMs - sessionStartRef.current) / 1000).toFixed(1);
      const tx: StateTransitionEvent = {
        id: `tx-proactive-${nowMs}`,
        timestampIso: new Date(nowMs).toISOString(),
        elapsedSec,
        fromState: vivaState,
        toState: 'COUNTERFACTUAL_CHALLENGE',
        nodeId: activeNode.id,
        nodeTitle: activeNode.title,
        reason: `Proactive Live Interrupt: Reading Anomaly (${liveFriction.readingAnomalyScore}/100) sustained >2.5s`,
        cognitiveLoadScore: liveFriction.cognitiveLoadScore,
        readingAnomalyScore: liveFriction.readingAnomalyScore
      };

      const nextTransitions = [...transitions, tx];
      setTransitions(nextTransitions);
      setVivaState('COUNTERFACTUAL_CHALLENGE');
      setIsGenerating(true);

      let promptText = '';
      let feedbackNote = 'Live gaze-triggered counterfactual pivot';

      try {
        const resp = await fetch('/api/viva/next-turn', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            nextState: 'COUNTERFACTUAL_CHALLENGE',
            reason: tx.reason,
            node: activeNode,
            studentAnswer: '',
            friction: liveFriction,
            languageMode,
            proactiveInterrupt: true
          })
        });
        if (resp.ok) {
          const data = await resp.json();
          promptText = data?.reply || '';
          if (data?.feedbackNote) feedbackNote = data.feedbackNote;
        }
      } catch {
        // Fallback below
      }

      if (!promptText || isQuestionRepeated(promptText, activeNode.askedQuestions)) {
        promptText =
          languageMode === 'hinglish'
            ? `Ek second rukiye—"${activeNode.title}" me maan lijiye ${activeNode.edgeCase.toLowerCase()} abhi ho jaye. Aapke code me sabse pehle kya break hoga?`
            : `Hold on right there—let's test a live constraint on "${activeNode.title}". Suppose ${activeNode.edgeCase.toLowerCase()} happens right now; which line breaks first?`;
      }

      const flaggedNodes = project.nodes.map((n, idx) =>
        idx === activeNodeIndex
          ? {
              ...n,
              status: 'flagged' as const,
              askedQuestions: [...n.askedQuestions, promptText]
            }
          : n
      );
      setProject((prev) => ({ ...prev, nodes: flaggedNodes }));
      setIsGenerating(false);

      setDialogue((prev) => [
        ...prev,
        {
          id: `chetana-int-${Date.now()}`,
          speaker: 'chetana',
          text: promptText,
          vivaState: 'COUNTERFACTUAL_CHALLENGE',
          feedbackNote,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        }
      ]);
      speakChetana(promptText);
    },
    [
      activeNode,
      activeNodeIndex,
      isGenerating,
      isSpeaking,
      languageMode,
      project.nodes,
      speakChetana,
      transitions,
      vivaState
    ]
  );

  // Real-time 30 Hz Closed-Loop Sensor Tick (throttled ~10 Hz UI state commit)
  useEffect(() => {
    if (!consentGiven || portalView !== 'viva') return;

    let tickCount = 0;
    const intervalId = window.setInterval(() => {
      tickCount++;
      const now = performance.now();
      const rawSample =
        simulation !== 'none'
          ? generateSyntheticOcularSample(simulation, now)
          : latestFaceMetricsRef.current?.rawOcular ?? {
              timestampMs: now,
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
            };

      const ocularOut = ocularTrackerRef.current.processSample(rawSample);

      if (vivaState === 'CALIBRATION' && tickCount % 3 === 0) {
        const cal = frictionEngineRef.current.recordCalibrationSample(ocularOut);
        setBaseline(cal);
      }

      const acousticSnap = acousticTrackerRef.current.getSnapshot();
      if (simulation === 'nervous_recall') {
        acousticSnap.responseOnsetMs = 2700;
        acousticSnap.pauseRatio = 0.44;
        acousticSnap.tremorDetected = true;
      } else if (simulation === 'reading_offscreen') {
        acousticSnap.responseOnsetMs = 2400;
        acousticSnap.speechRateWpm = 172;
      } else if (simulation === 'confident') {
        acousticSnap.responseOnsetMs = 850;
        acousticSnap.pauseRatio = 0.12;
        acousticSnap.tremorDetected = false;
      }

      const frictionSnap = frictionEngineRef.current.evaluate(ocularOut, acousticSnap);

      // If this Viva is linked to a Proctored Exam attempt, also monitor multi-face/devices/external-voice
      if (activeAttempt && activeExam && (webcamActive || simulation !== 'none')) {
        const proctorSignal = vivaProctorWatchdogRef.current.evaluate({
          nowMs: now,
          allowCandidateSpeech: true,
          face: latestFaceMetricsRef.current,
          ocular: ocularOut,
          friction: frictionSnap,
          audio: acousticTrackerRef.current.getAudioTelemetry()
        });
        if (proctorSignal) {
          const screenshotDataUrl = captureForensicScreenshot(webcamVideoRef.current, {
            participantId: activeAttempt.participantId,
            examCode: activeExam.code,
            reason: proctorSignal.reason
          });
          fetch('/api/proctor/flags', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              attemptId: activeAttempt.id,
              examId: activeExam.id,
              participantId: activeAttempt.participantId,
              participantName: activeAttempt.participantName,
              type: proctorSignal.type,
              severity: proctorSignal.severity,
              reason: proctorSignal.reason,
              screenshotDataUrl,
              faceCount: proctorSignal.faceCount,
              detectedObjects: proctorSignal.detectedObjects,
              audioPeakRms: proctorSignal.audioPeakRms,
              detectedF0: proctorSignal.detectedF0
            })
          })
            .then((r) => (r.ok ? r.json() : null))
            .then((data) => {
              if (
                data?.flag?.id &&
                (proctorSignal.type === 'external_voice' || proctorSignal.type === 'speech_during_mcq')
              ) {
                acousticTrackerRef.current.captureAudioSnippet(3500).then((audioDataUrl) => {
                  if (!audioDataUrl) return;
                  fetch(`/api/proctor/flags/${encodeURIComponent(data.flag.id)}/audio`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ audioDataUrl })
                  }).catch(() => {});
                });
              }
            })
            .catch(() => {});
        }
      }

      // Proactive Watchdog: interrupt live if Reading Anomaly >= 72 persists > 2.5s
      if (
        proactiveMode &&
        (vivaState === 'BASELINE_ASK' || vivaState === 'DEEP_PROBE') &&
        !isGenerating &&
        !isSpeaking &&
        Date.now() - lastProactiveAtRef.current > 15000
      ) {
        if (frictionSnap.readingAnomalyScore >= 72) {
          sustainedAnomalyMsRef.current += 33;
          if (sustainedAnomalyMsRef.current >= 2500) {
            triggerProactiveInterrupt(frictionSnap);
          }
        } else {
          sustainedAnomalyMsRef.current = Math.max(0, sustainedAnomalyMsRef.current - 66);
        }
      } else {
        sustainedAnomalyMsRef.current = 0;
      }

      if (tickCount % 3 === 0) {
        setOcular(ocularOut);
        setFriction(frictionSnap);
        setFrictionHistory((prev) => [...prev.slice(-45), frictionSnap]);

        if (simulation !== 'none') {
          setWebcamMetrics({
            yawDeg: ocularOut.headYawDeg,
            pitchDeg: ocularOut.headPitchDeg,
            rollDeg: ocularOut.headRollDeg,
            leftEyeBlink: 0,
            rightEyeBlink: 0,
            jawOpen: 0,
            mouthSmile: 0,
            isFaceDetected: ocularOut.faceDetected
          });
        }
      }
    }, 33);

    return () => window.clearInterval(intervalId);
  }, [
    activeAttempt,
    activeExam,
    consentGiven,
    isGenerating,
    isSpeaking,
    portalView,
    proactiveMode,
    simulation,
    triggerProactiveInterrupt,
    vivaState,
    webcamActive
  ]);

  const handleSubmitAnswer = async (overrideText?: string) => {
    const text = (overrideText ?? answerInput).trim();
    if (!text || isGenerating || vivaState === 'SESSION_COMPLETE') return;

    const wordCount = text.split(/\s+/).filter(Boolean).length;
    acousticTrackerRef.current.updateFromTranscript(
      wordCount,
      Math.max(800, performance.now() - answerStartedAtRef.current)
    );

    const candidateTurn: DialogueTurn = {
      id: `cand-${Date.now()}`,
      speaker: 'candidate',
      text,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    };
    setDialogue((prev) => [...prev, candidateTurn]);
    if (!overrideText) setAnswerInput('');

    if (vivaState === 'CALIBRATION') {
      frictionEngineRef.current.finalizeCalibration();
      setBaseline(frictionEngineRef.current.getBaseline());
    }

    const decision = decideNextVivaTurn({
      currentState: vivaState,
      activeNodeIndex,
      nodes: project.nodes,
      studentAnswer: text,
      friction,
      sessionStartMs: sessionStartRef.current
    });

    const heuristicPct = Math.round(evaluateAnswerSubstance(text, activeNode) * 100);
    const updatedTransitions = [...transitions, decision.transitionLogged];
    setTransitions(updatedTransitions);
    setVivaState(decision.nextState);
    setActiveNodeIndex(decision.activeNodeIndex);

    setIsGenerating(true);
    const targetNode = project.nodes[decision.activeNodeIndex] ?? project.nodes[0];
    let nextQuestion = '';
    let geminiRubricScore: number | null = null;
    let feedbackNote = '';

    try {
      const resp = await fetch('/api/viva/next-turn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nextState: decision.nextState,
          reason: decision.reason,
          node: activeNode,
          nextNode: targetNode,
          studentAnswer: text,
          friction,
          languageMode
        })
      });
      if (resp.ok) {
        const data = await resp.json();
        nextQuestion = data?.reply || '';
        if (typeof data?.rubricScore === 'number') geminiRubricScore = data.rubricScore;
        if (typeof data?.feedbackNote === 'string') feedbackNote = data.feedbackNote;
      }
    } catch {
      // Fallback handled below
    }

    if (!nextQuestion || isQuestionRepeated(nextQuestion, targetNode.askedQuestions)) {
      nextQuestion =
        decision.nextState === 'COUNTERFACTUAL_CHALLENGE'
          ? `Pause there—suppose ${targetNode.edgeCase.toLowerCase()} occurs in "${targetNode.title}". Walk me through what fails first in your code.`
          : decision.nextState === 'COGNITIVE_SCAFFOLD'
          ? `Take your time. Looking at "${targetNode.title}", what is the main safeguard against ${targetNode.edgeCase.toLowerCase()}?`
          : decision.nextState === 'SESSION_COMPLETE'
          ? `Thank you, ${candidateName}. All core concepts of "${project.title}" have been assessed and your scorecard is ready.`
          : `Now let's inspect "${targetNode.title}": how does it address ${targetNode.keyTradeoff.toLowerCase()}?`;
    }

    const blendedPct =
      geminiRubricScore !== null
        ? Math.round(heuristicPct * 0.4 + geminiRubricScore * 0.6)
        : heuristicPct;

    const finalNodes = project.nodes.map((node, idx) => {
      let updated = { ...node };
      if (idx === activeNodeIndex && vivaState !== 'CALIBRATION') {
        const newMastery = Math.max(node.masteryScore, blendedPct);
        let nextStatus = node.status === 'untested' ? 'probing' : node.status;
        if (decision.nextState === 'COUNTERFACTUAL_CHALLENGE') {
          nextStatus = 'flagged';
        } else if (
          decision.nextState === 'VERIFIED_ADVANCE' ||
          decision.nextState === 'SESSION_COMPLETE'
        ) {
          nextStatus = node.status === 'flagged' && blendedPct < 55 ? 'flagged' : 'verified';
        }
        updated = {
          ...updated,
          attempts: node.attempts + 1,
          masteryScore: newMastery,
          status: nextStatus
        };
      }
      if (idx === decision.activeNodeIndex) {
        updated = {
          ...updated,
          askedQuestions: [...updated.askedQuestions, nextQuestion]
        };
      }
      return updated;
    });

    setProject((prev) => ({ ...prev, nodes: finalNodes }));
    setIsGenerating(false);

    const chetanaTurn: DialogueTurn = {
      id: `chetana-${Date.now()}`,
      speaker: 'chetana',
      text: nextQuestion,
      vivaState: decision.nextState,
      feedbackNote: feedbackNote || undefined,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    };
    setDialogue((prev) => [...prev, chetanaTurn]);
    speakChetana(nextQuestion);

    if (decision.nextState === 'SESSION_COMPLETE') {
      const completed = buildCompletedSummary(finalNodes, updatedTransitions, frictionHistory);
      const updatedHistory = saveVivaSession(completed);
      setSavedSessions(updatedHistory);
      setSummarySession(completed);

      if (activeAttempt) {
        fetch(`/api/proctor/attempts/${encodeURIComponent(activeAttempt.id)}/progress`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            submit: true,
            vivaMastery: completed.overallMastery,
            authenticityVerdict: completed.authenticityVerdict,
            latestStatusText: `Viva Completed (${completed.overallMastery}% · ${completed.authenticityVerdict})`
          })
        }).catch(() => {});
      }
    }
  };

  const handleToggleMicStt = () => {
    if (!speechServiceRef.current) return;
    if (isListeningStt) {
      speechServiceRef.current.stopSpeechRecognition();
      setIsListeningStt(false);
      return;
    }
    const ok = speechServiceRef.current.startSpeechRecognition(
      (transcript) => {
        setAnswerInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
        setIsListeningStt(false);
      },
      () => setIsListeningStt(false),
      languageMode
    );
    setIsListeningStt(ok);
  };

  const handleResetViva = (newProj?: ProjectArtifact) => {
    const target = newProj ?? {
      ...project,
      nodes: project.nodes.map((n) => ({
        ...n,
        status: 'untested',
        attempts: 0,
        askedQuestions: [],
        masteryScore: 0
      }))
    };
    ocularTrackerRef.current.reset();
    frictionEngineRef.current.reset();
    sustainedAnomalyMsRef.current = 0;
    lastProactiveAtRef.current = 0;
    setSummarySession(null);
    setProject(target);
    setActiveNodeIndex(0);
    setVivaState('CALIBRATION');
    setTransitions([]);
    setFrictionHistory([]);
    setBaseline(frictionEngineRef.current.getBaseline());
    sessionStartRef.current = Date.now();
    if (consentGiven) {
      launchOpeningTurn(target);
    }
  };

  const handleExportPdf = async (overrideSession?: SavedVivaSession) => {
    const { exportVivaAuditPdf } = await import('./lib/vivaReportPdf');
    if (overrideSession) {
      exportVivaAuditPdf({
        candidateName: overrideSession.candidateName,
        projectTitle: overrideSession.projectTitle,
        startedAtIso: overrideSession.completedAtIso,
        durationSec: overrideSession.durationSec,
        nodes: overrideSession.nodes,
        transitions: overrideSession.transitions,
        frictionHistory: []
      });
      return;
    }

    exportVivaAuditPdf({
      candidateName,
      projectTitle: project.title,
      startedAtIso: new Date(sessionStartRef.current).toISOString(),
      durationSec: (Date.now() - sessionStartRef.current) / 1000,
      nodes: project.nodes,
      transitions,
      frictionHistory
    });
  };

  const codeLines = activeNode.codeSnippet.split('\n');
  const candidateInitials = candidateName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('') || 'C';

  return (
    <div className="app-shell">
      <div className="ambient-canvas" aria-hidden="true">
        <div className="ambient-orb ambient-orb-1" />
        <div className="ambient-orb ambient-orb-2" />
        <div className="ambient-grid" />
      </div>

      {joinModalOpen && (
        <ProctorJoinModal
          initialCode={initialExamCode}
          acousticTracker={acousticTrackerRef.current}
          onClose={() => setJoinModalOpen(false)}
          onJoined={async ({ exam, attempt, webcamActive: camOk, demoMode }) => {
            setJoinModalOpen(false);
            setActiveExam(exam);
            setActiveAttempt(attempt);
            setCandidateName(attempt.participantName);
            setExamDemoMode(demoMode);
            setExamPreviewMode(false);
            setWebcamActive(camOk);

            if (exam.mode === 'viva') {
              const linkedProj = buildLocalConceptGraph(
                exam.projectTitle || exam.title,
                exam.projectNotes || exam.title
              );
              setConsentGiven(true);
              setPortalView('viva');
              handleResetViva(linkedProj);
              if (camOk && webcamVideoRef.current) {
                await globalFaceTracker.startWebcam(webcamVideoRef.current, (m) => {
                  latestFaceMetricsRef.current = m;
                  setWebcamMetrics(m);
                });
              }
            } else {
              setPortalView('exam');
            }
          }}
        />
      )}

      {portalView === 'viva' && !consentGiven && !joinModalOpen && (
        <ConsentModal
          onAccept={handleConsentAccept}
          onStartDemoOnly={handleConsentDemoOnly}
          onJoinExam={() => setJoinModalOpen(true)}
          onOpenConductor={() => setPortalView('conductor')}
        />
      )}

      {projectModalOpen && (
        <ProjectSetupModal
          activeProject={project}
          onSelectProject={(proj) => handleResetViva(proj)}
          onClose={() => setProjectModalOpen(false)}
        />
      )}

      {summarySession && (
        <VivaSummaryModal
          session={summarySession}
          onExportPdf={() => handleExportPdf(summarySession)}
          onStartNew={() => handleResetViva()}
          onClose={() => setSummarySession(null)}
        />
      )}

      {historyModalOpen && (
        <SessionHistoryModal
          sessions={savedSessions}
          onExportSession={(s) => handleExportPdf(s)}
          onClearAll={() => {
            clearVivaSessions();
            setSavedSessions([]);
          }}
          onClose={() => setHistoryModalOpen(false)}
        />
      )}

      {portalView === 'exam' && activeExam && activeAttempt ? (
        <ExamRunner
          exam={activeExam}
          initialAttempt={activeAttempt}
          webcamActive={webcamActive}
          demoMode={examDemoMode}
          previewMode={examPreviewMode}
          acousticTracker={acousticTrackerRef.current}
          onExitExam={() => {
            globalFaceTracker.stopWebcam();
            acousticTrackerRef.current.stop();
            setWebcamActive(false);
            setPortalView(examPreviewMode ? 'conductor' : 'viva');
            setExamPreviewMode(false);
            setActiveExam(null);
            setActiveAttempt(null);
          }}
          onProceedToHybridViva={async (updatedAttempt, mcqResult) => {
            setActiveAttempt(updatedAttempt);
            const focusTopics =
              mcqResult.weakTopics.length > 0
                ? mcqResult.weakTopics.join(', ')
                : activeExam.title;
            const hybridProj = buildLocalConceptGraph(
              `${activeExam.title} (Oral Defense)`,
              `${activeExam.projectNotes || ''}\nFocus topics from MCQ (${mcqResult.score}/${mcqResult.total}): ${focusTopics}`
            );
            setConsentGiven(true);
            setPortalView('viva');
            handleResetViva(hybridProj);
            if (!examDemoMode && webcamVideoRef.current) {
              const ok = await globalFaceTracker.startWebcam(webcamVideoRef.current, (m) => {
                latestFaceMetricsRef.current = m;
                setWebcamMetrics(m);
              });
              setWebcamActive(ok);
            }
          }}
        />
      ) : (
        <>
          {/* Top Navigation */}
          <header className="topbar">
            <div className="brand-group">
              <div className="brand-mark">CV</div>
              <div className="brand-copy">
                <div className="brand-title">Chetana VivaGuard</div>
                <div className="brand-sub">AI Exam &amp; Viva Proctoring</div>
              </div>

              <div className="portal-switcher" role="navigation" aria-label="Portal Mode">
                <button
                  type="button"
                  className={`seg-btn ${portalView === 'viva' ? 'active' : ''}`}
                  onClick={() => setPortalView('viva')}
                >
                  <Sparkles size={13} />
                  <span>AI Viva</span>
                </button>
                <button
                  type="button"
                  className="seg-btn"
                  onClick={() => setJoinModalOpen(true)}
                >
                  <ClipboardCheck size={13} />
                  <span>Take Exam</span>
                </button>
                <button
                  type="button"
                  className={`seg-btn ${portalView === 'conductor' ? 'active' : ''}`}
                  onClick={() => setPortalView('conductor')}
                >
                  <LayoutDashboard size={13} />
                  <span>Conductor</span>
                </button>
              </div>

              {portalView === 'viva' && (
                <button
                  type="button"
                  className="project-pill-btn"
                  onClick={() => setProjectModalOpen(true)}
                  title="Switch sample project or upload source code"
                >
                  <Code2 size={14} />
                  <span>{project.title}</span>
                  <ChevronDown size={13} className="pill-caret" />
                </button>
              )}
            </div>

            {portalView === 'viva' && (
              <div className="toolbar-actions">
                <div className="toolbar-segmented" role="group" aria-label="Session Controls">
                  <button
                    type="button"
                    className={`seg-btn ${proactiveMode ? 'active' : ''}`}
                    onClick={() => setProactiveMode((v) => !v)}
                    title="Auto-interrupt live when reading sweeps persist"
                  >
                    <ShieldAlert size={14} />
                    <span>{proactiveMode ? 'Auto-Interrupt' : 'Manual'}</span>
                  </button>

                  <button
                    type="button"
                    className={`seg-btn ${languageMode === 'hinglish' ? 'active' : ''}`}
                    onClick={() =>
                      setLanguageMode((m) => (m === 'english' ? 'hinglish' : 'english'))
                    }
                    title="Switch Chetana speech & questions between English and Hinglish"
                  >
                    <Languages size={14} />
                    <span>{languageMode === 'hinglish' ? 'Hinglish' : 'English'}</span>
                  </button>

                  <button
                    type="button"
                    className={`seg-btn ${!isAudioMuted ? 'active' : ''}`}
                    onClick={() => {
                      setIsAudioMuted((m) => {
                        const next = !m;
                        if (next) {
                          speechServiceRef.current?.stopSpeaking();
                          setIsSpeaking(false);
                        }
                        return next;
                      });
                    }}
                    title={isAudioMuted ? 'Unmute Chetana Voice' : 'Mute Chetana Voice'}
                  >
                    {isAudioMuted ? <VolumeX size={14} /> : <Volume2 size={14} />}
                    <span>{isAudioMuted ? 'Muted' : 'Voice'}</span>
                  </button>
                </div>

                <button
                  type="button"
                  className="tool-btn"
                  onClick={() => setHistoryModalOpen(true)}
                  title="View past saved viva audits"
                >
                  <History size={14} />
                  <span>History ({savedSessions.length})</span>
                </button>

                <button
                  type="button"
                  className={`tool-btn ${showObserverHud ? 'active' : ''}`}
                  onClick={() => setShowObserverHud((v) => !v)}
                >
                  {showObserverHud ? <Eye size={14} /> : <EyeOff size={14} />}
                  <span>Observer</span>
                </button>

                <button
                  type="button"
                  className="tool-btn icon-only"
                  onClick={() => handleResetViva()}
                  title="Restart Viva Session"
                  aria-label="Restart Viva Session"
                >
                  <RotateCcw size={14} />
                </button>
              </div>
            )}
          </header>

          {portalView === 'conductor' ? (
            <ConductorDashboard
              onPreviewExam={(draftExam) => {
                const count =
                  draftExam.drawMode === 'random_draw' && (draftExam.drawCount || 0) > 0
                    ? Math.min(draftExam.questions.length, draftExam.drawCount!)
                    : draftExam.questions.length;
                const order = Array.from({ length: count }, (_, i) => i);
                const optOrders = draftExam.questions.map((q) =>
                  q.options.map((_, i) => i)
                );
                const nowMs = Date.now();
                const totalDurMs =
                  draftExam.timerMode === 'per_question'
                    ? draftExam.perQuestionSec * Math.max(1, count) * 1000
                    : draftExam.durationSec * 1000;
                setActiveExam(draftExam);
                setActiveAttempt({
                  id: `preview-att-${nowMs}`,
                  examId: draftExam.id,
                  examCode: draftExam.code,
                  participantId: 'PREVIEW-01',
                  participantName: 'Conductor Preview',
                  mode: draftExam.mode,
                  startedAtMs: nowMs,
                  expiresAtMs: nowMs + totalDurMs,
                  status: 'in_progress',
                  currentQuestionIndex: 0,
                  totalQuestions: count,
                  answeredCount: 0,
                  flagCount: 0,
                  maxFlags: draftExam.maxFlags,
                  flagLimitReached: false,
                  latestStatusText: 'Preview Mode',
                  lastHeartbeatAtIso: new Date(nowMs).toISOString(),
                  questionOrder: order,
                  optionOrders: optOrders,
                  flags: []
                });
                setExamDemoMode(true);
                setExamPreviewMode(true);
                setWebcamActive(false);
                setPortalView('exam');
              }}
            />
          ) : (
            /* Main Split Workspace */
      <main className={`workspace ${showObserverHud ? 'with-hud' : 'solo'}`}>
        <section className="student-stage-col">
          {/* Interactive Concept Stepper */}
          <div className="concept-stepper" aria-label="Concept Defense Progress">
            {project.nodes.map((node, idx) => {
              const isCurrent = idx === activeNodeIndex;
              return (
                <button
                  key={node.id}
                  type="button"
                  className={`step-pill ${isCurrent ? 'current' : ''} ${node.status}`}
                  onClick={() => setShowCodeDrawer((prev) => (isCurrent ? !prev : true))}
                  title={`${node.title} — Tradeoff: ${node.keyTradeoff}`}
                >
                  <span className="step-num">{idx + 1}</span>
                  <span className="step-title">{node.title}</span>
                  {node.masteryScore > 0 && (
                    <span className="step-score">{node.masteryScore}%</span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Chetana 2D Examiner Viewport */}
          <div className={`avatar-viewport ${vivaState === 'COUNTERFACTUAL_CHALLENGE' ? 'alert-ring' : ''}`}>
            <div className="stage-overlay-pill">
              <span className={`state-dot ${vivaState === 'COUNTERFACTUAL_CHALLENGE' ? 'danger' : 'ok'}`} />
              <span>Chetana</span>
              <span className="pill-divider">·</span>
              <span className="pill-state">{vivaState.replace(/_/g, ' ')}</span>
              {isSpeaking && (
                <span className="eq-bars" aria-label="Speaking">
                  <i />
                  <i />
                  <i />
                </span>
              )}
            </div>
            <ChetanaMasterAnimeStage
              gesture={directive.gesture}
              emotion={directive.emotion}
              triggerAction={directive.triggerAction}
              isSpeaking={isSpeaking}
              enableGazeTracking={true}
              motionIntensity={1.1}
              webcamMetrics={webcamMetrics}
              atmosphere="therapist_office"
              cameraPreset="medium"
              gazeMode={webcamMetrics?.isFaceDetected ? 'webcam' : 'client'}
              enableDof={false}
              scale={1}
              hideOverlays={true}
            />
          </div>

          {/* Collapsible Code Snippet Card */}
          <div className={`code-defense-card ${showCodeDrawer ? 'expanded' : ''}`}>
            <div className="code-header">
              <div className="code-title-group">
                <span className="concept-kicker">
                  Concept {activeNodeIndex + 1}/{project.nodes.length}
                </span>
                <strong>{activeNode.title}</strong>
                <span className="tradeoff-tag">{activeNode.keyTradeoff}</span>
              </div>
              <button
                type="button"
                className="code-toggle-btn"
                aria-expanded={showCodeDrawer}
                onClick={() => setShowCodeDrawer((v) => !v)}
              >
                <Code2 size={13} />
                <span>{showCodeDrawer ? 'Hide Code' : `Inspect Code (${codeLines.length} lines)`}</span>
                {showCodeDrawer ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
              </button>
            </div>
            <div className={`code-drawer-collapse ${showCodeDrawer ? 'open' : ''}`}>
              <div className="code-drawer-inner">
                <div className="code-block numbered">
                  {codeLines.map((line, i) => (
                    <div key={i} className="code-line">
                      <span className="line-num">{String(i + 1).padStart(2, '0')}</span>
                      <span className="line-text">{line || ' '}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Dialogue Transcript */}
          <div className="dialogue-feed">
            {dialogue.map((turn) => (
              <div key={turn.id} className={`bubble-row ${turn.speaker}`}>
                {turn.speaker === 'chetana' && (
                  <div className="chat-avatar chetana" aria-hidden="true">C</div>
                )}
                <div className={`bubble ${turn.speaker}`}>
                  <div className="bubble-meta">
                    <span className="speaker-name">
                      {turn.speaker === 'chetana' ? 'Chetana · Examiner' : candidateName}
                    </span>
                    {turn.vivaState && (
                      <span className="state-chip">{turn.vivaState.replace(/_/g, ' ')}</span>
                    )}
                    <span className="turn-time">{turn.timestamp}</span>
                  </div>
                  <p>{turn.text}</p>
                  {turn.feedbackNote && (
                    <div className="feedback-note">Note: {turn.feedbackNote}</div>
                  )}
                </div>
                {turn.speaker === 'candidate' && (
                  <div className="chat-avatar candidate" aria-hidden="true">{candidateInitials}</div>
                )}
              </div>
            ))}
            {isGenerating && (
              <div className="bubble-row chetana">
                <div className="chat-avatar chetana" aria-hidden="true">C</div>
                <div className="bubble chetana typing-bubble">
                  <span className="typing-dot" />
                  <span className="typing-dot" />
                  <span className="typing-dot" />
                </div>
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          {/* Quick Demo Answers + Composer */}
          <div className="composer-wrap">
            <div className="quick-test-row">
              <span className="quick-label">
                <Sparkles size={12} /> Quick Reply:
              </span>
              <button
                type="button"
                className="quick-chip"
                onClick={() =>
                  handleSubmitAnswer(
                    `In ${activeNode.title}, we handle the primary path safely because ${activeNode.keyTradeoff.toLowerCase()}, and guard against ${activeNode.edgeCase.toLowerCase()}.`
                  )
                }
              >
                Solid Technical Answer
              </button>
              <button
                type="button"
                className="quick-chip"
                onClick={() =>
                  handleSubmitAnswer(
                    `Uhh, I think it checks the primary state first and then continues if nothing is cached.`
                  )
                }
              >
                Brief / Hesitant Answer
              </button>
            </div>

            <form
              className="composer-form"
              onSubmit={(e) => {
                e.preventDefault();
                handleSubmitAnswer();
              }}
            >
              <button
                type="button"
                className={`mic-btn ${isListeningStt ? 'recording' : ''}`}
                onClick={handleToggleMicStt}
                title="Speak your viva answer (English/Hinglish)"
              >
                {isListeningStt ? <MicOff size={18} /> : <Mic size={18} />}
              </button>
              <input
                type="text"
                className="composer-input"
                placeholder={
                  vivaState === 'SESSION_COMPLETE'
                    ? 'Viva complete — view scorecard or download PDF Audit Report'
                    : 'Explain your code reasoning or click the mic to speak...'
                }
                value={answerInput}
                onChange={(e) => setAnswerInput(e.target.value)}
                disabled={isGenerating || vivaState === 'SESSION_COMPLETE'}
              />
              <button
                type="submit"
                className="send-btn"
                disabled={isGenerating || !answerInput.trim() || vivaState === 'SESSION_COMPLETE'}
              >
                <Send size={15} />
                <span>{isGenerating ? 'Evaluating...' : 'Respond'}</span>
              </button>
            </form>
          </div>
        </section>

        {showObserverHud && (
          <ObserverHud
            ocular={ocular}
            friction={friction}
            frictionHistory={frictionHistory}
            baseline={baseline}
            vivaState={vivaState}
            nodes={project.nodes}
            activeNodeIndex={activeNodeIndex}
            transitions={transitions}
            simulation={simulation}
            onSimulationChange={(s) => {
              ocularTrackerRef.current.reset();
              sustainedAnomalyMsRef.current = 0;
              setSimulation(s);
            }}
            onExportPdf={() => handleExportPdf()}
            webcamVideoRef={webcamVideoRef}
            webcamActive={webcamActive}
          />
        )}
      </main>
          )}
        </>
      )}
    </div>
  );
};

export default App;
