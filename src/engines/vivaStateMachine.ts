/**
 * Gaze-Triggered Viva State Machine (Layer 3 — AIRIC AI Viva System)
 *
 * Deterministic control engine that links real-time Dual-Axis Cognitive Friction
 * directly to viva progression and Chetana 2D avatar acting states:
 *   CALIBRATION -> BASELINE_ASK -> (DEEP_PROBE | COGNITIVE_SCAFFOLD | COUNTERFACTUAL_CHALLENGE)
 *   -> VERIFIED_ADVANCE -> SESSION_COMPLETE
 */

import { CognitiveFrictionSnapshot } from './cognitiveFrictionEngine';
import { ConceptNode } from './conceptGraph';
import { AvatarEmotion, AvatarGesture } from '../lib/avatarTypes';

export type VivaState =
  | 'CALIBRATION'
  | 'BASELINE_ASK'
  | 'DEEP_PROBE'
  | 'COGNITIVE_SCAFFOLD'
  | 'COUNTERFACTUAL_CHALLENGE'
  | 'VERIFIED_ADVANCE'
  | 'SESSION_COMPLETE';

export interface StateTransitionEvent {
  id: string;
  timestampIso: string;
  elapsedSec: number;
  fromState: VivaState;
  toState: VivaState;
  nodeId: string;
  nodeTitle: string;
  reason: string;
  cognitiveLoadScore: number;
  readingAnomalyScore: number;
}

export interface ExaminerBehaviorDirective {
  state: VivaState;
  emotion: AvatarEmotion;
  gesture: AvatarGesture;
  triggerAction?: 'agree_nod' | 'deep_empathy_nod' | 'curious_tilt' | 'reassuring_shake' | 'alert_perk' | 'notes_glance';
  promptIntent: string;
}

export interface VivaTurnDecision {
  nextState: VivaState;
  activeNodeIndex: number;
  reason: string;
  examinerDirective: ExaminerBehaviorDirective;
  transitionLogged: StateTransitionEvent;
}

/**
 * Evaluates answer substance using simple deterministic structural signals
 * (length, technical term overlap with the Concept Node, reasoning connectors).
 */
export function evaluateAnswerSubstance(answerText: string, node: ConceptNode): number {
  const clean = answerText.trim().toLowerCase();
  if (!clean) return 0;

  const words = clean.split(/\s+/).filter(Boolean);
  let score = Math.min(0.45, words.length / 45);

  const keywords = (node.title + ' ' + node.summary + ' ' + node.keyTradeoff + ' ' + node.codeSnippet)
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((w) => w.length >= 4);

  const uniqueKeywords = Array.from(new Set(keywords));
  let hits = 0;
  for (const kw of uniqueKeywords) {
    if (clean.includes(kw)) hits++;
  }
  score += Math.min(0.35, hits * 0.07);

  if (/\b(because|since|therefore|tradeoff|however|if|fails|latency|complexity|memory|cache)\b/i.test(clean)) {
    score += 0.2;
  }

  return +Math.min(1, score).toFixed(2);
}

/**
 * Maps any VivaState to Chetana 2D Avatar acting parameters.
 */
export function getExaminerDirective(state: VivaState): ExaminerBehaviorDirective {
  switch (state) {
    case 'CALIBRATION':
      return {
        state,
        emotion: 'happy',
        gesture: 'namaste',
        triggerAction: 'agree_nod',
        promptIntent: 'Warm baseline calibration greeting to measure normal eye & voice rhythm.'
      };
    case 'BASELINE_ASK':
      return {
        state,
        emotion: 'neutral',
        gesture: 'idle_desk',
        triggerAction: 'notes_glance',
        promptIntent: 'Ask a clear, grounded opening question on the active project Concept Node.'
      };
    case 'DEEP_PROBE':
      return {
        state,
        emotion: 'calm',
        gesture: 'chin_rest',
        triggerAction: 'curious_tilt',
        promptIntent: 'Probe architectural tradeoffs, complexity, and design reasoning one level deeper.'
      };
    case 'COGNITIVE_SCAFFOLD':
      return {
        state,
        emotion: 'empathy',
        gesture: 'heart_empathy',
        triggerAction: 'deep_empathy_nod',
        promptIntent: 'High cognitive load without reading anomaly: provide a gentle conceptual scaffold/hint.'
      };
    case 'COUNTERFACTUAL_CHALLENGE':
      return {
        state,
        emotion: 'surprised',
        gesture: 'chin_rest',
        triggerAction: 'alert_perk',
        promptIntent: 'Reading/off-screen spike detected: pivot immediately to a live "what-if" perturbation on their exact code.'
      };
    case 'VERIFIED_ADVANCE':
      return {
        state,
        emotion: 'happy',
        gesture: 'wave',
        triggerAction: 'agree_nod',
        promptIntent: 'Concept verified! Acknowledge concisely and transition to the next Concept Node.'
      };
    case 'SESSION_COMPLETE':
      return {
        state,
        emotion: 'happy',
        gesture: 'namaste',
        triggerAction: 'agree_nod',
        promptIntent: 'Conclude the viva warmly and summarize mastery highlights.'
      };
  }
}

