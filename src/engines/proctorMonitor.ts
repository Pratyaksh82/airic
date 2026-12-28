/**
 * Unified Exam & Viva Proctoring Watchdog + Forensic Screenshot Capture
 *
 * Evaluates multi-face, device/book detection, suspicious head movements,
 * off-screen reading sweeps, camera obstruction, and external/speech audio
 * with duration debouncing and per-violation cooldowns to minimize false flags.
 */

import { FaceTrackingMetrics } from '../lib/faceTrackingMediaPipe';
import { OcularTelemetry } from './ocularKinematics';
import { CognitiveFrictionSnapshot } from './cognitiveFrictionEngine';
import { ProctorAudioTelemetry } from './acousticVivaTracker';
import { ProctorSeverity, ProctorViolationType } from '../types/proctor';

export interface WatchdogInput {
  nowMs: number;
  allowCandidateSpeech: boolean; // false during silent MCQ, true during Viva
  face: FaceTrackingMetrics | null;
  ocular: OcularTelemetry;
  friction: CognitiveFrictionSnapshot;
  audio: ProctorAudioTelemetry;
}

export interface DetectedViolationSignal {
  type: ProctorViolationType;
  severity: ProctorSeverity;
  reason: string;
  faceCount?: number;
  detectedObjects?: string[];
  audioPeakRms?: number;
  detectedF0?: number;
}

export class ProctorWatchdog {
  private streakMs: Record<string, number> = {};
  private lastFiredAt: Record<string, number> = {};
  private lastTickMs: number | null = null;

  public reset(): void {
    this.streakMs = {};
    this.lastFiredAt = {};
    this.lastTickMs = null;
  }

  private advanceStreak(key: string, active: boolean, dtMs: number): number {
    if (active) {
      this.streakMs[key] = (this.streakMs[key] || 0) + dtMs;
    } else {
      this.streakMs[key] = Math.max(0, (this.streakMs[key] || 0) - dtMs * 1.5);
    }
    return this.streakMs[key];
  }

  private canFire(key: string, nowMs: number, cooldownMs = 9500): boolean {
    const prev = this.lastFiredAt[key];
    if (prev !== undefined && nowMs - prev < cooldownMs) return false;
    this.lastFiredAt[key] = nowMs;
    this.streakMs[key] = 0;
    return true;
  }

