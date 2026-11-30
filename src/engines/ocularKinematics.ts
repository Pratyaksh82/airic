/**
 * Ocular Kinematics Engine (Layer 1 — AIRIC AI Viva Assessment System)
 *
 * Scientifically grounded 30 FPS webcam eye kinematics:
 *  - Extracts iris-in-eye normalized gaze vectors (MediaPipe landmarks 468-477)
 *    fused with ARKit gaze blendshapes and decoupled from 3D head rotation.
 *  - Applies a One-Euro adaptive low-pass filter to remove 30 Hz jitter without lag.
 *  - Uses I-DT (Dispersion-Threshold Identification) over a sliding fixation window
 *    to separate natural cognitive recall aversion from horizontal reading-sweeps
 *    and sustained off-screen anchor dwells.
 */

export type GazeZone =
  | 'on_target'
  | 'thinking_up_left'
  | 'thinking_up_right'
  | 'offscreen_left'
  | 'offscreen_right'
  | 'offscreen_down'
  | 'no_face';

export type OcularPattern =
  | 'engaged'
  | 'thinking_aversion'
  | 'offscreen_dwell'
  | 'reading_sweep'
  | 'face_lost';

export type SimulationScenario = 'none' | 'confident' | 'nervous_recall' | 'reading_offscreen';

export interface GazeBlendshapes {
  lookInLeft: number;
  lookOutLeft: number;
  lookInRight: number;
  lookOutRight: number;
  lookUp: number;
  lookDown: number;
  blinkLeft: number;
  blinkRight: number;
}

export interface RawOcularSample {
  timestampMs: number;
  faceDetected: boolean;
  headPose: {
    yawDeg: number;
    pitchDeg: number;
    rollDeg: number;
  };
  irisGaze: {
    x: number; // -1 (user looking left) to +1 (user looking right)
    y: number; // -1 (user looking up) to +1 (user looking down)
  };
  blendshapes: GazeBlendshapes;
}

export interface FixationPoint {
  cx: number;
  cy: number;
  startMs: number;
  endMs: number;
  durationMs: number;
  dispersion: number;
}

export interface OcularTelemetry {
  timestampMs: number;
  faceDetected: boolean;
  gazeX: number; // Head-decoupled, One-Euro smoothed [-1, +1]
  gazeY: number; // Head-decoupled, One-Euro smoothed [-1, +1]
  headYawDeg: number;
  headPitchDeg: number;
  headRollDeg: number;
  gazeZone: GazeZone;
  pattern: OcularPattern;
  currentFixationMs: number;
  offscreenDwellMs: number;
  thinkingAversionMs: number;
  recentReadingSweeps: number;
  blinkRatePerMin: number;
  blinkSuppressionSec: number;
  gazeDispersion: number;
}

/**
 * One-Euro Filter (Casiez et al., CHI 2012)
 * Adaptive low-pass filter: heavy smoothing during steady fixations,
 * near-zero lag during fast saccadic gaze shifts.
 */
export class OneEuroFilter1D {
  private minCutoff: number;
  private beta: number;
  private dCutoff: number;
  private xPrev: number | null = null;
  private dxPrev: number = 0;
  private tPrevMs: number | null = null;

  constructor(minCutoff = 1.2, beta = 0.08, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
  }

  private alpha(cutoffHz: number, dtSec: number): number {
    const tau = 1.0 / (2.0 * Math.PI * Math.max(0.001, cutoffHz));
    return 1.0 / (1.0 + tau / Math.max(0.001, dtSec));
  }

  public filter(value: number, timestampMs: number): number {
    if (this.xPrev === null || this.tPrevMs === null) {
      this.xPrev = value;
      this.tPrevMs = timestampMs;
      return value;
    }

    const dtSec = Math.max(0.005, (timestampMs - this.tPrevMs) / 1000);
    const dx = (value - this.xPrev) / dtSec;
    const aD = this.alpha(this.dCutoff, dtSec);
    const dxHat = aD * dx + (1 - aD) * this.dxPrev;

    const cutoff = this.minCutoff + this.beta * Math.abs(dxHat);
    const a = this.alpha(cutoff, dtSec);
    const xHat = a * value + (1 - a) * this.xPrev;

    this.xPrev = xHat;
    this.dxPrev = dxHat;
    this.tPrevMs = timestampMs;
    return xHat;
  }

