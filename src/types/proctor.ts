export type ExamMode = 'mcq' | 'viva' | 'hybrid';
export type TimerMode = 'global' | 'per_question';
export type FlagLimitPolicy = 'flag_and_continue' | 'auto_submit';
export type QuestionDifficulty = 'easy' | 'medium' | 'hard';
export type QuestionDrawMode = 'all' | 'random_draw' | 'difficulty_blueprint';

export interface DifficultyBlueprint {
  easy: number;
  medium: number;
  hard: number;
}

export type ProctorViolationType =
  | 'multiple_faces'
  | 'face_missing'
  | 'device_detected'
  | 'book_detected'
  | 'suspicious_head_pose'
  | 'reading_sweep'
  | 'external_voice'
  | 'speech_during_mcq'
  | 'tab_switch'
  | 'fullscreen_exit'
  | 'camera_obstructed';

export type ProctorSeverity = 'medium' | 'high' | 'critical';

export interface McqQuestion {
  id: string;
  prompt: string;
  options: string[];
  correctIndex: number;
  topic?: string;
  difficulty?: QuestionDifficulty;
  explanation?: string;
}

export interface ExamConfig {
  id: string;
  code: string;
  title: string;
  mode: ExamMode;
  timerMode: TimerMode;
  durationSec: number;
  perQuestionSec: number;
  maxFlags: number;
  flagPolicy: FlagLimitPolicy;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  drawMode?: QuestionDrawMode;
  drawCount?: number;
  difficultyBlueprint?: DifficultyBlueprint;
  projectTitle?: string;
  projectNotes?: string;
  createdAtIso: string;
  questions: McqQuestion[];
}

export interface ProctorFlagEvent {
  id: string;
  examId: string;
  attemptId: string;
  participantId: string;
  participantName: string;
  type: ProctorViolationType;
  severity: ProctorSeverity;
  reason: string;
  questionIndex?: number;
  timestampIso: string;
  elapsedSec: number;
  screenshotUrl?: string;
  audioUrl?: string;
  faceCount?: number;
  detectedObjects?: string[];
  audioPeakRms?: number;
  detectedF0?: number;
}

export interface ParticipantAttempt {
  id: string;
  examId: string;
  examCode: string;
  participantId: string;
  participantName: string;
  mode: ExamMode;
  startedAtMs: number;
  expiresAtMs: number;
  status: 'in_progress' | 'submitted' | 'flagged_completed';
  currentQuestionIndex: number;
  totalQuestions: number;
  answeredCount: number;
  flagCount: number;
  maxFlags: number;
  flagLimitReached: boolean;
  mcqScore?: number;
  mcqTotal?: number;
  vivaMastery?: number;
  authenticityVerdict?: string;
  latestStatusText: string;
  lastHeartbeatAtIso: string;
  questionOrder: number[];
  optionOrders: number[][];
  flags: ProctorFlagEvent[];
  submittedAtIso?: string;
}

export interface VoiceCalibrationProfile {
  calibrated: boolean;
  baselineF0Mean: number;
  baselineF0Std: number;
  baselineCentroid: number;
  noiseFloorRms: number;
}
