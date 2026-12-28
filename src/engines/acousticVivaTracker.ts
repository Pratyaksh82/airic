/**
 * Acoustic Viva Tracker (Layer 1 — AIRIC AI Viva Assessment System)
 *
 * Wraps emo-girl's AcousticFeatureExtractor + AudioContextManager to measure
 * response-onset latency (after Chetana stops speaking), pause ratio, vocal
 * jitter/micro-tremor, and estimated speech rate.
 */

import { AudioContextManager } from '../lib/emo-voice/analyzer/AudioContextManager';
import { AcousticFeatureExtractor } from '../lib/emo-voice/analyzer/AcousticFeatures';
import { AcousticTelemetrySnapshot } from './cognitiveFrictionEngine';
import { VoiceCalibrationProfile } from '../types/proctor';

export interface ProctorAudioTelemetry {
  rms: number;
  f0: number;
  spectralCentroid: number;
  isVoiced: boolean;
  externalVoiceSuspected: boolean;
  externalVoiceReason: string;
}

export function evaluateVoiceAnomaly(
  rms: number,
  f0: number,
  spectralCentroid: number,
  profile: VoiceCalibrationProfile,
  recentF0Window: number[]
): { isVoiced: boolean; externalVoiceSuspected: boolean; externalVoiceReason: string } {
  const isVoiced = rms > Math.max(0.085, profile.noiseFloorRms * 2.4) && f0 > 65 && f0 < 440;
  if (!isVoiced) {
    return { isVoiced: false, externalVoiceSuspected: false, externalVoiceReason: '' };
  }

  // Check rapid bimodal pitch jump (2 speakers alternating or overlapping)
  if (recentF0Window.length >= 6) {
    const minP = Math.min(...recentF0Window);
    const maxP = Math.max(...recentF0Window);
    if (maxP - minP > 75 && f0 > 70) {
      return {
        isVoiced: true,
        externalVoiceSuspected: true,
        externalVoiceReason: `Bimodal pitch shift (${Math.round(minP)}-${Math.round(maxP)} Hz) indicating secondary speaker`
      };
    }
  }

  if (profile.calibrated && profile.baselineF0Mean > 0) {
    const f0Diff = Math.abs(f0 - profile.baselineF0Mean);
    const threshold = Math.max(48, profile.baselineF0Std * 2.6);
    const centroidDiff = Math.abs(spectralCentroid - profile.baselineCentroid);
    if (f0Diff > threshold && (centroidDiff > 450 || f0Diff > 65)) {
      return {
        isVoiced: true,
        externalVoiceSuspected: true,
        externalVoiceReason: `Voice pitch (${Math.round(f0)} Hz) diverges from calibrated baseline (${Math.round(profile.baselineF0Mean)} Hz)`
      };
    }
  }

  return { isVoiced: true, externalVoiceSuspected: false, externalVoiceReason: '' };
}

export class AcousticVivaTracker {
  private audioManager = AudioContextManager.getInstance();
  private extractor = new AcousticFeatureExtractor();
  private analyser: AnalyserNode | null = null;
  private sampleRate = 48000;
  private timeDomain: Float32Array<ArrayBuffer> | null = null;
  private freqDomain: Uint8Array<ArrayBuffer> | null = null;
  private rafId: number | null = null;
  private isRunning = false;

  private questionEndedAtMs: number | null = null;
  private firstSpeechAtMs: number | null = null;
  private calibrationSamples: { rms: number; f0: number; centroid: number }[] = [];
  private recentF0Window: number[] = [];
  private voiceProfile: VoiceCalibrationProfile = {
    calibrated: false,
    baselineF0Mean: 0,
    baselineF0Std: 18,
    baselineCentroid: 1200,
    noiseFloorRms: 0.03
  };
  private latestAudioTelemetry: ProctorAudioTelemetry = {
    rms: 0,
    f0: 0,
    spectralCentroid: 0,
    isVoiced: false,
    externalVoiceSuspected: false,
    externalVoiceReason: ''
  };
  private latestSnapshot: AcousticTelemetrySnapshot = {
    isSpeaking: false,
    responseOnsetMs: 900,
    pauseRatio: 0.15,
    jitter: 0.01,
    tremorDetected: false,
    speechRateWpm: 120
  };

  public getSnapshot(): AcousticTelemetrySnapshot {
    return { ...this.latestSnapshot };
  }

  public getAudioTelemetry(): ProctorAudioTelemetry {
    return { ...this.latestAudioTelemetry };
  }

  public getVoiceProfile(): VoiceCalibrationProfile {
    return { ...this.voiceProfile };
  }

  public beginVoiceCalibration(): void {
    this.calibrationSamples = [];
    this.voiceProfile = {
      calibrated: false,
      baselineF0Mean: 0,
      baselineF0Std: 18,
      baselineCentroid: 1200,
      noiseFloorRms: 0.03
    };
  }

  public recordVoiceCalibrationSample(): VoiceCalibrationProfile {
    this.calibrationSamples.push({
      rms: this.latestAudioTelemetry.rms,
      f0: this.latestAudioTelemetry.f0,
      centroid: this.latestAudioTelemetry.spectralCentroid
    });
    return this.getVoiceProfile();
  }

