/**
 * Dual-Axis Cognitive Friction Engine (Layer 2 — AIRIC AI Viva Assessment System)
 *
 * Separates two fundamentally different phenomena so honest nervousness is NEVER
 * falsely penalized as academic dishonesty:
 *   1. Axis X — Cognitive Load / Recall Hesitation (0-100):
 *      Driven by response-onset latency, pause ratio, upward thinking gaze aversion,
 *      and vocal tremor/jitter. -> Triggers supportive Scaffolding.
 *   2. Axis Y — External Reading / Assistance Anomaly (0-100):
 *      Driven by horizontal reading-sweep patterns, sustained off-screen anchor dwells,
 *      blink suppression, and sudden verbatim fluency after hesitation.
 *      -> Triggers live Counterfactual / Code-Perturbation Challenges.
 */

import { OcularTelemetry } from './ocularKinematics';

export interface AcousticTelemetrySnapshot {
  isSpeaking: boolean;
  responseOnsetMs: number;
  pauseRatio: number; // 0.0 - 1.0
  jitter: number;
  tremorDetected: boolean;
  speechRateWpm: number;
}

export interface CalibrationBaseline {
  calibrated: boolean;
  sampleCount: number;
  meanBlinkRatePerMin: number;
  meanGazeDispersion: number;
  meanOnsetLatencyMs: number;
}

export type FrictionQuadrant =
  | 'authentic_mastery'
  | 'honest_recall'
  | 'smooth_reading_assist'
  | 'struggle_with_assist';

export interface CognitiveFrictionSnapshot {
  timestampMs: number;
  cognitiveLoadScore: number;    // 0-100 (Axis X)
  readingAnomalyScore: number;   // 0-100 (Axis Y)
  compositeFrictionScore: number;// 0-100
  quadrant: FrictionQuadrant;
  drivers: string[];
}

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

export class CognitiveFrictionEngine {
  private emaCognitiveLoad = 12;
  private emaReadingAnomaly = 6;
  private readonly alphaLoad = 0.22;
  private readonly alphaAnomaly = 0.28;

  private baseline: CalibrationBaseline = {
    calibrated: false,
    sampleCount: 0,
    meanBlinkRatePerMin: 15,
    meanGazeDispersion: 0.06,
    meanOnsetLatencyMs: 1100
  };

  private calibrationBlinkSum = 0;
  private calibrationDispSum = 0;

  public getBaseline(): CalibrationBaseline {
    return { ...this.baseline };
  }

  public reset(): void {
    this.emaCognitiveLoad = 12;
    this.emaReadingAnomaly = 6;
    this.baseline = {
      calibrated: false,
      sampleCount: 0,
      meanBlinkRatePerMin: 15,
      meanGazeDispersion: 0.06,
      meanOnsetLatencyMs: 1100
    };
    this.calibrationBlinkSum = 0;
    this.calibrationDispSum = 0;
  }

  /**
   * Accumulates warm-up frames (first ~10-15s) to personalize blink & jitter baselines.
   */
  public recordCalibrationSample(ocular: OcularTelemetry, onsetLatencyMs?: number): CalibrationBaseline {
    if (!ocular.faceDetected) return this.getBaseline();

    this.baseline.sampleCount += 1;
    this.calibrationBlinkSum += Math.max(8, ocular.blinkRatePerMin || 15);
    this.calibrationDispSum += ocular.gazeDispersion;

    this.baseline.meanBlinkRatePerMin = +(this.calibrationBlinkSum / this.baseline.sampleCount).toFixed(1);
    this.baseline.meanGazeDispersion = +(this.calibrationDispSum / this.baseline.sampleCount).toFixed(3);
    if (onsetLatencyMs !== undefined && onsetLatencyMs > 0) {
      this.baseline.meanOnsetLatencyMs = Math.round(
        this.baseline.meanOnsetLatencyMs * 0.6 + onsetLatencyMs * 0.4
      );
    }
    if (this.baseline.sampleCount >= 25) {
      this.baseline.calibrated = true;
    }
    return this.getBaseline();
  }

  public finalizeCalibration(): void {
    this.baseline.calibrated = true;
  }

