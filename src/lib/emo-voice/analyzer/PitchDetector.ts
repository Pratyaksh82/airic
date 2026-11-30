/**
 * High-accuracy autocorrelation algorithm for extracting fundamental pitch (F0)
 * in the standard human vocal frequency band (65 Hz to 500 Hz).
 */
export class PitchDetector {
  public static detectPitch(buffer: Float32Array, sampleRate: number): number {
    const minF = 65;   // Deepest human bass
    const maxF = 500;  // High soprano / screaming
    const minPeriod = Math.floor(sampleRate / maxF);
    const maxPeriod = Math.floor(sampleRate / minF);

    let bestR = 0;
    let bestPeriod = -1;

    // Fast Normalized Square Difference Autocorrelation
    for (let tau = minPeriod; tau <= maxPeriod; tau++) {
      let r = 0;
      let e1 = 0;
      let e2 = 0;

      for (let i = 0; i < buffer.length - tau; i += 2) {
        r += buffer[i] * buffer[i + tau];
        e1 += buffer[i] * buffer[i];
        e2 += buffer[i + tau] * buffer[i + tau];
      }

      const denom = Math.sqrt(e1 * e2);
      if (denom > 1e-6) {
        const normR = r / denom;
        if (normR > bestR) {
          bestR = normR;
          bestPeriod = tau;
        }
      }
    }

    // Require confidence threshold to filter out silent noise
    if (bestR > 0.45 && bestPeriod > 0) {
      return sampleRate / bestPeriod;
    }

    return 0; // Unvoiced / silent
  }
}