  public finalizeVoiceCalibration(): VoiceCalibrationProfile {
    const voiced = this.calibrationSamples.filter((s) => s.f0 > 65 && s.f0 < 440);
    const silent = this.calibrationSamples.filter((s) => s.f0 === 0);
    const noiseFloorRms =
      silent.length > 0
        ? Math.max(0.02, silent.reduce((a, b) => a + b.rms, 0) / silent.length)
        : 0.03;

    if (voiced.length >= 3) {
      const meanF0 = voiced.reduce((a, b) => a + b.f0, 0) / voiced.length;
      const variance =
        voiced.reduce((a, b) => a + Math.pow(b.f0 - meanF0, 2), 0) / voiced.length;
      const meanCentroid = voiced.reduce((a, b) => a + b.centroid, 0) / voiced.length;
      this.voiceProfile = {
        calibrated: true,
        baselineF0Mean: Math.round(meanF0),
        baselineF0Std: Math.max(14, Math.round(Math.sqrt(variance))),
        baselineCentroid: Math.round(meanCentroid),
        noiseFloorRms: +noiseFloorRms.toFixed(3)
      };
    } else {
      this.voiceProfile = {
        calibrated: false,
        baselineF0Mean: 0,
        baselineF0Std: 18,
        baselineCentroid: 1200,
        noiseFloorRms: +noiseFloorRms.toFixed(3)
      };
    }
    return this.getVoiceProfile();
  }

  public markQuestionEnded(nowMs: number = performance.now()): void {
    this.questionEndedAtMs = nowMs;
    this.firstSpeechAtMs = null;
  }

  public updateFromTranscript(wordCount: number, durationMs: number): void {
    if (wordCount > 0 && durationMs > 400) {
      this.latestSnapshot.speechRateWpm = Math.round((wordCount / durationMs) * 60000);
    }
  }

  public async start(): Promise<boolean> {
    if (this.isRunning) return true;
    try {
      const { analyser, ctx } = await this.audioManager.startMicrophone();
      this.analyser = analyser;
      this.sampleRate = ctx.sampleRate || 48000;
      this.timeDomain = new Float32Array(analyser.fftSize);
      this.freqDomain = new Uint8Array(analyser.frequencyBinCount);
      this.isRunning = true;

      const loop = () => {
        if (!this.isRunning || !this.analyser || !this.timeDomain || !this.freqDomain) return;
        this.analyser.getFloatTimeDomainData(this.timeDomain);
        this.analyser.getByteFrequencyData(this.freqDomain);

        const features = this.extractor.extract(
          this.timeDomain,
          this.freqDomain,
          this.sampleRate
        );
        const now = performance.now();
        const isSpeaking = features.rms > 0.08 && features.f0 > 0;

        if (isSpeaking && features.f0 > 65) {
          this.recentF0Window.push(features.f0);
          if (this.recentF0Window.length > 10) this.recentF0Window.shift();
        }

        const voiceCheck = evaluateVoiceAnomaly(
          features.rms,
          features.f0,
          features.spectralCentroid,
          this.voiceProfile,
          this.recentF0Window
        );

        this.latestAudioTelemetry = {
          rms: +features.rms.toFixed(3),
          f0: Math.round(features.f0),
          spectralCentroid: Math.round(features.spectralCentroid),
          isVoiced: voiceCheck.isVoiced,
          externalVoiceSuspected: voiceCheck.externalVoiceSuspected,
          externalVoiceReason: voiceCheck.externalVoiceReason
        };

        if (isSpeaking && this.questionEndedAtMs !== null && this.firstSpeechAtMs === null) {
          this.firstSpeechAtMs = now;
        }

        const responseOnsetMs =
          this.questionEndedAtMs !== null
            ? this.firstSpeechAtMs !== null
              ? Math.round(this.firstSpeechAtMs - this.questionEndedAtMs)
              : Math.round(now - this.questionEndedAtMs)
            : this.latestSnapshot.responseOnsetMs;

        this.latestSnapshot = {
          ...this.latestSnapshot,
          isSpeaking,
          responseOnsetMs,
          pauseRatio: +features.pauseRatio.toFixed(2),
          jitter: +features.jitter.toFixed(4),
          tremorDetected: features.jitter > 0.045 || features.shimmer > 0.12
        };

        this.rafId = requestAnimationFrame(loop);
      };

      this.rafId = requestAnimationFrame(loop);
      return true;
    } catch {
      return false;
    }
  }

  public stop(): void {
    this.isRunning = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.audioManager.stopMicrophone();
    this.analyser = null;
  }

  /**
   * Captures a short 3-4s audio snippet from the active microphone stream
   * for Conductor forensic verification on external/speech flags.
   */
  public async captureAudioSnippet(durationMs = 3500): Promise<string | undefined> {
    const stream = this.audioManager.getMicStream();
    if (!stream || typeof MediaRecorder === 'undefined') return undefined;

    const mimeCandidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
    const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported?.(m)) || '';

    try {
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      const chunks: BlobPart[] = [];

      return await new Promise<string | undefined>((resolve) => {
        const stopTimer = window.setTimeout(() => {
          if (recorder.state === 'recording') recorder.stop();
        }, durationMs);

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) chunks.push(ev.data);
        };

        recorder.onstop = () => {
          window.clearTimeout(stopTimer);
          const blob = new Blob(chunks, { type: mimeType || 'audio/webm' });
          if (blob.size < 100) {
            resolve(undefined);
            return;
          }
          const reader = new FileReader();
          reader.onloadend = () =>
            resolve(typeof reader.result === 'string' ? reader.result : undefined);
          reader.onerror = () => resolve(undefined);
          reader.readAsDataURL(blob);
        };

        recorder.onerror = () => {
          window.clearTimeout(stopTimer);
          resolve(undefined);
        };

        recorder.start(250);
      });
    } catch {
      return undefined;
    }
  }
}