  public reset(): void {
    this.xPrev = null;
    this.dxPrev = 0;
    this.tPrevMs = null;
  }
}

interface GazeSamplePoint {
  x: number;
  y: number;
  tMs: number;
}

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

export class OcularKinematicsTracker {
  private filterX = new OneEuroFilter1D(1.3, 0.09, 1.0);
  private filterY = new OneEuroFilter1D(1.3, 0.09, 1.0);

  private sampleBuffer: GazeSamplePoint[] = [];
  private completedFixations: FixationPoint[] = [];
  private activeFixationStartMs: number | null = null;
  private offscreenStartMs: number | null = null;
  private thinkingStartMs: number | null = null;

  private blinkTimestampsMs: number[] = [];
  private inBlink = false;
  private lastBlinkMs: number | null = null;

  private readonly windowMs = 3500;
  private readonly idtDispersionThreshold = 0.045;
  private readonly minFixationMs = 100;

  public reset(): void {
    this.filterX.reset();
    this.filterY.reset();
    this.sampleBuffer = [];
    this.completedFixations = [];
    this.activeFixationStartMs = null;
    this.offscreenStartMs = null;
    this.thinkingStartMs = null;
    this.blinkTimestampsMs = [];
    this.inBlink = false;
    this.lastBlinkMs = null;
  }

