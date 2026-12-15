/**
 * S2 Transitions, Tension Curve & Pad Automation Builder (`compose/transitions.ts`).
 *
 * Emits S2-compliant `MusicCue[]` (`riser -> 8-frame vacuum -> 4-layer impact` with
 * 35 ms pre-delay and 2.5 s bloom), section-locked `tension` curve knots, and
 * continuous `glass_pad` cutoff + width automation lanes to prevent S3 static tones.
 */
import {
  SAMPLES_PER_FRAME,
  Xoshiro128,
  deriveMusicSeed,
  frameToSample,
  tickToSample,
  type AutomationLane,
  type AutomationPoint,
  type MusicCue,
  type Permille,
  type Sample,
  type TempoSeg,
  type Tick,
} from '@sakugra/contracts';
import type { AuthoredSonicCartridge } from '../cartridges/burinFelt.ts';
import type { PlannedSection } from './form.ts';

export interface TransitionsInput {
  readonly cartridge: AuthoredSonicCartridge;
  readonly sections: readonly PlannedSection[];
  readonly tempoSeg: TempoSeg;
  readonly totalFrames: number;
  readonly totalBars: number;
  readonly barTicks: Tick;
  readonly dropBar: number;
  readonly dropTick: Tick;
  readonly dropSample: Sample;
  readonly seed: number;
  readonly salt: string;
  readonly communicatesOverride?: string;
}

export interface TransitionsResult {
  readonly cues: readonly MusicCue[];
  readonly tension: readonly (readonly [Permille, Permille])[];
  readonly automation: readonly AutomationLane[];
}

function clampPermille(v: number): Permille {
  return Math.max(0, Math.min(1000, Math.round(v)));
}

/**
 * Deduplicate and sort tension knots strictly ascending in `pos` (`0..1000`),
 * preserving peak values when two knots round to the same permille position.
 */
function normalizeTensionKnots(
  raw: readonly (readonly [Permille, Permille])[],
): readonly (readonly [Permille, Permille])[] {
  const sorted = raw
    .map(([p, v]): readonly [Permille, Permille] => [clampPermille(p), clampPermille(v)])
    .sort((a, b) => a[0] - b[0]);

  const out: [Permille, Permille][] = [];
  for (let i = 0; i < sorted.length; i++) {
    const [p, v] = sorted[i];
    if (out.length > 0 && out[out.length - 1][0] === p) {
      out[out.length - 1][1] = Math.max(out[out.length - 1][1], v);
    } else {
      out.push([p, v]);
    }
  }
  return out;
}

/**
 * Build S2 hero cues (`riser -> vacuum -> 4-layer impact`), tension curve knots,
 * and continuous `pad` cutoff & width automation lanes.
 */
