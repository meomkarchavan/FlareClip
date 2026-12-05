import { AudioAnalysisResult, AudioPeakEvent, DemoReel } from './types';

/**
 * Decodes an uploaded local video File's audio track in the browser using Web Audio API
 * and computes a 0.25s-resolution energy + high-frequency transient curve.
 * High-frequency transients capture sharp kill chimes, headshot dinks, and gunfire bursts.
 */
export async function analyzeVideoAudioFile(
  file: File,
  fallbackDurationSec: number
): Promise<AudioAnalysisResult> {
  const bucketSec = 0.25;

  // Guard very large files (> 220 MB) from huge ArrayBuffer decode spikes
  if (file.size > 220 * 1024 * 1024) {
    return buildEmptyAudioResult(fallbackDurationSec, bucketSec);
  }

  let audioCtx: AudioContext | null = null;
  try {
    const AudioCtxCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtxCtor) {
      return buildEmptyAudioResult(fallbackDurationSec, bucketSec);
    }

    const arrayBuffer = await file.arrayBuffer();
    audioCtx = new AudioCtxCtor();
    const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);

    const sampleRate = audioBuffer.sampleRate;
    const durationSec = audioBuffer.duration || fallbackDurationSec;
    const ch0 = audioBuffer.getChannelData(0);
    const ch1 = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : null;

    const bucketSamples = Math.max(1, Math.floor(sampleRate * bucketSec));
    const numBuckets = Math.max(1, Math.ceil(ch0.length / bucketSamples));

    const rawScores = new Float32Array(numBuckets);
    let maxScore = 0.0001;

    for (let b = 0; b < numBuckets; b++) {
      const start = b * bucketSamples;
      const end = Math.min(ch0.length, start + bucketSamples);
      const len = end - start;
      if (len <= 1) continue;

      let rmsSum = 0;
      let hfDiffSum = 0;
      let prevSample = ch0[start];

      // Stride 2 for fast 2x audio pass with identical RMS & transient statistics
      for (let i = start; i < end; i += 2) {
        const s = ch1 ? (ch0[i] + ch1[i]) * 0.5 : ch0[i];
        rmsSum += s * s;
        // First-order difference approximates high-frequency transient energy (kill chimes / gunshots)
        const diff = s - prevSample;
        hfDiffSum += diff * diff;
        prevSample = s;
      }

      const samplesRead = Math.max(1, Math.ceil(len / 2));
      const rms = Math.sqrt(rmsSum / samplesRead);
      const hfTransient = Math.sqrt(hfDiffSum / samplesRead);

      // Blend overall loudness + sharp transient energy
      const combined = rms * 0.55 + hfTransient * 0.45;
      rawScores[b] = combined;
      if (combined > maxScore) maxScore = combined;
    }

    const energyCurve: number[] = [];
    let sum = 0;
    for (let b = 0; b < numBuckets; b++) {
      const norm = Number(Math.min(1, rawScores[b] / maxScore).toFixed(3));
      energyCurve.push(norm);
      sum += norm;
    }

    const meanEnergy = sum / numBuckets;
    let varSum = 0;
    for (let b = 0; b < numBuckets; b++) {
      const d = energyCurve[b] - meanEnergy;
      varSum += d * d;
    }
    const stdEnergy = Math.sqrt(varSum / numBuckets);

    return {
      hasAudio: maxScore > 0.002,
      durationSec,
      bucketSec,
      energyCurve,
      meanEnergy,
      stdEnergy,
    };
  } catch {
    // Video may have no audio track or unsupported audio codec
    return buildEmptyAudioResult(fallbackDurationSec, bucketSec);
  } finally {
    if (audioCtx) {
      audioCtx.close().catch(() => {});
    }
  }
}

export function buildEmptyAudioResult(
  durationSec: number,
  bucketSec = 0.25
): AudioAnalysisResult {
  const count = Math.max(1, Math.ceil(durationSec / bucketSec));
  return {
    hasAudio: false,
    durationSec,
    bucketSec,
    energyCurve: new Array(count).fill(0.08),
    meanEnergy: 0.08,
    stdEnergy: 0,
  };
}

/**
 * Generates a realistic synthetic action-energy waveform for built-in demo reels
 * so the audio peak detector and timeline waveform work seamlessly in Demo mode.
 */
export function buildDemoAudioResult(reel: DemoReel): AudioAnalysisResult {
  const bucketSec = 0.25;
  const numBuckets = Math.max(1, Math.ceil(reel.durationSec / bucketSec));
  const energyCurve: number[] = [];
  let sum = 0;

  for (let b = 0; b < numBuckets; b++) {
    const t = b * bucketSec;
    let energy = 0.14 + Math.abs(Math.sin(t * 2.3)) * 0.09 + Math.abs(Math.cos(t * 5.1)) * 0.05;

    for (const m of reel.moments) {
      const dist = Math.abs(t - (m.timeSec + 0.15));
      if (dist < 1.0) {
        const boost = (1 - dist) * (m.category === 'death' ? 0.55 : 0.72);
        energy = Math.min(1, energy + boost);
      }
    }

    const val = Number(energy.toFixed(3));
    energyCurve.push(val);
    sum += val;
  }

  const meanEnergy = sum / numBuckets;
  let varSum = 0;
  for (let b = 0; b < numBuckets; b++) {
    const d = energyCurve[b] - meanEnergy;
    varSum += d * d;
  }

  return {
    hasAudio: true,
    durationSec: reel.durationSec,
    bucketSec,
    energyCurve,
    meanEnergy,
    stdEnergy: Math.sqrt(varSum / numBuckets),
  };
}

/**
 * Extracts distinct audio action peaks from an AudioAnalysisResult using an
 * adaptive z-score threshold (`mean + sensitivity * stdDev`) and cooldown deduplication.
 * Lower `sensitivity` (e.g., 0.8) catches more fights; higher (e.g., 2.2) keeps only loudest spikes.
 */
export function detectAudioPeaks(
  analysis: AudioAnalysisResult,
  options: {
    sensitivity: number; // 0.6 .. 2.4 standard deviations above mean
    cooldownSec?: number;
  }
): AudioPeakEvent[] {
  if (!analysis.hasAudio || analysis.energyCurve.length < 3) return [];

  const cooldownSec = options.cooldownSec ?? 2.8;
  const threshold = Math.min(
    0.94,
    Math.max(0.32, analysis.meanEnergy + options.sensitivity * Math.max(0.06, analysis.stdEnergy))
  );

  const peaks: AudioPeakEvent[] = [];
  let lastPeakTime = -999;

  for (let i = 1; i < analysis.energyCurve.length - 1; i++) {
    const curr = analysis.energyCurve[i];
    const prev = analysis.energyCurve[i - 1];
    const next = analysis.energyCurve[i + 1];

    // Local maximum above adaptive threshold
    if (curr >= threshold && curr >= prev && curr >= next) {
      const t = Number((i * analysis.bucketSec).toFixed(2));
      const transient = Math.max(0, curr - prev);
      if (t - lastPeakTime >= cooldownSec) {
        lastPeakTime = t;
        peaks.push({
          timestampSec: t,
          energy: curr,
          transient,
        });
      }
    }
  }

  return peaks;
}
