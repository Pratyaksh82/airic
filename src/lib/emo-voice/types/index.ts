/**
 * emo-voice Core Type Definitions
 * Acoustic Telemetry, Speech Emotion Recognition (SER), and Procedural Soundscape
 */

export interface VocalAcousticFeatures {
  f0: number;               // Fundamental frequency (pitch in Hz)
  pitchVariance: number;    // Semitone deviation across window
  rms: number;              // Root Mean Square loudness (0.0 to 1.0)
  zcr: number;              // Zero Crossing Rate (noise/unvoiced speech indicator)
  jitter: number;           // Cycle-to-cycle frequency perturbation (vocal micro-tremor)
  shimmer: number;          // Cycle-to-cycle amplitude perturbation (vocal instability)
  spectralCentroid: number; // Brightness / sharpness of voice in Hz
  pauseRatio: number;       // Ratio of silence to speech in observation window
}

export interface VoiceEmotionEstimate {
  valence: number;          // -1.0 (deep distress/sadness) to +1.0 (pure joy)
  arousal: number;          // -1.0 (exhaustion/flat affect) to +1.0 (panic/high agitation)
  stressLevel: number;      // 0.0 (deep calm) to 1.0 (acute panic/overwhelm)
  tremorDetected: boolean;  // True if involuntary vocal cords tremor is observed
  flatAffectDetected: boolean; // True if monotonous, depressed, unresponsive prosody
  primaryEmotion: "neutral" | "happy" | "sad" | "anxious" | "crisis" | "fatigued";
  confidence: number;       // 0.0 to 1.0
  timestamp: number;
}

export interface TherapeuticAudioConfig {
  enableBinauralTheta: boolean; // 432 Hz / 436 Hz -> 4 Hz theta brainwave calming tone
  thetaGain: number;            // Volume of soothing theta drone (default 0.06 - 0.10)
  warmthFilterCutoff: number;   // Cutoff frequency for soothing warmth filter (Hz)
  speed: number;                // Speech delivery rate
  pitch: number;                // Speech pitch multiplier
}


export interface VoicePresetConfig {
  name: string;
  language: "hi" | "en" | "hinglish";
  engine: "google-neural" | "openai-coral" | "azure-neural";
  targetPitchHz: number;
  pitchMultiplier: number;
  perceivedAgeYears: number;
  formantPreserved: boolean;
  warmthCutoffHz: number;
  chestWarmthGainDb: number;
  presenceGainDb: number;
  highShelfReductionDb: number;
  description: string;
}

export const CANDIDATE_C_VOICE_PRESET: VoicePresetConfig = {
  name: "Candidate-C-Google-Hindi-Young-Deep",
  language: "hi",
  engine: "google-neural",
  targetPitchHz: 227.5,
  pitchMultiplier: 1.10,
  perceivedAgeYears: 19,
  formantPreserved: true,
  warmthCutoffHz: 8000,
  chestWarmthGainDb: 2.8,
  presenceGainDb: 1.6,
  highShelfReductionDb: -2.5,
  description: "Native Indian Hindi neural voice, youthful (~19 yrs), sweet, vibration-free with intimate emotional warmth and 432 Hz soundscape integration."
};


export const CANDIDATE_C_ENGLISH_VOICE_PRESET: VoicePresetConfig = {
  name: "Candidate-C-Google-English-Young-Deep",
  language: "en",
  engine: "google-neural",
  targetPitchHz: 231.8,
  pitchMultiplier: 1.10,
  perceivedAgeYears: 19,
  formantPreserved: true,
  warmthCutoffHz: 8000,
  chestWarmthGainDb: 2.8,
  presenceGainDb: 1.6,
  highShelfReductionDb: -2.5,
  description: "Unified English neural companion voice, youthful (~19 yrs), sweet, vibration-free with intimate emotional warmth and 432 Hz soundscape integration."
};
