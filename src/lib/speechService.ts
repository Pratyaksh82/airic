// ============================================================================
// Voice Engine: Neural Female TTS (/api/tts edge-tts Neerja/Swara) +
// Female-Only Browser SpeechSynthesis Fallback + Bilingual STT
// ============================================================================

import { globalVisemeEngine } from './visemeEngine';

export interface SpeechVoiceOption {
  voice: SpeechSynthesisVoice;
  isIndianEnglish: boolean;
}

const MALE_VOICE_BLACKLIST =
  /\b(david|mark|george|guy|ravi|madhur|prabhat|hemant|daniel|james|richard|alex|ryan|chris|andrew|brian|eric|roger|steffan|male)\b/i;

const FEMALE_VOICE_PRIORITY_EN = [
  /neerja/i,
  /heera/i,
  /zira/i,
  /jenny/i,
  /aria/i,
  /emma/i,
  /ava/i,
  /sonia/i,
  /libby/i,
  /samantha/i,
  /victoria/i,
  /google uk english female/i,
  /google us english/i,
  /female/i
];

const FEMALE_VOICE_PRIORITY_HI = [
  /swara/i,
  /kalpana/i,
  /neerja/i,
  /heera/i,
  /shruti/i,
  /google.*hind/i,
  /female/i
];