export function buildTransitions(input: TransitionsInput): TransitionsResult {
  const { heroChain } = input.cartridge;
  const totalSamples = frameToSample(input.totalFrames);

  // S2 vacuum: exact whole frames (default 8 frames = 6,400 samples = 133.3 ms in [60, 200] ms).
  const vacuumFrames = heroChain.vacuumFrames;
  const vacuumSamples = vacuumFrames * SAMPLES_PER_FRAME;
  const vacuumStart = Math.max(0, input.dropSample - vacuumSamples);

  // S2 riser: ends cleanly at vacuumStart (default 72,000 samples = 1.5 s).
  const riserSamples = Math.min(heroChain.riserSamples, vacuumStart);

  // Pick expressive `communicates` string deterministically via identity-keyed seed.
  const cueSeed = deriveMusicSeed({
    salt: input.salt,
    seed: input.seed,
    trackId: 'hero',
    bar: input.dropBar,
    step: 0,
    purpose: 'cue_comm',
  });
  const cueRng = new Xoshiro128(cueSeed);
  const pool = heroChain.communicatesPool;
  const communicates =
    input.communicatesOverride ??
    (pool.length > 0 ? pool[cueRng.nextInt(pool.length)] : 'the held line finally lets go');

  const cues: MusicCue[] = [
    {
      kind: 'riser',
      endSample: vacuumStart,
      samples: riserSamples,
    },
    {
      kind: 'vacuum',
      endSample: input.dropSample,
      frames: vacuumFrames,
    },
    {
      kind: 'impact',
      atSample: input.dropSample,
      layers: heroChain.impactLayers,
      bloomSamples: heroChain.bloomSamples,
      preDelaySamples: heroChain.preDelaySamples,
      communicates,
    },
  ];

  // Tension curve knots aligned to section boundaries + exact climax permille.
  const rawTension: [Permille, Permille][] = [[0, 150]];
  for (const sec of input.sections) {
    const startSample = tickToSample(input.tempoSeg, sec.startBar * input.barTicks);
    const pos = Math.round((startSample * 1000) / Math.max(1, totalSamples));
    if (sec.role === 'intro') {
      rawTension.push([pos, 150]);
    } else if (sec.role === 'theme') {
      rawTension.push([pos, 420]);
      const midSample = tickToSample(input.tempoSeg, (sec.startBar + Math.floor(sec.bars / 2)) * input.barTicks);
      rawTension.push([Math.round((midSample * 1000) / Math.max(1, totalSamples)), 560]);
    } else if (sec.role === 'build') {
      rawTension.push([pos, 740]);
    } else if (sec.role === 'hush') {
      // Breath held before impact: slight energy dip then riser climb into vacuum.
      rawTension.push([pos, 320]);
      const vacPos = Math.round((vacuumStart * 1000) / Math.max(1, totalSamples));
      if (vacPos > pos && vacPos < Math.round((input.dropSample * 1000) / Math.max(1, totalSamples))) {
        rawTension.push([vacPos, 860]);
      }
    } else if (sec.role === 'drop') {
      rawTension.push([pos, 1000]);
    } else if (sec.role === 'outro') {
      rawTension.push([pos, 340]);
    }
  }
  rawTension.push([1000, 180]);
  const tension = normalizeTensionKnots(rawTension);

  // Continuous `glass_pad` cutoff & width modulation lanes (per-bar undulating sweep so the
  // pad never remains static for > 400 ms, preventing S3 L9 static-tone violations).
  const cutoffPoints: AutomationPoint[] = [];
  const widthPoints: AutomationPoint[] = [];
  const halfBar = Math.floor(input.barTicks / 2);

  for (const sec of input.sections) {
    const baseCut =
      sec.role === 'intro'
        ? 360
        : sec.role === 'theme'
          ? 520
          : sec.role === 'build'
            ? 680
            : sec.role === 'hush'
              ? 300
              : sec.role === 'drop'
                ? 820
                : 390;

    const baseWidth =
      sec.role === 'intro'
        ? 260
        : sec.role === 'theme'
          ? 480
          : sec.role === 'build'
            ? 620
            : sec.role === 'hush'
              ? 180
              : sec.role === 'drop'
                ? 880
                : 360;

    for (let relBar = 0; relBar < sec.bars; relBar++) {
      const absBar = sec.startBar + relBar;
      const t0 = absBar * input.barTicks;
      const tMid = t0 + halfBar;
      const slope = sec.bars > 1 ? Math.round((relBar * 70) / (sec.bars - 1)) : 0;
      const wave = relBar % 2 === 0 ? 45 : -35;

      const c0 = clampPermille(baseCut + slope);
      const cMid = clampPermille(baseCut + slope + (sec.role === 'hush' ? 140 : wave));
      cutoffPoints.push([t0, c0]);
      cutoffPoints.push([tMid, cMid]);

      const w0 = clampPermille(baseWidth + Math.round(slope / 2));
      const wMid = clampPermille(baseWidth + Math.round(slope / 2) + (relBar % 2 === 0 ? 55 : -40));
      widthPoints.push([t0, w0]);
      widthPoints.push([tMid, wMid]);
    }
  }

  const endTick = input.totalBars * input.barTicks;
  cutoffPoints.push([endTick, 310]);
  widthPoints.push([endTick, 280]);

  const automation: AutomationLane[] = [
    {
      id: 'pad_cut',
      target: 'pad',
      param: 'cutoff',
      unit: 'log2(Hz/20)/10',
      points: cutoffPoints,
    },
    {
      id: 'pad_width',
      target: 'pad',
      param: 'width',
      unit: 'permille',
      points: widthPoints,
    },
  ];

  return { cues, tension, automation };
}
