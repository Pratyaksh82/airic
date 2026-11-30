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
}
