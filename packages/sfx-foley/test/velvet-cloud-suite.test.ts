import { createHash } from 'node:crypto';
import {
  NOTE_ART_CODE,
  SAMPLE_RATE,
  type CompiledNote,
  type NoteCtx,
  type Voice,
} from '@sakugra/contracts';
import { describe, expect, it } from 'vitest';
import {
  VELVET_CLOUD_PATCH_IDS,
  VELVET_CLOUD_VAULT_PATCHES,
  createBuiltinInstrumentRegistry,
  createFullInstrumentRegistry,
  renderVelvetCloudNote,
  velvetCloudInstrument,
  type VelvetCloudPatchId,
} from '../src/music/engine/inst/index.ts';
import { bandFraction } from './audioMetrics.ts';

const SR = SAMPLE_RATE;
const CTX: NoteCtx = {
  sampleRate: SR,
  keyTonicPc: 11, // B minor / E minor
  tension: () => 0.6,
  spqAt: () => Math.round((60 / 148) * SR),
};

function makeNote(midi: number, durSec = 0.6, seed = 14800): CompiledNote {
  return {
    id: `vc-${midi}`,
    track: 0,
    start: 0,
    end: Math.round(durSec * SR),
    midiCents: midi * 100,
    velocity: 114,
    seed,
    art: NOTE_ART_CODE.none,
  };
}

function shaVoice(v: Voice): string {
  const h = createHash('sha256');
  h.update(String(v.start));
  h.update(new Uint8Array(v.l.buffer, v.l.byteOffset, v.l.byteLength));
  h.update(new Uint8Array(v.r.buffer, v.r.byteOffset, v.r.byteLength));
  return h.digest('hex');
}

function toF32(x: Float64Array): Float32Array {
  const out = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) out[i] = x[i];
  return out;
}

function rms(x: Float64Array): number {
  let acc = 0;
  for (let i = 0; i < x.length; i++) acc += x[i] * x[i];
  return Math.sqrt(acc / Math.max(1, x.length));
}

function sideMidDb(v: Voice): number {
  let m2 = 0;
  let s2 = 0;
  for (let i = 0; i < v.l.length; i++) {
    const m = 0.5 * (v.l[i] + v.r[i]);
    const s = 0.5 * (v.l[i] - v.r[i]);
    m2 += m * m;
    s2 += s * s;
  }
  return 10 * Math.log10((s2 + 1e-24) / (m2 + 1e-24));
}

function assertCleanVoice(v: Voice): void {
  expect(v.l.length).toBeGreaterThan(64);
  expect(v.r.length).toBe(v.l.length);
  for (let i = 0; i < v.l.length; i++) {
    expect(Number.isFinite(v.l[i]) && Number.isFinite(v.r[i])).toBe(true);
    expect(Math.abs(v.l[i])).toBeLessThan(4.0);
    expect(Math.abs(v.r[i])).toBeLessThan(4.0);
  }
  expect(rms(v.l) + rms(v.r)).toBeGreaterThan(0.01);
  expect(Math.abs(v.l[v.l.length - 1])).toBeLessThan(1e-6);
  expect(Math.abs(v.r[v.r.length - 1])).toBeLessThan(1e-6);
}