export function cleanSpeechText(text: string): string {
  return text
    .replace(/[*_`~#]/g, '')
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Strictly selects a female voice and rejects known Windows/Edge male defaults
 * (e.g. Microsoft David, Ravi, Mark, George, Guy, Madhur).
 */
export function selectFemaleVoice(
  voices: SpeechSynthesisVoice[],
  languageMode: 'english' | 'hinglish' = 'english'
): SpeechSynthesisVoice | null {
  if (!voices || voices.length === 0) return null;

  const nonMaleVoices = voices.filter((v) => !MALE_VOICE_BLACKLIST.test(v.name));
  const pool = nonMaleVoices.length > 0 ? nonMaleVoices : voices;

  const patterns =
    languageMode === 'hinglish'
      ? [...FEMALE_VOICE_PRIORITY_HI, ...FEMALE_VOICE_PRIORITY_EN]
      : FEMALE_VOICE_PRIORITY_EN;

  // 1. Exact priority match among non-male voices
  for (const rx of patterns) {
    const match = pool.find((v) => rx.test(v.name));
    if (match) return match;
  }

  // 2. Prefer Indian or English female-candidate locale from non-male pool
  if (languageMode === 'hinglish') {
    const hiOrIn = nonMaleVoices.find((v) => v.lang.startsWith('hi') || v.lang === 'en-IN');
    if (hiOrIn) return hiOrIn;
  }
  const enVoice = nonMaleVoices.find((v) => v.lang.startsWith('en'));
  if (enVoice) return enVoice;

  return nonMaleVoices[0] || voices[0] || null;
}

export class SpeechService {
  private synth: SpeechSynthesis | null = null;
  private recognition: any = null;
  private isListening = false;
  private selectedVoice: SpeechSynthesisVoice | null = null;
  private visemeTimer: number | null = null;

  private audioEl: HTMLAudioElement | null = null;
  private audioConnected = false;
  private activeAbort: AbortController | null = null;
  private activeSpeakId = 0;

  constructor() {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      this.synth = window.speechSynthesis;
      this.loadVoices();
      if (this.synth.onvoiceschanged !== undefined) {
        this.synth.onvoiceschanged = () => this.loadVoices();
      }
    }
  }

  private loadVoices(languageMode: 'english' | 'hinglish' = 'english'): SpeechSynthesisVoice[] {
    if (!this.synth) return [];
    const voices = this.synth.getVoices();
    this.selectedVoice = selectFemaleVoice(voices, languageMode);
    return voices;
  }

  public getAvailableVoices(): SpeechVoiceOption[] {
    if (!this.synth) return [];
    return this.synth.getVoices().map((v) => ({
      voice: v,
      isIndianEnglish: v.lang === 'en-IN' || v.lang.startsWith('en_IN')
    }));
  }

  private clearVisemeLoop(): void {
    if (this.visemeTimer !== null) {
      window.clearInterval(this.visemeTimer);
      this.visemeTimer = null;
    }
    globalVisemeEngine.synthesizePhoneme('sil');
  }

  private startPhonemeDriver(text: string): void {
    this.clearVisemeLoop();
    let idx = 0;
    this.visemeTimer = window.setInterval(() => {
      if (idx < text.length) {
        globalVisemeEngine.synthesizePhoneme(text[idx]);
        idx++;
      } else {
        idx = 0;
      }
    }, 85);
  }

  public stopSpeaking(): void {
    this.activeSpeakId++;
    if (this.activeAbort) {
      this.activeAbort.abort();
      this.activeAbort = null;
    }
    if (this.audioEl) {
      this.audioEl.pause();
      this.audioEl.currentTime = 0;
    }
    if (this.synth) {
      this.synth.cancel();
    }
    this.clearVisemeLoop();
  }

  /**
   * Speaks text using Chetana's neural female voice (/api/tts -> Neerja/Swara),
   * falling back to strictly female-filtered Web SpeechSynthesis.
   */
  public speak(
    text: string,
    onStart?: () => void,
    onEnd?: () => void,
    languageMode: 'english' | 'hinglish' = 'english'
  ): void {
    const clean = cleanSpeechText(text);
    if (!clean) {
      if (onEnd) onEnd();
      return;
    }

    this.stopSpeaking();
    const speakId = this.activeSpeakId;
    const controller = new AbortController();
    this.activeAbort = controller;

    // Primary: Neural female voice via /api/tts (edge-tts en-IN-NeerjaExpressiveNeural / hi-IN-SwaraNeural)
    fetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({ text: clean, languageMode })
    })
      .then(async (resp) => {
        if (!resp.ok) throw new Error('TTS HTTP error');
        const data = await resp.json();
        if (!data?.audioUrl) throw new Error('Empty audioUrl');
        if (speakId !== this.activeSpeakId) return;

        await this.playNeuralAudio(data.audioUrl, clean, speakId, onStart, onEnd);
      })
      .catch((err) => {
        if (err?.name === 'AbortError' || speakId !== this.activeSpeakId) return;
        this.speakWithFemaleBrowserFallback(clean, speakId, onStart, onEnd, languageMode);
      });
  }

  private async playNeuralAudio(
    audioUrl: string,
    cleanText: string,
    speakId: number,
    onStart?: () => void,
    onEnd?: () => void
  ): Promise<void> {
    if (typeof Audio === 'undefined') {
      throw new Error('HTMLAudioElement unavailable');
    }

    if (!this.audioEl) {
      this.audioEl = new Audio();
      this.audioEl.preload = 'auto';
    }

    if (!this.audioConnected) {
      await globalVisemeEngine.initAudio();
      globalVisemeEngine.connectMediaElement(this.audioEl);
      this.audioConnected = true;
    }

    const audio = this.audioEl;
    audio.src = audioUrl;
    audio.currentTime = 0;

    return new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        audio.onplay = null;
        audio.onended = null;
        audio.onerror = null;
      };

      audio.onplay = () => {
        if (speakId !== this.activeSpeakId) return;
        if (onStart) onStart();
      };

      audio.onended = () => {
        cleanup();
        this.clearVisemeLoop();
        if (speakId === this.activeSpeakId && onEnd) onEnd();
        resolve();
      };

      audio.onerror = () => {
        cleanup();
        this.clearVisemeLoop();
        reject(new Error('Neural audio playback failed'));
      };

      audio.play().catch((err) => {
        cleanup();
        reject(err);
      });
    }).catch(() => {
      if (speakId === this.activeSpeakId) {
        this.speakWithFemaleBrowserFallback(cleanText, speakId, onStart, onEnd, 'english');
      }
    });
  }

  private speakWithFemaleBrowserFallback(
    cleanText: string,
    speakId: number,
    onStart?: () => void,
    onEnd?: () => void,
    languageMode: 'english' | 'hinglish' = 'english'
  ): void {
    if (!this.synth) {
      if (onEnd) onEnd();
      return;
    }

    this.synth.cancel();
    const voices = this.synth.getVoices();
    const femaleVoice = selectFemaleVoice(voices, languageMode);
    this.selectedVoice = femaleVoice;

    const utterance = new SpeechSynthesisUtterance(cleanText);
    if (femaleVoice) {
      utterance.voice = femaleVoice;
      utterance.lang = femaleVoice.lang;
    } else {
      utterance.lang = languageMode === 'hinglish' ? 'hi-IN' : 'en-IN';
    }

    // Calibrated gentle feminine pitch (matching Chetana 2D specification)
    utterance.pitch = 1.18;
    utterance.rate = 0.96;

    let started = false;
    const handleStart = () => {
      if (started || speakId !== this.activeSpeakId) return;
      started = true;
      if (onStart) onStart();
      this.startPhonemeDriver(cleanText);
    };

    const finish = () => {
      window.clearTimeout(fallbackTimer);
      this.clearVisemeLoop();
      if (speakId === this.activeSpeakId && onEnd) onEnd();
    };

    const fallbackTimer = window.setTimeout(handleStart, 140);
    utterance.onstart = () => {
      window.clearTimeout(fallbackTimer);
      handleStart();
    };
    utterance.onend = finish;
    utterance.onerror = finish;

    this.synth.speak(utterance);
  }

  /**
   * Starts Speech-to-Text (STT) voice recognition
   */
  public startSpeechRecognition(
    onResult: (transcript: string) => void,
    onError?: (err: any) => void,
    languageMode: 'english' | 'hinglish' = 'english'
  ): boolean {
    const SpeechRecognitionClass =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (!SpeechRecognitionClass) {
      console.warn('Speech recognition not supported in this browser');
      return false;
    }

    try {
      this.recognition = new SpeechRecognitionClass();
      this.recognition.continuous = false;
      this.recognition.interimResults = false;
      this.recognition.lang = languageMode === 'hinglish' ? 'hi-IN' : 'en-IN';

      this.recognition.onresult = (event: any) => {
        const transcript = event.results[0][0].transcript;
        onResult(transcript);
      };

      this.recognition.onerror = (e: any) => {
        console.warn('STT Error:', e);
        if (onError) onError(e);
      };

      this.recognition.onend = () => {
        this.isListening = false;
      };

      this.recognition.start();
      this.isListening = true;
      return true;
    } catch (e) {
      console.warn('STT init failure:', e);
      return false;
    }
  }

  public stopSpeechRecognition(): void {
    if (this.recognition && this.isListening) {
      this.recognition.stop();
      this.isListening = false;
    }
  }
}

export const globalSpeechService = new SpeechService();