  /**
   * Computes head-decoupled gaze coordinates from iris geometry + blendshapes,
   * runs One-Euro filtering and I-DT fixation/reading-sweep classification.
   */
  public processSample(sample: RawOcularSample): OcularTelemetry {
    const now = sample.timestampMs;

    if (!sample.faceDetected) {
      this.activeFixationStartMs = null;
      this.offscreenStartMs = null;
      this.thinkingStartMs = null;
      return {
        timestampMs: now,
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
    }

    // 1. Fuse iris ratio + ARKit gaze blendshapes
    const b = sample.blendshapes;
    const blendX =
      ((b.lookOutRight - b.lookInRight) + (b.lookInLeft - b.lookOutLeft)) * 0.5;
    const blendY = (b.lookDown - b.lookUp) * 0.85;

    const rawGazeX = clamp(sample.irisGaze.x * 0.65 + blendX * 0.35, -1, 1);
    const rawGazeY = clamp(sample.irisGaze.y * 0.6 + blendY * 0.4, -1, 1);

    // 2. Decouple natural head rotation bias (world-space gaze compensation)
    const headYawComp = clamp(sample.headPose.yawDeg / 45, -0.5, 0.5);
    const headPitchComp = clamp(sample.headPose.pitchDeg / 35, -0.5, 0.5);
    const decoupledX = clamp(rawGazeX + headYawComp * 0.35, -1, 1);
    const decoupledY = clamp(rawGazeY + headPitchComp * 0.35, -1, 1);

    // 3. One-Euro adaptive low-pass filter
    const gazeX = this.filterX.filter(decoupledX, now);
    const gazeY = this.filterY.filter(decoupledY, now);

    // 4. Update blink dynamics
    if (this.lastBlinkMs === null) this.lastBlinkMs = now;
    const blinkAvg = (b.blinkLeft + b.blinkRight) * 0.5;
    if (!this.inBlink && blinkAvg > 0.48) {
      this.inBlink = true;
      this.blinkTimestampsMs.push(now);
      this.lastBlinkMs = now;
    } else if (this.inBlink && blinkAvg < 0.25) {
      this.inBlink = false;
    }
    this.blinkTimestampsMs = this.blinkTimestampsMs.filter((t) => now - t <= 60000);
    const blinkRatePerMin = this.blinkTimestampsMs.length;
    const blinkSuppressionSec = (now - this.lastBlinkMs) / 1000;

    // 5. Update sliding gaze window & I-DT fixation segmentation
    this.sampleBuffer.push({ x: gazeX, y: gazeY, tMs: now });
    this.sampleBuffer = this.sampleBuffer.filter((p) => now - p.tMs <= this.windowMs);
    this.completedFixations = this.completedFixations.filter((f) => now - f.endMs <= this.windowMs);

    const recentWindow = this.sampleBuffer.filter((p) => now - p.tMs <= 220);
    const dispersion = this.computeDispersion(recentWindow);

    if (dispersion <= this.idtDispersionThreshold && recentWindow.length >= 3) {
      if (this.activeFixationStartMs === null) {
        this.activeFixationStartMs = recentWindow[0].tMs;
      }
    } else {
      if (this.activeFixationStartMs !== null) {
        const fixPts = this.sampleBuffer.filter((p) => p.tMs >= this.activeFixationStartMs! && p.tMs < now);
        const dur = now - this.activeFixationStartMs;
        if (dur >= this.minFixationMs && fixPts.length >= 2) {
          const cx = fixPts.reduce((s, p) => s + p.x, 0) / fixPts.length;
          const cy = fixPts.reduce((s, p) => s + p.y, 0) / fixPts.length;
          this.completedFixations.push({
            cx,
            cy,
            startMs: this.activeFixationStartMs,
            endMs: now,
            durationMs: dur,
            dispersion: this.computeDispersion(fixPts)
          });
        }
      }
      this.activeFixationStartMs = null;
    }

    const currentFixationMs = this.activeFixationStartMs !== null ? now - this.activeFixationStartMs : 0;

    // 6. Classify Gaze Zone
    const gazeZone = this.classifyGazeZone(gazeX, gazeY);

    // Track continuous dwell timers
    if (gazeZone === 'offscreen_left' || gazeZone === 'offscreen_right' || gazeZone === 'offscreen_down') {
      if (this.offscreenStartMs === null) this.offscreenStartMs = now;
    } else {
      this.offscreenStartMs = null;
    }

    if (gazeZone === 'thinking_up_left' || gazeZone === 'thinking_up_right') {
      if (this.thinkingStartMs === null) this.thinkingStartMs = now;
    } else {
      this.thinkingStartMs = null;
    }

    const offscreenDwellMs = this.offscreenStartMs !== null ? now - this.offscreenStartMs : 0;
    const thinkingAversionMs = this.thinkingStartMs !== null ? now - this.thinkingStartMs : 0;

    // 7. Detect horizontal staircase reading-sweeps (progressive L->R fixations + line return)
    const recentReadingSweeps = this.detectReadingSweeps();

    // 8. Final pattern decision
    let pattern: OcularPattern = 'engaged';
    if (recentReadingSweeps >= 1) {
      pattern = 'reading_sweep';
    } else if (offscreenDwellMs >= 550) {
      pattern = 'offscreen_dwell';
    } else if (thinkingAversionMs >= 350) {
      pattern = 'thinking_aversion';
    }

    return {
      timestampMs: now,
      faceDetected: true,
      gazeX: +gazeX.toFixed(3),
      gazeY: +gazeY.toFixed(3),
      headYawDeg: +sample.headPose.yawDeg.toFixed(1),
      headPitchDeg: +sample.headPose.pitchDeg.toFixed(1),
      headRollDeg: +sample.headPose.rollDeg.toFixed(1),
      gazeZone,
      pattern,
      currentFixationMs: Math.round(currentFixationMs),
      offscreenDwellMs: Math.round(offscreenDwellMs),
      thinkingAversionMs: Math.round(thinkingAversionMs),
      recentReadingSweeps,
      blinkRatePerMin,
      blinkSuppressionSec: +blinkSuppressionSec.toFixed(1),
      gazeDispersion: +dispersion.toFixed(3)
    };
  }

  private computeDispersion(points: GazeSamplePoint[]): number {
    if (points.length < 2) return 0;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const p of points) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    return (maxX - minX) + (maxY - minY);
  }

  private classifyGazeZone(x: number, y: number): GazeZone {
    // Upward diagonal space: classic recall / thinking gaze aversion
    if (y < -0.22) {
      return x < 0 ? 'thinking_up_left' : 'thinking_up_right';
    }
    if (x < -0.30) return 'offscreen_left';
    if (x > 0.30) return 'offscreen_right';
    if (y > 0.28) return 'offscreen_down';
    return 'on_target';
  }

