import { VocalAcousticFeatures, VoiceEmotionEstimate } from "../types";

/**
 * Maps raw vocal acoustic telemetry to continuous Valence, Arousal, Stress, and Flat Affect.
 * Uses a 25-frame FIFO queue + Exponential Moving Average (EMA) and a 5-streak state-lock
 * compliant with Member 2's core stability treatise.
 */
export class VoiceEmotionClassifier {
  private readonly WINDOW_SIZE = 25;
  private readonly ALPHA = 0.25; // EMA smoothing factor
  private readonly STREAK_THRESHOLD = 5;

  private f0Queue: number[] = [];
  private rmsQueue: number[] = [];
  private jitterQueue: number[] = [];
  private shimmerQueue: number[] = [];

  private smoothedValence = 0;
  private smoothedArousal = 0;
  private smoothedStress = 0;

  private candidateEmotion: VoiceEmotionEstimate["primaryEmotion"] = "neutral";
  private candidateStreak = 0;
  private lockedEmotion: VoiceEmotionEstimate["primaryEmotion"] = "neutral";

  public classify(f: VocalAcousticFeatures): VoiceEmotionEstimate {
    // Maintain FIFO window
    this.f0Queue.push(f.f0);
    this.rmsQueue.push(f.rms);
    this.jitterQueue.push(f.jitter);
    this.shimmerQueue.push(f.shimmer);

    if (this.f0Queue.length > this.WINDOW_SIZE) this.f0Queue.shift();
    if (this.rmsQueue.length > this.WINDOW_SIZE) this.rmsQueue.shift();
    if (this.jitterQueue.length > this.WINDOW_SIZE) this.jitterQueue.shift();
    if (this.shimmerQueue.length > this.WINDOW_SIZE) this.shimmerQueue.shift();

    const avgRMS = this.rmsQueue.reduce((a, b) => a + b, 0) / this.rmsQueue.length;
    const avgJitter = this.jitterQueue.reduce((a, b) => a + b, 0) / this.jitterQueue.length;
    const avgShimmer = this.shimmerQueue.reduce((a, b) => a + b, 0) / this.shimmerQueue.length;

    // 1. Instantaneous Arousal Calculation
    // High energy (loudness) + elevated pitch + high jitter = High Arousal
    const rawArousal = Math.min(1.0, Math.max(-1.0, (avgRMS * 1.8) + (f.f0 > 240 ? 0.35 : f.f0 < 110 && f.f0 > 0 ? -0.35 : 0) - 0.5));

    // 2. Instantaneous Valence Calculation
    // Stability (low jitter/shimmer) + bright melody = Positive Valence
    // Severe jitter (tremor) + low flat pitch + tearful shimmer = Deep Negative Valence
    let rawValence = 0.0;
    if (avgJitter > 0.05 || avgShimmer > 0.12) {
      rawValence -= 0.55; // Vocal distress / trembling
    }
    if (f.f0 > 180 && f.pitchVariance > 25 && avgJitter < 0.03) {
      rawValence += 0.50; // Cheerful, melodic inflection
    }
    if (f.pitchVariance < 8 && f.f0 > 0 && f.pauseRatio > 0.35) {
      rawValence -= 0.45; // Monotone, depressed prosody
    }
    rawValence = Math.min(1.0, Math.max(-1.0, rawValence));

    // 3. Stress & Panic Index (0.0 to 1.0)
    const rawStress = Math.min(
      1.0,
      Math.max(
        0.0,
        (avgJitter * 8.0) + (avgShimmer * 3.5) + (rawArousal > 0.4 ? 0.3 : 0)
      )
    );

    // Apply Exponential Moving Average (EMA)
    this.smoothedArousal = (this.ALPHA * rawArousal) + ((1 - this.ALPHA) * this.smoothedArousal);
    this.smoothedValence = (this.ALPHA * rawValence) + ((1 - this.ALPHA) * this.smoothedValence);
    this.smoothedStress = (this.ALPHA * rawStress) + ((1 - this.ALPHA) * this.smoothedStress);

    // Flat affect detection (Psychomotor retardation marker)
    const flatAffectDetected = f.pitchVariance < 7 && f.f0 > 0 && f.pauseRatio > 0.40 && avgRMS < 0.15;
    const tremorDetected = avgJitter > 0.045 || avgShimmer > 0.10;

    // Discrete State Determination
    let currentSampleEmotion: VoiceEmotionEstimate["primaryEmotion"] = "neutral";
    if (this.smoothedStress > 0.70 || (tremorDetected && this.smoothedValence < -0.4)) {
      currentSampleEmotion = "crisis";
    } else if (this.smoothedStress > 0.45 || (this.smoothedArousal > 0.3 && this.smoothedValence < -0.1)) {
      currentSampleEmotion = "anxious";
    } else if (this.smoothedValence < -0.3 || flatAffectDetected) {
      currentSampleEmotion = "sad";
    } else if (this.smoothedValence > 0.3 && this.smoothedArousal > 0.1) {
      currentSampleEmotion = "happy";
    } else if (this.smoothedArousal < -0.4) {
      currentSampleEmotion = "fatigued";
    }

    // 5-streak state locking
    if (currentSampleEmotion === this.candidateEmotion) {
      this.candidateStreak++;
      if (this.candidateStreak >= this.STREAK_THRESHOLD) {
        this.lockedEmotion = currentSampleEmotion;
      }
    } else {
      this.candidateEmotion = currentSampleEmotion;
      this.candidateStreak = 1;
    }

    return {
      valence: Math.round(this.smoothedValence * 100) / 100,
      arousal: Math.round(this.smoothedArousal * 100) / 100,
      stressLevel: Math.round(this.smoothedStress * 100) / 100,
      tremorDetected,
      flatAffectDetected,
      primaryEmotion: this.lockedEmotion,
      confidence: Math.min(0.95, 0.5 + (this.f0Queue.length / this.WINDOW_SIZE) * 0.45),
      timestamp: Date.now(),
    };
  }

  public reset(): void {
    this.f0Queue = [];
    this.rmsQueue = [];
    this.jitterQueue = [];
    this.shimmerQueue = [];
    this.candidateStreak = 0;
    this.lockedEmotion = "neutral";
    this.smoothedValence = 0;
    this.smoothedArousal = 0;
    this.smoothedStress = 0;
  }
}