/**
 * Deterministic transition function at the core of the patentable closed loop.
 */
export function decideNextVivaTurn(params: {
  currentState: VivaState;
  activeNodeIndex: number;
  nodes: ConceptNode[];
  studentAnswer: string;
  friction: CognitiveFrictionSnapshot;
  sessionStartMs: number;
  nowMs?: number;
}): VivaTurnDecision {
  const {
    currentState,
    activeNodeIndex,
    nodes,
    studentAnswer,
    friction,
    sessionStartMs,
    nowMs = Date.now()
  } = params;

  const currentNode = nodes[activeNodeIndex] ?? nodes[0];
  const answerScore = evaluateAnswerSubstance(studentAnswer, currentNode);
  const elapsedSec = +((nowMs - sessionStartMs) / 1000).toFixed(1);

  let nextState: VivaState = 'BASELINE_ASK';
  let nextIndex = activeNodeIndex;
  let reason = '';

  if (currentState === 'CALIBRATION') {
    nextState = 'BASELINE_ASK';
    reason = 'Baseline calibration complete → Starting Concept Node 1';
  } else if (
    friction.readingAnomalyScore >= 56 &&
    currentState !== 'COUNTERFACTUAL_CHALLENGE'
  ) {
    // Priority 1: External reading / off-screen sweep detected -> immediate live counterfactual!
    nextState = 'COUNTERFACTUAL_CHALLENGE';
    reason = `Reading Anomaly (${friction.readingAnomalyScore}/100) crossed threshold → Live Counterfactual Pivot`;
  } else if (
    friction.cognitiveLoadScore >= 58 &&
    friction.readingAnomalyScore < 56 &&
    answerScore < 0.65 &&
    currentState !== 'COGNITIVE_SCAFFOLD'
  ) {
    // Priority 2: Honest high cognitive load -> fair conceptual scaffold
    nextState = 'COGNITIVE_SCAFFOLD';
    reason = `High Recall Load (${friction.cognitiveLoadScore}/100, low anomaly) → Supportive Scaffold`;
  } else if (currentState === 'BASELINE_ASK' && answerScore >= 0.45) {
    // Solid baseline answer -> probe tradeoffs deeper
    nextState = 'DEEP_PROBE';
    reason = `Baseline clear (substance ${Math.round(answerScore * 100)}%) → Deep Tradeoff Probe`;
  } else if (
    (currentState === 'DEEP_PROBE' ||
      currentState === 'COGNITIVE_SCAFFOLD' ||
      currentState === 'COUNTERFACTUAL_CHALLENGE') &&
    (answerScore >= 0.48 || currentNode.attempts >= 2)
  ) {
    // Advance to next untested node or finish session
    if (activeNodeIndex + 1 < nodes.length) {
      nextState = 'VERIFIED_ADVANCE';
      nextIndex = activeNodeIndex + 1;
      reason =
        currentState === 'COUNTERFACTUAL_CHALLENGE' && answerScore < 0.48
          ? `Node flagged after counterfactual; advancing to Concept ${nextIndex + 1}`
          : `Concept verified (substance ${Math.round(answerScore * 100)}%) → Advancing to Concept ${nextIndex + 1}`;
    } else {
      nextState = 'SESSION_COMPLETE';
      reason = 'All Concept Nodes evaluated → Viva Complete';
    }
  } else {
    // Insufficient answer on baseline -> probe or scaffold gently
    nextState = friction.readingAnomalyScore >= 45 ? 'COUNTERFACTUAL_CHALLENGE' : 'DEEP_PROBE';
    reason = `Follow-up needed on ${currentNode.title} (substance ${Math.round(answerScore * 100)}%)`;
  }

  const targetNode = nodes[nextIndex] ?? currentNode;
  const transitionLogged: StateTransitionEvent = {
    id: `tx-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
    timestampIso: new Date(nowMs).toISOString(),
    elapsedSec,
    fromState: currentState,
    toState: nextState,
    nodeId: targetNode.id,
    nodeTitle: targetNode.title,
    reason,
    cognitiveLoadScore: friction.cognitiveLoadScore,
    readingAnomalyScore: friction.readingAnomalyScore
  };

  return {
    nextState,
    activeNodeIndex: nextIndex,
    reason,
    examinerDirective: getExaminerDirective(nextState),
    transitionLogged
  };
}

/**
 * Checks whether a candidate question repeats prior wording (zero-repeat guarantee).
 */
export function isQuestionRepeated(candidate: string, previousQuestions: string[]): boolean {
  const norm = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, '')
      .split(/\s+/)
      .filter((w) => w.length > 3);

  const candSet = new Set(norm(candidate));
  if (candSet.size === 0) return false;

  for (const prev of previousQuestions) {
    const prevSet = new Set(norm(prev));
    if (prevSet.size === 0) continue;
    let overlap = 0;
    for (const w of candSet) {
      if (prevSet.has(w)) overlap++;
    }
    const jaccard = overlap / (candSet.size + prevSet.size - overlap);
    if (jaccard >= 0.72) return true;
  }
  return false;
}