describe('Velvet Cloud DSP-modeled sound suite', () => {
  it('registers velvet_cloud in full instrument registry only and exposes all 6 vaulted payloads', () => {
    const full = createFullInstrumentRegistry();
    const builtin = createBuiltinInstrumentRegistry();
    expect(full.has('velvet_cloud')).toBe(true);
    expect(builtin.has('velvet_cloud')).toBe(false);
    expect(velvetCloudInstrument.kind).toBe('velvet_cloud');
    expect(Object.keys(VELVET_CLOUD_VAULT_PATCHES).sort()).toEqual([...VELVET_CLOUD_PATCH_IDS].sort());
  });

  it('renders all 6 Velvet Cloud patches deterministically with unique SHA-256 hashes', () => {
    const midis: Readonly<Record<VelvetCloudPatchId, number>> = {
      velvet_organ_pad: 59, // B3
      velvet_glide_sub: 35, // B1
      velvet_clip_kick: 36,
      velvet_wide_snare: 38,
      velvet_trap_hat: 42,
      velvet_trap_kit: 46, // open hat through kit map
    };
    const hashes = new Set<string>();
    for (const id of VELVET_CLOUD_PATCH_IDS) {
      const note = makeNote(midis[id], 0.55, 7400);
      const vp = VELVET_CLOUD_VAULT_PATCHES[id].patch;
      const a = renderVelvetCloudNote(note, vp, CTX);
      const b = renderVelvetCloudNote(note, vp, CTX);
      assertCleanVoice(a);
      const hA = shaVoice(a);
      expect(hA, id).toBe(shaVoice(b));
      hashes.add(hA);
    }
    expect(hashes.size).toBe(VELVET_CLOUD_PATCH_IDS.length);
  });

  it('velvet_organ_pad delivers lush stereo width (S/M > -8 dB) and balanced analog sheen', () => {
    const v = renderVelvetCloudNote(makeNote(69, 1.0), VELVET_CLOUD_VAULT_PATCHES.velvet_organ_pad.patch, CTX);
    assertCleanVoice(v);
    expect(sideMidDb(v)).toBeGreaterThan(-8.0);
    const core = bandFraction(toF32(v.l), toF32(v.r), 250, 2000, SR);
    const sheen = bandFraction(toF32(v.l), toF32(v.r), 1500, 9000, SR);
    expect(core).toBeGreaterThan(0.35);
    expect(sheen).toBeGreaterThan(0.03);
  });

  it('velvet_glide_sub is strictly mono, sub-focused, and glides smoothly from glideFromMidi', () => {
    const v = renderVelvetCloudNote(
      makeNote(36, 0.8), // C2
      { ...VELVET_CLOUD_VAULT_PATCHES.velvet_glide_sub.patch, glideFromMidi: 35, glideSec: 0.3 }, // B1 -> C2
      CTX,
    );
    assertCleanVoice(v);
    expect(sideMidDb(v)).toBeLessThan(-60);
    const subFrac = bandFraction(toF32(v.l), toF32(v.r), 25, 140, SR);
    expect(subFrac).toBeGreaterThan(0.82);

    const staticSub = renderVelvetCloudNote(makeNote(36, 0.8), VELVET_CLOUD_VAULT_PATCHES.velvet_glide_sub.patch, CTX);
    expect(shaVoice(v)).not.toBe(shaVoice(staticSub));
  });

  it('velvet_clip_kick is strictly mono with dominant 35-140 Hz punch and clipped harmonics', () => {
    const v = renderVelvetCloudNote(makeNote(36, 0.3), VELVET_CLOUD_VAULT_PATCHES.velvet_clip_kick.patch, CTX);
    assertCleanVoice(v);
    expect(sideMidDb(v)).toBeLessThan(-60);
    const subPunch = bandFraction(toF32(v.l), toF32(v.r), 35, 140, SR);
    const harmPunch = bandFraction(toF32(v.l), toF32(v.r), 140, 1200, SR);
    expect(subPunch).toBeGreaterThan(0.5);
    expect(harmPunch).toBeGreaterThan(0.05);
  });

  it('velvet_wide_snare pairs a 150-350 Hz woody body with wide stereo clap and 2-9 kHz snap', () => {
    const v = renderVelvetCloudNote(makeNote(38, 0.3), VELVET_CLOUD_VAULT_PATCHES.velvet_wide_snare.patch, CTX);
    assertCleanVoice(v);
    expect(sideMidDb(v)).toBeGreaterThan(-7.5);
    const body = bandFraction(toF32(v.l), toF32(v.r), 150, 380, SR);
    const snap = bandFraction(toF32(v.l), toF32(v.r), 1500, 9000, SR);
    expect(body).toBeGreaterThan(0.12);
    expect(snap).toBeGreaterThan(0.20);
  });

  it('velvet_trap_hat keeps energy razor-clean above 3.5 kHz with closed < open length', () => {
    const closed = renderVelvetCloudNote(makeNote(42, 0.2), { patchId: 'velvet_trap_hat', hatMode: 'closed' }, CTX);
    const roll = renderVelvetCloudNote(makeNote(44, 0.2), { patchId: 'velvet_trap_hat', hatMode: 'roll' }, CTX);
    const open = renderVelvetCloudNote(makeNote(46, 0.2), { patchId: 'velvet_trap_hat', hatMode: 'open' }, CTX);
    for (const h of [closed, roll, open]) {
      assertCleanVoice(h);
      expect(bandFraction(toF32(h.l), toF32(h.r), 3500, 18500, SR)).toBeGreaterThan(0.85);
      expect(bandFraction(toF32(h.l), toF32(h.r), 20, 1000, SR)).toBeLessThan(0.01);
    }
    expect(open.l.length).toBeGreaterThan(closed.l.length * 2);
    expect(roll.l.length).toBeLessThan(closed.l.length);
  });
});
