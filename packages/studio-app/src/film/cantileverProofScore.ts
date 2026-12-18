/**
 * CANTILEVER-01 score (S0-S5 + Gate 9): Flagship `S-rave` (133 BPM supersaw + wavetable + OTT +
 * polyphase saturation + sidechain pump), 12.000 s = 720 frames @ 60 fps, picture-locked via
 * `composeScore` to the Structural Lock climax at frame 480 (8.000 s, 66.7%).
 *
 * S0 Feeling-First Brief:
 *   1. Arc: 'Concrete stillness erupts into locked steel' (6 words).
 *   2. Hero sounds: rave_supersaw, rave_wt_lead, rave_arp_pluck, warm_bass, landing_thump, sub_drop_85_30.
 *   3. Climax drop: frame 480 (8.000 s, 66.7% of runtime).
 */
import {
  SAMPLES_PER_FRAME, validateScore,
  type PictureAnchor, type Score,
} from '@sakugra/contracts';
import { composeScore } from '../music/compose/index.ts';
import { renderMusicAudio, type RenderMusicAudioResult } from '../music/renderMusicAudio.ts';

export const CANTILEVER_AUDIO = { music: 'music', beat: 'beat', lock: 'lock' } as const;
export const CANTILEVER_FPS = 60;
export const CANTILEVER_DURATION_FRAMES = 720; // 12.000 s
export const CANTILEVER_CLIMAX_FRAME = 480; // 8.000 s (66.7%)
export const CANTILEVER_VACUUM_FRAMES = 8; // frames 472..479

const TITLE = 'CANTILEVER-01 STRUCTURAL LOCK';

export function buildCantileverProofScore(): Score {
  const anchors: PictureAnchor[] = [
    { frame: 180, kind: 'cut', want: 'downbeat', weight: 70 },
    { frame: CANTILEVER_CLIMAX_FRAME, kind: 'hitstop', want: 'impact', weight: 100 },
    { frame: 600, kind: 'settle', want: 'beat', weight: 65 },
  ];
  const { score } = composeScore({
    arc: 'Concrete stillness erupts into locked steel',
    cartridgeId: 'S-rave',
    visualCartridgeIds: ['A01'],
    totalFrames: CANTILEVER_DURATION_FRAMES,
    seed: 401,
    salt: 'cantilever-01-spatial',
    anchors,
    composerVersion: '0.2.0',
  });
  return score;
}

export function assertCantileverProofScore(score = buildCantileverProofScore()): Score {
  const errors = validateScore(score);
  if (errors.length) throw new Error(`CANTILEVER-01 score invalid: ${errors.join('; ')}`);
  return score;
}

const SPF = SAMPLES_PER_FRAME;

function normalise(v: Float64Array): Float64Array {
  let top = 1e-12;
  for (let i = 0; i < v.length; i++) if (v[i] > top) top = v[i];
  return Float64Array.from(v, (x) => Math.min(1, x / top));
}

function frameRms(l: Float64Array, r: Float64Array): Float64Array {
  const out = new Float64Array(CANTILEVER_DURATION_FRAMES);
  for (let f = 0; f < CANTILEVER_DURATION_FRAMES; f++) {
    let acc = 0;
    const base = f * SPF;
    for (let i = base; i < base + SPF && i < l.length; i++) {
      const m = (l[i] + r[i]) * 0.5;
      acc += m * m;
    }
    out[f] = Math.sqrt(acc / SPF);
  }
  return out;
}

/** Deterministic per-frame audio envelopes extracted directly from the mastered S-rave buses. */
export function cantileverProofEnvelopes(buses: RenderMusicAudioResult['buses']) {
  const musicRms = normalise(frameRms(buses.music.l, buses.music.r));
  const drumRms = normalise(frameRms(buses.drums.l, buses.drums.r));

  // Crisp beat transient detector from the live drum bus (rising edges + smooth decay)
  const beatTransient = new Float64Array(CANTILEVER_DURATION_FRAMES);
  let hold = 0;
  for (let f = 0; f < CANTILEVER_DURATION_FRAMES; f++) {
    const prev = f > 0 ? drumRms[f - 1] : 0;
    const rise = Math.max(0, drumRms[f] - prev * 0.65);
    hold = Math.max(hold * 0.78, Math.min(1, rise * 1.85 + drumRms[f] * 0.55));
    if (f >= CANTILEVER_CLIMAX_FRAME - CANTILEVER_VACUUM_FRAMES && f < CANTILEVER_CLIMAX_FRAME) {
      hold = 0;
    }
    beatTransient[f] = hold;
  }

  const lock = new Float64Array(CANTILEVER_DURATION_FRAMES);
  for (let k = 0; k < 28 && CANTILEVER_CLIMAX_FRAME + k < CANTILEVER_DURATION_FRAMES; k++) {
    lock[CANTILEVER_CLIMAX_FRAME + k] = (1 - k / 28) * (1 - k / 28);
  }

  return {
    [CANTILEVER_AUDIO.music]: { frameRms: musicRms },
    [CANTILEVER_AUDIO.beat]: { frameTransient: beatTransient, frameRms: drumRms },
    [CANTILEVER_AUDIO.lock]: { frameTransient: lock, frameRms: Float64Array.from(lock) },
  };
}

export function renderCantileverProofAudio() {
  const result = renderMusicAudio(assertCantileverProofScore(), { sightPlateTitle: TITLE });
  return { result, envelopes: cantileverProofEnvelopes(result.buses) };
}