  public evaluate(input: WatchdogInput): DetectedViolationSignal | null {
    const { nowMs, allowCandidateSpeech, face, ocular, friction, audio } = input;
    const dtMs =
      this.lastTickMs === null ? 250 : Math.max(30, Math.min(1000, nowMs - this.lastTickMs));
    this.lastTickMs = nowMs;

    const faceCount = face?.faceCount ?? (ocular.faceDetected ? 1 : 0);
    const personCount = face?.personCount ?? 0;
    const objects = face?.detectedObjects || [];
    const deviceObjects = objects.filter((o) =>
      ['cell phone', 'laptop', 'tv', 'remote'].includes(o)
    );
    const bookObjects = objects.filter((o) => o === 'book');

    // 1. Multiple faces / extra person (highest priority)
    const multiPerson = faceCount > 1 || personCount > 1;
    if (this.advanceStreak('multiple_faces', multiPerson, dtMs) >= 850) {
      if (this.canFire('multiple_faces', nowMs, 10000)) {
        return {
          type: 'multiple_faces',
          severity: 'critical',
          reason: `Multiple people detected in frame (${Math.max(faceCount, personCount)} detected)`,
          faceCount: Math.max(faceCount, personCount)
        };
      }
    }

    // 2. Unauthorized electronic device (phone/laptop)
    if (this.advanceStreak('device_detected', deviceObjects.length > 0, dtMs) >= 650) {
      if (this.canFire('device_detected', nowMs, 10000)) {
        return {
          type: 'device_detected',
          severity: 'critical',
          reason: `Unauthorized device detected in camera view (${deviceObjects.join(', ')})`,
          detectedObjects: deviceObjects
        };
      }
    }

    // 3. Book / printed notes detected
    if (this.advanceStreak('book_detected', bookObjects.length > 0, dtMs) >= 900) {
      if (this.canFire('book_detected', nowMs, 11000)) {
        return {
          type: 'book_detected',
          severity: 'high',
          reason: 'Reference book or printed material detected in frame',
          detectedObjects: bookObjects
        };
      }
    }

    // 4. Camera obstructed / covered
    if (this.advanceStreak('camera_obstructed', Boolean(face?.cameraObstructed), dtMs) >= 2400) {
      if (this.canFire('camera_obstructed', nowMs, 12000)) {
        return {
          type: 'camera_obstructed',
          severity: 'high',
          reason: 'Webcam appears covered or excessively dark'
        };
      }
    }

    // 5. Face missing from frame
    if (this.advanceStreak('face_missing', !ocular.faceDetected, dtMs) >= 3200) {
      if (this.canFire('face_missing', nowMs, 11000)) {
        return {
          type: 'face_missing',
          severity: 'high',
          reason: 'Candidate left camera frame for > 3s',
          faceCount: 0
        };
      }
    }

    // 6. External / second-speaker voice detected
    if (this.advanceStreak('external_voice', audio.externalVoiceSuspected, dtMs) >= 1100) {
      if (this.canFire('external_voice', nowMs, 9500)) {
        return {
          type: 'external_voice',
          severity: 'critical',
          reason: audio.externalVoiceReason || 'External person voice detected on microphone',
          audioPeakRms: audio.rms,
          detectedF0: audio.f0
        };
      }
    }

    // 7. Speaking/whispering during silent MCQ exam
    const silentViolation = !allowCandidateSpeech && audio.isVoiced && !audio.externalVoiceSuspected;
    if (this.advanceStreak('speech_during_mcq', silentViolation, dtMs) >= 1400) {
      if (this.canFire('speech_during_mcq', nowMs, 9500)) {
        return {
          type: 'speech_during_mcq',
          severity: 'medium',
          reason: `Candidate speech/whispering detected during silent exam (${audio.f0} Hz)`,
          audioPeakRms: audio.rms,
          detectedF0: audio.f0
        };
      }
    }

    // 8. Off-screen reading sweep
    const readingSweep = ocular.faceDetected && friction.readingAnomalyScore >= 68;
    if (this.advanceStreak('reading_sweep', readingSweep, dtMs) >= 2400) {
      if (this.canFire('reading_sweep', nowMs, 11000)) {
        return {
          type: 'reading_sweep',
          severity: 'high',
          reason: `Off-screen reading sweeps detected (Anomaly ${friction.readingAnomalyScore}/100)`
        };
      }
    }

    // 9. Doubtful extreme head pose (side turn or lap/phone downward look)
    const badPose =
      ocular.faceDetected &&
      (Math.abs(ocular.headYawDeg) >= 25 || ocular.headPitchDeg <= -19);
    if (this.advanceStreak('suspicious_head_pose', badPose, dtMs) >= 2200) {
      if (this.canFire('suspicious_head_pose', nowMs, 10000)) {
        const dir =
          ocular.headPitchDeg <= -19
            ? `looking down (${Math.round(ocular.headPitchDeg)}°)`
            : `turned away (${Math.round(ocular.headYawDeg)}° yaw)`;
        return {
          type: 'suspicious_head_pose',
          severity: 'medium',
          reason: `Sustained doubtful head movement: ${dir}`
        };
      }
    }

    return null;
  }

  public recordBrowserViolation(
    type: 'tab_switch' | 'fullscreen_exit',
    reason: string,
    nowMs: number = performance.now()
  ): DetectedViolationSignal | null {
    if (!this.canFire(type, nowMs, 5000)) return null;
    return {
      type,
      severity: 'high',
      reason
    };
  }
}

export function captureForensicScreenshot(
  videoEl: HTMLVideoElement | null,
  meta: {
    participantId: string;
    examCode: string;
    reason: string;
    questionIndex?: number;
  }
): string | undefined {
  if (typeof document === 'undefined' || !videoEl || videoEl.readyState < 2 || videoEl.videoWidth === 0) {
    return undefined;
  }

  const w = 480;
  const h = 360;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;

  ctx.drawImage(videoEl, 0, 0, w, h);

  // Forensic watermark footer
  ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
  ctx.fillRect(0, h - 46, w, 46);
  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 11px monospace';
  const qPart = typeof meta.questionIndex === 'number' ? ` | Q${meta.questionIndex + 1}` : '';
  ctx.fillText(
    `ID: ${meta.participantId} | EXAM: ${meta.examCode}${qPart} | ${new Date().toLocaleTimeString()}`,
    10,
    h - 27
  );
  ctx.fillStyle = '#fda4af';
  ctx.font = '11px sans-serif';
  ctx.fillText(meta.reason.slice(0, 68), 10, h - 10);

  try {
    return canvas.toDataURL('image/jpeg', 0.72);
  } catch {
    return undefined;
  }
}