  /**
   * Detects reading-sweep signatures in recent I-DT fixations OR raw sample transitions:
   *  - Progressive rightward steps (dx in [0.04, 0.22], |dy| < 0.08) followed by
   *    a line-return saccade (dx < -0.10), OR >=3 progressive horizontal steps off-center.
   */
  private detectReadingSweeps(): number {
    let sweeps = 0;

    if (this.completedFixations.length >= 3) {
      let forwardSteps = 0;
      for (let i = 1; i < this.completedFixations.length; i++) {
        const prev = this.completedFixations[i - 1];
        const curr = this.completedFixations[i];
        const dx = curr.cx - prev.cx;
        const dy = Math.abs(curr.cy - prev.cy);

        if (dx >= 0.035 && dx <= 0.24 && dy <= 0.09) {
          forwardSteps++;
          if (forwardSteps >= 3 && (Math.abs(curr.cx) > 0.18 || curr.cy > 0.16)) {
            sweeps++;
            forwardSteps = 0;
          }
        } else if (dx <= -0.09 && forwardSteps >= 2) {
          // Classic line-return sweep after progressive left-to-right reading
          sweeps++;
          forwardSteps = 0;
        } else {
          forwardSteps = 0;
        }
      }
    }

    return sweeps;
  }
}

/**
 * Generates deterministic synthetic 30 FPS ocular samples for live demo & automated tests.
 */
export function generateSyntheticOcularSample(
  scenario: Exclude<SimulationScenario, 'none'>,
  timestampMs: number
): RawOcularSample {
  const tSec = timestampMs / 1000;

  if (scenario === 'confident') {
    const blinkCycle = tSec % 4.0;
    const blink = blinkCycle > 3.85 ? 0.85 : 0.05;
    return {
      timestampMs,
      faceDetected: true,
      headPose: {
        yawDeg: Math.sin(tSec * 0.7) * 2.5,
        pitchDeg: Math.sin(tSec * 0.9) * 1.8,
        rollDeg: Math.sin(tSec * 0.5) * 1.2
      },
      irisGaze: {
        x: Math.sin(tSec * 1.2) * 0.05,
        y: Math.cos(tSec * 0.8) * 0.04
      },
      blendshapes: {
        lookInLeft: 0.05,
        lookOutLeft: 0.05,
        lookInRight: 0.05,
        lookOutRight: 0.05,
        lookUp: 0.05,
        lookDown: 0.05,
        blinkLeft: blink,
        blinkRight: blink
      }
    };
  }

  if (scenario === 'nervous_recall') {
    // Upward blank-wall recall gaze aversion with natural blinking
    const blinkCycle = tSec % 3.2;
    const blink = blinkCycle > 3.05 ? 0.85 : 0.08;
    const upShift = -0.44 + Math.sin(tSec * 0.9) * 0.04;
    return {
      timestampMs,
      faceDetected: true,
      headPose: {
        yawDeg: -4.0 + Math.sin(tSec * 0.6) * 2.0,
        pitchDeg: -5.5,
        rollDeg: 3.5
      },
      irisGaze: {
        x: -0.14 + Math.sin(tSec * 0.5) * 0.04,
        y: upShift
      },
      blendshapes: {
        lookInLeft: 0.1,
        lookOutLeft: 0.25,
        lookInRight: 0.25,
        lookOutRight: 0.1,
        lookUp: 0.62,
        lookDown: 0.02,
        blinkLeft: blink,
        blinkRight: blink
      }
    };
  }

  // scenario === 'reading_offscreen':
  // Stepwise horizontal reading staircase off-center right (+0.18 -> +0.29 -> +0.40 -> +0.51 -> snap back +0.18)
  // with suppressed blinking.
  const stepPeriod = (timestampMs % 1600) / 1600; // 1.6s reading line cycle (~360ms per fixation)
  let stepX = 0.18;
  let lookRight = 0.25;
  if (stepPeriod < 0.23) {
    stepX = 0.18;
    lookRight = 0.25;
  } else if (stepPeriod < 0.46) {
    stepX = 0.30;
    lookRight = 0.42;
  } else if (stepPeriod < 0.69) {
    stepX = 0.42;
    lookRight = 0.60;
  } else if (stepPeriod < 0.90) {
    stepX = 0.54;
    lookRight = 0.78;
  } else {
    stepX = 0.18; // line-return sweep
    lookRight = 0.25;
  }

  return {
    timestampMs,
    faceDetected: true,
    headPose: {
      yawDeg: 6.5,
      pitchDeg: 3.0,
      rollDeg: 0.5
    },
    irisGaze: {
      x: stepX,
      y: 0.16
    },
    blendshapes: {
      lookInLeft: lookRight,
      lookOutLeft: 0.05,
      lookInRight: 0.05,
      lookOutRight: lookRight,
      lookUp: 0.04,
      lookDown: 0.24,
      blinkLeft: 0.04,
      blinkRight: 0.04
    }
  };
}