  /**
   * Computes real-time Dual-Axis Cognitive Friction from live ocular + acoustic telemetry.
   */
  public evaluate(
    ocular: OcularTelemetry,
    acoustic: AcousticTelemetrySnapshot
  ): CognitiveFrictionSnapshot {
    const drivers: string[] = [];

    if (!ocular.faceDetected) {
      // Face absent from frame: mild anomaly bump without runaway spike
      this.emaReadingAnomaly = this.emaReadingAnomaly * 0.85 + 55 * 0.15;
      return {
        timestampMs: ocular.timestampMs,
        cognitiveLoadScore: Math.round(this.emaCognitiveLoad),
        readingAnomalyScore: Math.round(this.emaReadingAnomaly),
        compositeFrictionScore: Math.round((this.emaCognitiveLoad + this.emaReadingAnomaly) * 0.5),
        quadrant: this.classifyQuadrant(this.emaCognitiveLoad, this.emaReadingAnomaly),
        drivers: ['Face temporarily out of camera frame']
      };
    }

    // ---- Axis X: Cognitive Load / Recall Hesitation (0-100) ----
    let rawLoad = 10;

    // 1. Response onset latency relative to personal baseline
    const latencyExcessMs = Math.max(0, acoustic.responseOnsetMs - this.baseline.meanOnsetLatencyMs);
    if (latencyExcessMs > 400) {
      const latencyContribution = clamp((latencyExcessMs / 3500) * 38, 0, 38);
      rawLoad += latencyContribution;
      if (latencyExcessMs > 1200) {
        drivers.push(`Delayed response onset (+${(latencyExcessMs / 1000).toFixed(1)}s vs baseline)`);
      }
    }

    // 2. Acoustic pause ratio & vocal tremor/jitter
    if (acoustic.pauseRatio > 0.25) {
      rawLoad += clamp((acoustic.pauseRatio - 0.25) * 45, 0, 26);
      drivers.push(`Frequent thinking pauses (${Math.round(acoustic.pauseRatio * 100)}%)`);
    }
    if (acoustic.tremorDetected || acoustic.jitter > 0.04) {
      rawLoad += 18;
      drivers.push('Vocal stress / micro-tremor detected');
    }

    // 3. Upward blank-space thinking gaze aversion (normal recall effort!)
    if (ocular.pattern === 'thinking_aversion' || ocular.thinkingAversionMs >= 350) {
      rawLoad += clamp(14 + (ocular.thinkingAversionMs / 2500) * 18, 14, 32);
      drivers.push('Upward recall gaze aversion (normal thinking effort)');
    }

    rawLoad = clamp(rawLoad, 0, 100);

    // ---- Axis Y: External Reading / Assistance Anomaly (0-100) ----
    let rawAnomaly = 4;

    // 1. Horizontal staircase reading-sweeps
    if (ocular.pattern === 'reading_sweep' || ocular.recentReadingSweeps >= 1) {
      const sweepBoost = clamp(48 + ocular.recentReadingSweeps * 18, 48, 82);
      rawAnomaly += sweepBoost;
      drivers.push(`Horizontal reading-sweep pattern detected (${ocular.recentReadingSweeps}x)`);
    }

    // 2. Sustained off-screen anchor dwell (lateral / lower second screen)
    if (ocular.offscreenDwellMs >= 550) {
      const dwellBoost = clamp(24 + ((ocular.offscreenDwellMs - 550) / 1800) * 38, 24, 62);
      rawAnomaly += dwellBoost;
      drivers.push(`Sustained off-screen gaze dwell (${(ocular.offscreenDwellMs / 1000).toFixed(1)}s at ${ocular.gazeZone})`);
    }

    // 3. Blink suppression during active gaze fixation (> 4.5s without blinking)
    if (ocular.blinkSuppressionSec > 4.5 && (ocular.offscreenDwellMs > 300 || ocular.recentReadingSweeps > 0)) {
      rawAnomaly += 16;
      drivers.push(`Blink inhibition (${ocular.blinkSuppressionSec.toFixed(1)}s) during off-center focus`);
    }

    // 4. Fluency mismatch: long onset silence followed by rapid continuous speech (>155 WPM) while looking off-center
    if (
      acoustic.responseOnsetMs > 2000 &&
      acoustic.speechRateWpm > 155 &&
      (ocular.pattern === 'offscreen_dwell' || ocular.pattern === 'reading_sweep')
    ) {
      rawAnomaly += 15;
      drivers.push('Latency-to-fluency jump while gazing off-screen');
    }

    rawAnomaly = clamp(rawAnomaly, 0, 100);

    // Exponential Moving Average smoothing
    this.emaCognitiveLoad = this.alphaLoad * rawLoad + (1 - this.alphaLoad) * this.emaCognitiveLoad;
    this.emaReadingAnomaly = this.alphaAnomaly * rawAnomaly + (1 - this.alphaAnomaly) * this.emaReadingAnomaly;

    const cognitiveLoadScore = Math.round(this.emaCognitiveLoad);
    const readingAnomalyScore = Math.round(this.emaReadingAnomaly);
    const compositeFrictionScore = Math.round(
      clamp(cognitiveLoadScore * 0.4 + readingAnomalyScore * 0.65, 0, 100)
    );

    if (drivers.length === 0) {
      drivers.push('Engaged on-target gaze & steady vocal cadence');
    }

    return {
      timestampMs: ocular.timestampMs,
      cognitiveLoadScore,
      readingAnomalyScore,
      compositeFrictionScore,
      quadrant: this.classifyQuadrant(cognitiveLoadScore, readingAnomalyScore),
      drivers
    };
  }

  private classifyQuadrant(load: number, anomaly: number): FrictionQuadrant {
    if (anomaly >= 52 && load >= 52) return 'struggle_with_assist';
    if (anomaly >= 52) return 'smooth_reading_assist';
    if (load >= 50) return 'honest_recall';
    return 'authentic_mastery';
  }
}
