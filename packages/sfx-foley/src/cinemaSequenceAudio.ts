/**
 * Sakugra v4.1 Multi-Shot Cinema Sequence Audio Compiler (`cinemaSequenceAudio.ts`).
 * Pure browser-safe TS, zero host/Node built-ins, `detMath` only, LF-only, 0 drift (`frames * 800`).
 */
import {
  PI, SAMPLES_PER_FRAME as SPF, SAMPLE_RATE as SR, SQRT1_2, TAU, VIDEO_FPS as FPS, Xoshiro128 as Rng,
  clamp as cl, clamp01 as cl01, cos, exp, frameToSample as f2s, pow, sin, tan,
  type CinemaAudioHitMarker as HitM, type CinemaAudioSignalEnvelope, type CinemaSequenceDoc,
} from '@sakugra/contracts';
import { MAX_SAFE_PITCH_SHIFT_CENTS as MAX_C, resampleSinc } from './foleySynth.ts';
import { velocityToCutoffHz as vCut } from './musicality.ts';
import { applyAdaaTanhInPlace as adaa } from './music/engine/fx/adaa.ts';
import { applyFdnReverb as fdn } from './music/engine/fx/fdn.ts';
import { hashCanonicalPcm24 } from './music/engine/graph/pcmHash.ts';
import { encodeWav24Stereo } from './music/engine/graph/wav24.ts';
import {
  masterChainV2, measureLoudnessV2, measureTruePeakDbtpV2, truePeakLimitV2, type StereoBuffer64 as S2,
} from './music/engine/master/chainV2.ts';

export interface StereoFloat32Stem { readonly left: Float32Array; readonly right: Float32Array; }
export interface CinemaSequencePcmOptions {
  readonly stems?: Readonly<Record<string, Float32Array | undefined>>;
  readonly soundfontStems?: Readonly<Record<string, StereoFloat32Stem | undefined>>;
  readonly overrideBed?: StereoFloat32Stem | null;
  readonly targetLufs?: number;
  readonly ceilingDbTp?: number;
}
export interface CinemaVacuumSpan { readonly startSample: number; readonly endSample: number; readonly hitSample: number; }
export interface CinemaSequencePcmResult {
  readonly sampleRate: typeof SR; readonly durationFrames: number; readonly totalSamples: number;
  readonly left: Float32Array; readonly right: Float32Array; readonly wav24: Uint8Array; readonly pcmSha256: string;
  readonly integratedLufs: number; readonly truePeakDbTp: number; readonly lraLu: number; readonly spread400Db: number;
  readonly envelopes: CinemaAudioSignalEnvelope; readonly vacuumSpans: readonly CinemaVacuumSpan[]; readonly ai_generated_samples: 0;
}

type Buf = Float64Array; type F32 = Float32Array; type StemMap = CinemaSequencePcmOptions['stems']; type OptS = string | undefined;
type PalId = 'S-A1' | 'S-B1' | 'S-C1' | 'S-D1' | 'S-E1' | 'S-F1' | 'S-rave';
type Pal = readonly [5 | 6 | 7, number, number, number, number, number, number, number, readonly number[], readonly number[], boolean?];
type Grid = readonly [number, number, number]; type Arc = readonly (readonly [number, number])[];

const S_THUMP = 'audio.foley.landing_thump', S_PAPER = 'audio.foley.paper_crumple', S_BRUSH = 'audio.foley.brush_swatter', S_SUB = 'audio.impacts.sub_drop_85_30';
const CUE_DEF: Record<string, string> = { print_thunk: S_THUMP, style_swap_kick: S_PAPER, rig_peel_low: S_BRUSH };
const CUE_F0: Record<string, number> = { rig_peel_low: 76, print_thunk: 94 };
const IV_S = [0, 5, 8, 12, 17] as const, ARP = [0, 2, 4, 3, 1, 2, 4, 3] as const;
const PALS: Record<PalId, Pal> = {
  'S-A1': [7, 19, 15, 0.14, 1100, 90, 2.1, 11.4, [57, 53, 55, 52], [0, 3, 7, 12, 15]],
  'S-B1': [5, 16, 14, 0.38, 1350, 140, 2.4, 10.8, [55, 56, 58, 55], IV_S],
  'S-C1': [6, 18, 14, 0.22, 950, 165, 1.9, 11.2, [56, 53, 58, 55], [0, 4, 7, 12, 16]],
  'S-D1': [7, 18, 15, 0.16, 1450, 120, 2.5, 11.4, [57, 58, 55, 57], IV_S],
  'S-E1': [5, 21, 17, 0.42, 1600, 160, 2.9, 11.0, [55, 55, 57, 54], [0, 4, 9, 11, 16]],
  'S-F1': [6, 17, 15, 0.28, 1200, 100, 2.1, 11.2, [57, 58, 55, 57], IV_S],
  'S-rave': [7, 21, 15, 0.1, 1100, 100, 2, 11.8, [57, 58, 55, 55], IV_S, true],
};
const ALIAS: Record<string, PalId> = {
  'gloss-pulse': 'S-A1', 'engraved-chamber': 'S-B1', 'break-telemetry': 'S-C1',
  'widescreen-noir': 'S-D1', 'liminal-hush': 'S-E1', 'poster-optical': 'S-F1', 'rave-hyperpop': 'S-rave',
};

const { min, max, round, abs, sqrt } = Math, f64 = (n: number): Buf => new Float64Array(n), st = (n: number): S2 => ({ l: f64(n), r: f64(n) });
const ms = (x: number) => round((x * SR) / 1000), db = (x: number) => pow(10, cl(x, -120, 24) / 20), mHz = (m: number) => 440 * pow(2, (m - 69) / 12);
const cRat = (c: number) => pow(2, c / 1200), r2 = (x: number) => round(x * 100) / 100, win = (i: number, n: number, a: number, r: number) => min(1, i / a, (n - 1 - i) / r);
const cosW = (u: number) => 0.5 * (1 - cos(PI * u)), rnd = (r: Rng) => r.nextFloat() * 2 - 1, at0 = (a: ArrayLike<number> | undefined, i: number) => (a && i < a.length ? a[i] : 0);
const pan = (p: number): [number, number] => { const a = (cl(p, -1, 1) + 1) * 0.25 * PI; return [cos(a), sin(a)]; };
const blep = (p: number, dt: number) => (p < dt ? (p /= dt, p + p - p * p - 1) : p > 1 - dt ? (p = (p - 1) / dt, p * p + p + p + 1) : 0), saw = (p: number, dt: number) => 2 * p - 1 - blep(p, dt);
const rev = (b: S2, rt60Sec: number, preDelayMs: number, damping: number, wet = 1, dry = 0) => fdn(b.l, b.r, { order: 8, rt60Sec, damping, preDelayMs, width: 1, wet, dry });
const decM = (m: number) => exp(-1 / max(1, ms(m)));

function palOf(id: OptS): PalId {
  const k = (id ?? 'S-D1').trim().toLowerCase();
  if (k in ALIAS) return ALIAS[k];
  if (k.includes('rave')) return 'S-rave';
  const c = `S-${(k.startsWith('s-') ? k[2] : k[0] ?? 'd').toUpperCase()}1` as PalId;
  return c in PALS ? c : 'S-D1';
}
function rngOf(b: number, s: string) {
  let h = (b | 0) ^ 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return new Rng((h >>> 0) || 1);
}
function mixM(b: S2, at: number, src: ArrayLike<number>, gL: number, gR = gL) {
  for (let i = 0, n = min(src.length, b.l.length - at); i < n; i++) { b.l[at + i] += src[i] * gL; b.r[at + i] += src[i] * gR; }
}
function mixS(b: S2, at: number, src: S2, g: number, n = min(src.l.length, b.l.length - at)) {
  for (let i = 0; i < n; i++) { b.l[at + i] += src.l[i] * g; b.r[at + i] += src.r[i] * g; }
}

type SvfM = 'lp' | 'hp' | 'bp' | 'bell';
function svf(m: SvfM, hz: number, q = SQRT1_2, g = 0) {
  let z1 = 0, z2 = 0, a1 = 0, a2 = 0, a3 = 0, k = 1;
  const A = m === 'bell' ? pow(10, g / 40) : 1;
  const set = (f: number) => { const w = tan((PI * cl(f, 12, SR * 0.48)) / SR); k = m === 'bell' ? 1 / (q * A) : 1 / q; a1 = 1 / (1 + w * (w + k)); a2 = w * a1; a3 = w * a2; };
  set(hz);
  return Object.assign((x: number) => {
    const v3 = x - z2, v1 = a1 * z1 + a2 * v3, v2 = z2 + a2 * z1 + a3 * v3; z1 = 2 * v1 - z1; z2 = 2 * v2 - z2;
    return m === 'lp' ? v2 : m === 'bp' ? k * v1 : m === 'hp' ? x - k * v1 - v2 : x + k * (A * A - 1) * v1;
  }, { set });
}
const svf2 = (m: SvfM, f1: number, q = SQRT1_2, g = 0, f2 = f1) => [svf(m, f1, q, g), svf(m, f2, q, g)] as const;

function prepStem(stems: StemMap, ref: OptS, maxN: number, cents = 0): F32 | undefined {
  const raw = stems && ref ? (stems[ref] ?? stems[ref.split('.').pop() ?? ref]) : undefined; if (!raw?.length) return undefined;
  const sc = cl(cents, -MAX_C, MAX_C), src = sc ? resampleSinc(raw, cRat(sc)) : raw, n = min(maxN, src.length);
  const out = new Float32Array(n), a = min(ms(0.8), max(1, n >> 2)), r = min(ms(8), max(1, n >> 2));
  for (let i = 0; i < n; i++) out[i] = src[i] * win(i, n, a, r);
  return out;
}
function evalArc(pts: Arc, t: number) {
  if (t <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) if (t <= pts[i][0]) return pts[i - 1][1] + ((pts[i][1] - pts[i - 1][1]) * (t - pts[i - 1][0])) / max(1e-9, pts[i][0] - pts[i - 1][0]);
  return pts[pts.length - 1][1];
}
function addDrop(l: Buf, r: Buf | null, at: number, len: number, f0: number, f1: number, glMs: number, decMs: number, amp: number, aMs = 1.8, rMs = 10) {
  const n = min(l.length - at, len); if (n <= 0) return;
  const gl = decM(glMs), dec = decM(decMs), a = max(1, ms(aMs)), rk = max(1, ms(rMs));
  for (let i = 0, ph = 0, off = f0 - f1, env = 1; i < n; i++, off *= gl, env *= dec) {
    const v = sin(ph) * env * win(i, n, a, rk) * amp; l[at + i] += v; if (r) r[at + i] += v;
    ph += (TAU * (f1 + off)) / SR; if (ph >= TAU) ph -= TAU;
  }
}
function addNoise(l: Buf, r: Buf | null, at: number, len: number, lo: number, hi: number, decMs: number, amp: number, rng: Rng, aMs = 0.4, gL = 1, gR = 1, rMs = 3) {
  const n = min(l.length - at, len); if (n <= 0) return;
  const hp = svf('hp', lo), lp = svf('lp', hi), dec = decMs > 1e6 ? 1 : decM(decMs), a = max(1, ms(aMs)), rk = max(1, ms(rMs));
  for (let i = 0, env = 1; i < n; i++, env *= dec) {
    const v = lp(hp(rnd(rng))) * env * win(i, n, a, rk) * amp;
    if (r) { l[at + i] += v * gL; r[at + i] += v * gR; } else l[at + i] += v;
  }
}
function addUnison(b: S2, at: number, len: number, hz: number, pal: Pal, amp: number, rng: Rng) {
  const { l, r } = b, n = min(l.length - at, len); if (n <= 0) return;
  const [vc, det, wow, morph] = pal, vC = cl(round(vc), 5, 7), wR = wow / 1731.234, norm = amp / sqrt(vC), a = min(ms(180), max(1, n >> 2)), rel = min(ms(240), max(1, n >> 2));
  for (let v = 0; v < vC; v++) {
    const x = (2 * v) / (vC - 1) - 1, bHz = hz * cRat(x * cl(det, 8, 22)), [gL, gR] = pan(x * (v % 2 ? -1 : 1) * 0.92);
    const sL = gL * norm, sR = gR * norm, vSt = (TAU * (1.45 + 0.19 * v) * 32) / SR, pw = 0.42 + 0.08 * x;
    let ph = rng.nextFloat(), vib = rng.nextFloat() * TAU, dt = cl(bHz / SR, 0, 0.46);
    for (let i = 0; i < n; i++) {
      if ((i & 31) === 0) { dt = cl((bHz * (1 + wR * sin(vib))) / SR, 0, 0.46); vib += vSt; if (vib >= TAU) vib -= TAU; }
      const e = win(i, n, a, rel), sw = saw(ph, dt), s = morph > 0.01 ? sw * (1 - morph) + ((ph < pw ? 1 : -1) + blep(ph, dt) - blep((ph - pw + 1) % 1, dt)) * morph : sw;
      l[at + i] += s * e * sL; r[at + i] += s * e * sR; ph += dt; if (ph >= 1) ph -= 1;
    }
  }
}
function addBass(mono: Buf, at: number, len: number, hz: number, amp: number, rng: Rng) {
  const n = min(mono.length - at, len); if (n <= 0) return;
  const f = hz >= 90 ? hz * 0.5 : hz, dSt = (TAU * 0.75 * 16) / SR, a = min(ms(14), max(1, n >> 3)), r = min(ms(50), max(1, n >> 2)), dec = exp(-1 / max(1, n * 0.72));
  for (let i = 0, ph = rng.nextFloat(), dr = rng.nextFloat() * TAU, body = 1, dt = cl(f / SR, 0, 0.45); i < n; i++, body *= dec) {
    if ((i & 15) === 0) { dt = cl((f * (1 + 0.003 * sin(dr))) / SR, 0, 0.45); dr += dSt; if (dr >= TAU) dr -= TAU; }
    mono[at + i] += (0.68 * sin(ph * TAU) + 0.32 * saw(ph, dt)) * win(i, n, a, r) * (0.45 + 0.55 * body) * amp;
    ph += dt; if (ph >= 1) ph -= 1;
  }
}
function addPluck(b: S2, at: number, len: number, hz: number, e: number, pPos: number, amp: number, rng: Rng) {
  const { l, r } = b, n = min(l.length - at, len); if (n <= 0) return;
  const [gL, gR] = pan(pPos), hi = vCut(e, 1400, 6800), flt = svf('lp', hi, 1), a = ms(2), rel = ms(8), dec = decM(55 + 65 * e);
  for (let i = 0, env = 1, p1 = rng.nextFloat(), p2 = rng.nextFloat(), d1 = cl((hz * 0.992) / SR, 0, 0.46), d2 = cl((hz * 1.008) / SR, 0, 0.46); i < n; i++, env *= dec) {
    if ((i & 31) === 0) { const gl = 1 + 0.009 * env; d1 = cl((hz * 0.992 * gl) / SR, 0, 0.46); d2 = cl((hz * 1.008 * gl) / SR, 0, 0.46); flt.set(420 + (hi - 420) * env); }
    const y = flt(0.5 * (saw(p1, d1) + saw(p2, d2))) * env * win(i, n, a, rel) * amp;
    l[at + i] += y * gL; r[at + i] += y * gR; p1 += d1; if (p1 >= 1) p1 -= 1; p2 += d2; if (p2 >= 1) p2 -= 1;
  }
}

function synthScore(grid: Grid, pal: Pal, N: number, arc: Arc, stems: StemMap, rng: Rng): S2 {
  const [, , , , , , rt60, snapDb, roots, ivs] = pal, [spb, bpb, off] = grid, barN = round(spb * bpb);
  const pad = st(N), arp = st(N), bass = f64(N), perc = st(N), { l: prL, r: prR } = perc;
  for (let pos = off, bar = 0; pos < N; pos += barN, bar++) {
    const root = roots[bar % roots.length], segLen = min(N - pos, barN + ms(200)), barE = evalArc(arc, (pos + barN * 0.5) / SR), nN = barE < 0.25 ? 3 : barE < 0.55 ? 4 : ivs.length;
    for (let k = 0; k < nN; k++) addUnison(pad, pos, segLen, mHz(root + ivs[k]), pal, 0.28 / nN, rng);
    let bM = root - 24; while (mHz(bM) >= 90) bM -= 12; while (mHz(bM) < 36) bM += 12; const bHz = mHz(bM);
    for (let b = 0; b < bpb; b++) {
      const bS = pos + round(b * spb); if (bS >= N) break;
      const bE = evalArc(arc, bS / SR), idx = bar * bpb + b, pA = 0.36 * (0.28 + 0.72 * bE);
      if (b === 0 || (bE > 0.35 && b === 2) || (bE > 0.72 && (b === 1 || b === 3))) addBass(bass, bS, min(ms(340), round(spb * 0.78)), bHz, 0.36 * (0.45 + 0.55 * bE), rng);
      if (b === 0 || (bE > 0.42 && b === 2) || (bE > 0.85 && b === 3)) {
        addDrop(prL, prR, bS, ms(150), 112, 44, 18, 42, pA * 0.54);
        const th = prepStem(stems, S_THUMP, ms(110), ((idx % 3) - 1) * 35); if (th) mixM(perc, bS, th, pA * 0.26);
      }
      if (b === 1 || b === 3) {
        const ba = pA * (b === 1 ? 0.92 : 1), [gL, gR] = pan(b === 1 ? -0.22 : 0.22), pap = prepStem(stems, S_PAPER, ms(75), ((idx % 5) - 2) * 30);
        addNoise(prL, prR, bS, ms(30), 2800, 7400, 7, ba, rng, 0.35, gL, gR); if (pap) mixM(perc, bS, pap, ba * 0.44 * gL, ba * 0.44 * gR);
      }
      for (let u = 0; u < 2; u++) {
        const p = bS + round(u * spb * 0.5); if (p >= N) break;
        const step = (b * 2 + u) % ARP.length, ha = pA * (u ? 0.12 : 0.08) * (0.4 + 0.6 * bE), hL = ms(36), [tL, tR] = pan(u ? 0.35 : -0.35);
        if (bE > 0.2) addPluck(arp, p, ms(135), mHz(root + ivs[ARP[step] % ivs.length] + (bE > 0.78 && u ? 12 : 0)), bE, (step % 2 ? 1 : -1) * (0.48 + 0.32 * bE), 0.15 * (0.35 + 0.65 * bE), rng);
        addNoise(prL, null, p, hL, 8800, 16500, 10, ha, rng, 0.5); addNoise(prR, null, p, hL, 9100, 16800, 10, ha, rng, 0.5);
        addNoise(prL, prR, p, ms(16), 3100, 7200, 4.5, pA * (u ? 0.26 : 0.18) * (0.35 + 0.65 * bE), rng, 0.25, tL, tR);
      }
    }
  }
  const [hpL, hpR] = svf2('hp', 170), [lpL, lpR] = svf2('lp', 900, 0.92), [scL, scR] = svf2('bell', 700, 0.56, -5), [snL, snR] = svf2('bell', 4300, 0.55, snapDb);
  const bLp = svf('lp', 220, 0.9), [aHpL, aHpR] = svf2('hp', 9000, SQRT1_2, 0, 9200), [aLpL, aLpR] = svf2('lp', 16500, SQRT1_2, 0, 16800), [pBpL, pBpR] = svf2('bp', 4600, 0.75, 0, 4800);
  const out = st(N), { l: oL, r: oR } = out, { l: pL0, r: pR0 } = pad, { l: aL0, r: aR0 } = arp;
  for (let i = 0, e = 0.2, lfo = 0.5; i < N; i++) {
    if ((i & 15) === 0) { const t = i / SR; e = evalArc(arc, t); lfo = 0.5 + 0.5 * sin(TAU * 0.21 * t); const c = vCut(cl01(e * 0.85 + 0.15 * lfo), 450, 8400); lpL.set(c); lpR.set(c); bLp.set(130 + 250 * e); }
    const pL = snL(scL(lpL(hpL(pL0[i])))), pR = snR(scR(lpR(hpR(pR0[i])))), pm = 0.5 * (pL + pR), ps = 0.5 * (pL - pR) * (0.65 + 0.55 * e), pe = 0.28 + 0.72 * e;
    const sL = (pm + ps) * pe + aL0[i], sR = (pm - ps) * pe + aR0[i]; pL0[i] = sL; pR0[i] = sR;
    const b = bLp(bass[i]) * (0.35 + 0.65 * e), n1 = rnd(rng), n2 = rnd(rng), aL = aLpL(aHpL(n1)), aR = aLpR(aHpR(n2));
    const shE = 0.088 * (0.18 + 0.82 * e * e) * (0.88 + 0.12 * lfo), aM = (aL + aR) * 0.24 * shE, aS = (aL - aR) * 0.48 * shE;
    oL[i] = sL * 0.6 + b * 0.6 + prL[i] * 0.96 + aM + aS + pBpL(n1) * shE * 0.82;
    oR[i] = sR * 0.6 + b * 0.6 + prR[i] * 0.96 + aM - aS + pBpR(n2) * shE * 0.82;
  }
  rev(pad, rt60, 36, 0.36); mixS(out, 0, pad, 0.19, N); adaa(oL, 0.45, 0.05); adaa(oR, 0.45, 0.05);
  return out;
}

function addRiser(bus: S2, s0: number, s1: number, gDb: number, stems: StemMap, ref: OptS, rng: Rng) {
  const { l, r } = bus, a = max(0, s0), n = min(l.length, s1) - a; if (n <= ms(60)) return;
  const gain = 0.44 * db(gDb), [lpL, lpR] = svf2('lp', 500, 1.25), [bpM, bpS] = svf2('bp', 950, 0.85), ph = f64(5), det = f64(5), pL = f64(5), pR = f64(5), n5 = sqrt(5);
  for (let v = 0; v < 5; v++) { const x = 0.5 * v - 1, [gl, gr] = pan(x * (v % 2 ? -1 : 1)); ph[v] = rng.nextFloat(); det[v] = cRat(x * 16); pL[v] = gl / n5; pR[v] = gr / n5; }
  const br = prepStem(stems, ref ?? S_BRUSH, n, 0), rB = br ? br.slice().reverse() : undefined, bO = rB ? n - rB.length : n;
  for (let i = 0, bHz = 250; i < n; i++) {
    const u = i / n, w = 1 - 0.82 * u;
    if ((i & 15) === 0) { bHz = 250 * pow(2, u); const fc = vCut(u, 520, 8800), wc = vCut(u, 1100, 9200); lpL.set(fc); lpR.set(fc); bpM.set(wc); bpS.set(wc); }
    let tL = 0, tR = 0;
    for (let v = 0; v < 5; v++) { const dt = cl((bHz * det[v]) / SR, 0, 0.45), s = saw(ph[v], dt); tL += s * pL[v]; tR += s * pR[v]; ph[v] += dt; if (ph[v] >= 1) ph[v] -= 1; }
    const fL = lpL(tL) * 0.65, fR = lpR(tR) * 0.65, tm = 0.5 * (fL + fR), ts = 0.5 * (fL - fR) * w, wm = bpM(rnd(rng)), ws = bpS(rnd(rng)) * w;
    const env = (0.16 + 0.84 * u * u) * win(i, n, ms(8), max(1, ms(1.5))) * gain;
    const bsL = rB && i >= bO ? rB[i - bO] * 0.44 : 0, bsR = rB && i >= bO + 31 ? rB[i - bO - 31] * 0.44 : bsL * 0.6;
    l[a + i] += (tm + ts + (wm + ws) * 0.46 + bsL) * env; r[a + i] += (tm - ts + (wm - ws) * 0.46 + bsR) * env;
  }
}

function addImpact(bus: S2, m: HitM, pal: Pal, stems: StemMap, rng: Rng) {
  const { l, r } = bus, st0 = f2s(m.frame), av = l.length - st0; if (av <= ms(25)) return;
  const gain = db(m.gainDb ?? 0), cents = cl(m.pitchCents ?? 0, -MAX_C, MAX_C), rat = cRat(cents), nSn = min(av, ms(18)), snap = f64(nSn);
  addNoise(snap, null, 0, nSn, 3200 * rat, 7800 * rat, 2.3, 1, rng, 0.2);
  let sm = 1e-9; for (let i = 0; i < nSn; i++) sm = max(sm, abs(snap[i])); for (let i = 0; i < nSn; i++) snap[i] *= 1.45 / sm;
  const nAir = min(av, ms(220)), air = st(nAir), nB = min(av, ms(220)), body = f64(nB), th = prepStem(stems, m.cueRef ?? S_THUMP, nB, cents), mPh = f64(4);
  addNoise(air.l, null, 0, nAir, 9800, 17000, 52, 0.52, rng, 14); addNoise(air.r, null, 0, nAir, 10100, 17200, 52, 0.52, rng, 14);
  const mf = [165, 310, 520, 810], md = [0.065, 0.048, 0.032, 0.022];
  for (let i = 0; i < nB; i++) {
    const t = i / SR; let msS = 0;
    for (let k = 0; k < 4; k++) { msS += sin(mPh[k]) * exp(-t / md[k]) * 0.14; mPh[k] += (TAU * mf[k] * rat) / SR; }
    body[i] = (msS + at0(th, i) * 0.54) * win(i, nB, ms(1.5), ms(18));
  }
  const nSub = min(av, ms(520)), sub = f64(nSub), vSub = prepStem(stems, S_SUB, nSub, cents);
  addDrop(sub, null, 0, nSub, 85 * rat, 31 * rat, 110, 210, 1, 4, 25);
  for (let i = 0; i < nSub; i++) sub[i] = vSub && i < vSub.length ? 0.55 * vSub[i] + 0.45 * sub[i] : sub[i] * 0.85;
  const bLen = min(av, ms(cl(m.bloomMs ?? 2400, 1500, 3500))), wet = st(bLen), bR = max(1, ms(42));
  for (let i = 0; i < bLen; i++) {
    const s = at0(snap, i), b = at0(body, i), sb = at0(sub, i), rr = min(1, i / bR), sw = rr * rr;
    const aM = i < nAir ? (air.l[i] + air.r[i]) * 0.14 : 0, aS = i < nAir ? (air.l[i] - air.r[i]) * 0.82 : 0, core = s + b * sw * 0.24 + sb * sw * 0.72 + aM;
    l[st0 + i] += (core + aS) * gain; r[st0 + i] += (core - aS) * gain;
    wet.l[i] = b * 0.2 + s * 0.24 + (aM + aS) * 0.95; wet.r[i] = b * 0.2 + s * 0.24 + (aM - aS) * 0.95;
  }
  rev(wet, pal[6], 35, 0.34); mixS(bus, st0, wet, gain * 0.34, bLen);
}

function mixExtras(doc: CinemaSequenceDoc, grid: Grid, music: S2, sup: S2, opts: CinemaSequencePcmOptions) {
  const { l: mL, r: mR } = music, N = mL.length, [spb, , bOff] = grid, { stems, soundfontStems: sfs } = opts, vOf = (v: number | undefined, d: number) => cl((v ?? d) / 127, 0.1, 1);
  let idx = 0, bi = 0;
  for (const tr of doc.audioStems ?? []) {
    const s0 = f2s(max(0, tr.startFrame ?? 0)), s1 = min(N, tr.endFrame !== undefined ? f2s(tr.endFrame + 1) : N), i0 = idx++;
    if (s1 <= s0) continue;
    const g = db(tr.gainDb ?? 0), [gL, gR] = pan(tr.pan ?? 0), rng = rngOf(doc.seed, `st:${tr.id}:${i0}`), ns = tr.notes, sf = tr.kind === 'soundfont_midi' ? sfs?.[tr.id] : undefined;
    if (sf) {
      const len = min(s1 - s0, sf.left.length, sf.right.length), fd = min(ms(15), max(1, len >> 3));
      for (let i = 0; i < len; i++) { const f = win(i, len, fd, fd) * g * 0.24; mL[s0 + i] += sf.left[i] * f; mR[s0 + i] += sf.right[i] * f; }
    } else if (tr.kind === 'soundfont_midi' || tr.kind === 'synth_score') {
      let k = 0;
      for (const nt of ns ?? []) {
        const at = max(s0, bOff + round(nt.startBeat * spb)), len = min(s1 - at, max(ms(40), round(nt.durationBeats * spb))), k0 = k++; if (len <= 0) continue;
        const vel = vOf(nt.velocity, 96), hz = mHz(nt.midi);
        if (hz < 90) { const tmp = f64(len); addBass(tmp, 0, len, hz, g * 0.26 * vel, rng); mixM(music, at, tmp, 1); }
        else addPluck(music, at, min(len, ms(200)), hz, vel, ((k0 % 3) - 1) * 0.45, g * 0.26 * vel, rng);
      }
    } else if (tr.kind === 'vault_foley') {
      for (let k = 0, list = ns?.length ? ns : [null]; k < list.length; k++) {
        const nt = list[k], at = nt ? bOff + round(nt.startBeat * spb) : s0; if (at < s0 || at >= s1) continue;
        const wav = prepStem(stems, tr.vaultAssetId ?? tr.id, s1 - at, ((k % 5) - 2) * 28);
        if (wav) { const v = g * vOf(nt?.velocity, 100) * 0.56; mixM(sup, at, wav, v * gL, v * gR); }
      }
    } else if (tr.kind === 'room_bed') {
      const len = s1 - s0, fMs = min(120, (len * 250) / SR);
      addNoise(mL, null, s0, len, 330, 11000, 1e9, g * 0.035, rng, fMs, 1, 1, fMs); addNoise(mR, null, s0, len, 330, 11000, 1e9, g * 0.035, rng, fMs, 1, 1, fMs);
    }
  }
  for (const b of doc.audioBridges ?? []) {
    const b0 = bi++, shot = doc.shots.find((s) => s.id === b.shotId); if (!shot) continue;
    const rng = rngOf(doc.seed, `br:${b.shotId}:${b.kind}:${b0}`), cut = f2s(b.kind === 'l_cut' ? shot.toFrame + 1 : shot.fromFrame), len = min(f2s(max(1, b.offsetFrames)), cut, N - cut);
    if (cut <= 0 || cut >= N || len <= 0) continue;
    const stem = prepStem(stems, b.stemRef, len, 0);
    if (b.kind === 'l_cut') {
      const t = st(len);
      for (let i = 0; i < len; i++) { const w = cosW(1 - i / len); t.l[i] = mL[cut - len + i] * w; t.r[i] = mR[cut - len + i] * w; }
      rev(t, 1.4, 12, 0.45, 0.75, 0.35);
      for (let i = 0; i < len; i++) { const v = at0(stem, i) * 0.25 * cosW(1 - i / len); mL[cut + i] += t.l[i] * 0.42 + v; mR[cut + i] += t.r[i] * 0.42 + v; }
    } else {
      const [lL, lR] = svf2('lp', 800, 0.85), dst = cut - len;
      for (let i = 0; i < len; i++) {
        const u = i / len, sw = cosW(u), br = rnd(rng) * 0.04, v = at0(stem, i) * 0.26 * sw;
        if ((i & 31) === 0) { const fc = vCut(u, 450, 5800); lL.set(fc); lR.set(fc); }
        mL[dst + i] += (lL(mL[cut + i] + br) * sw + v) * 0.48; mR[dst + i] += (lR(mR[cut + i] - br) * sw + v) * 0.48;
      }
    }
  }
}

function gateVac(l: Buf | F32, r: Buf | F32, vacs: readonly CinemaVacuumSpan[], rampMs: number) {
  const rm = ms(rampMs);
  for (const { startSample: s0, endSample: s1 } of vacs) {
    if (rm > 0) { const r0 = max(0, s0 - rm), sp = max(1, s0 - r0); for (let i = r0; i < s0; i++) { const g = (s0 - 1 - i) / sp; l[i] *= g; r[i] *= g; } }
    l.fill(0, s0, s1); r.fill(0, s0, s1);
  }
}

function extractEnv(left: F32, right: F32, N: number, grid: Grid): CinemaAudioSignalEnvelope {
  const mk = () => new Array<number>(N), subBass = mk(), transient = mk(), rms = mk(), beatPhase = mk(), [lp1, lp2] = svf2('lp', 115), [spb, , off] = grid;
  let mS = 0, mR = 0, mT = 0, pL = 0, pR = 0, pD = 0;
  for (let f = 0; f < N; f++) {
    let eA = 0, eS = 0, eD = 0;
    for (let i = f * SPF, e = i + SPF; i < e; i++) {
      const lv = left[i], rv = right[i], sub = lp2(lp1(0.5 * (lv + rv))), dl = lv - pL, dr = rv - pR;
      eA += lv * lv + rv * rv; eS += sub * sub; eD += dl * dl + dr * dr; pL = lv; pR = rv;
    }
    const r = sqrt(eA / (2 * SPF)), s = sqrt(eS / SPF), d = sqrt(eD / SPF), on = eA > 0 ? max(0, d - 1.2 * pD) : 0;
    rms[f] = r; subBass[f] = s; transient[f] = on; mR = max(mR, r); mS = max(mS, s); mT = max(mT, on); pD = d;
  }
  for (let f = 0; f < N; f++) {
    subBass[f] = mS ? cl01(subBass[f] / mS) : 0; rms[f] = mR ? cl01(rms[f] / mR) : 0; transient[f] = mT ? cl01(sqrt(transient[f] / mT)) : 0;
    const raw = ((f * SPF - off) / spb) % 1; beatPhase[f] = cl01(raw < 0 ? raw + 1 : raw);
  }
  return { fps: FPS, totalFrames: N, subBass, transient, rms, beatPhase };
}

/** Compile a `CinemaSequenceDoc` into zero-drift 48 kHz/24-bit stereo PCM, WAV, SHA-256 & 60 fps envelopes. */
export function compileCinemaSequencePcm(doc: CinemaSequenceDoc, opts: CinemaSequencePcmOptions = {}): CinemaSequencePcmResult {
  const { soundBrief: sb, beatGrid: bg, hitMarkers: hm, seed } = doc, { stems, overrideBed: bed } = opts;
  const nF = max(1, round(doc.durationFrames)), N = nF * SPF, dur = nF / FPS, cF = bg.climaxDropFrame, climax = cl(cF, 0, nF - 1) / FPS;
  const palId = palOf(sb.sonicCartridgeId), pal = PALS[palId], isRave = pal[10] === true || sb.gate9Profile === 'electronic_rave';
  const tgt = opts.targetLufs ?? -14, ceil = opts.ceilingDbTp ?? -1, grid: Grid = [(60 * SR) / cl(Number.isFinite(bg.bpm) ? bg.bpm : 120, 40, 240), max(1, round(bg.timeSigNumerator ?? 4)), f2s(max(0, round(bg.offsetFrames ?? 0)))];
  const inR = (f: number) => f >= 0 && f < nF, durS = (m: HitM, dMs: number) => (m.durationFrames ? f2s(m.durationFrames) : ms(dMs)), isHit = (k: string) => k === 'hero_impact' || k === 'drop';
  const impacts = hm.filter((m) => isHit(m.kind) && inR(m.frame));
  if (!impacts.some((m) => abs(m.frame - cF) <= 2) && inR(cF)) impacts.push({ id: 'auto_climax', frame: cF, kind: 'hero_impact', vacuumMs: pal[5], riserMs: pal[4], communicates: sb.emotionalArc });
  impacts.sort((a, b) => a.frame - b.frame);
  const vacs: CinemaVacuumSpan[] = [], linked = new Set<number>(), vSpan = (x: number) => ms(cl(x, 66, 194)), pv = (startSample: number, endSample: number) => vacs.push({ startSample, endSample, hitSample: endSample });
  for (const m of hm) {
    if (m.kind !== 'silence_vacuum') continue;
    const hit = impacts.find((h) => h.frame >= m.frame && h.frame - m.frame <= 15);
    const sp = vSpan(m.vacuumMs ?? (((hit && hit.frame > m.frame ? hit.frame - m.frame : m.durationFrames ?? 0) * 1000) / FPS || pal[5]));
    const hs = hit ? f2s(hit.frame) : min(N, f2s(m.frame) + sp);
    pv(hit ? max(0, hs - sp) : f2s(m.frame), hs); if (hit) linked.add(hit.frame);
  }
  for (let lastH = -ms(5000), i = 0; i < impacts.length; i++) {
    const h = impacts[i], hs = f2s(h.frame); if (linked.has(h.frame)) { lastH = hs; continue; }
    if ((h.vacuumMs !== undefined || (!isRave && (abs(h.frame - cF) <= 2 || hs - lastH >= ms(5000)))) && hs > ms(120)) {
      const s0 = max(0, hs - vSpan(h.vacuumMs ?? pal[5])); if (s0 > lastH + ms(500)) { pv(s0, hs); lastH = hs; }
    }
  }
  vacs.sort((a, b) => a.startSample - b.startSample);
  const cVac = vacs.find((v) => abs(v.hitSample - f2s(cF)) <= SPF * 2), rEnd = max(0.5, climax - (cVac ? (cVac.endSample - cVac.startSample) / SR : pal[5] / 1000));
  const rStart = max(0.2, rEnd - pal[4] / 1000), h0 = max(dur * 0.36, rStart - cl(dur * 0.09, 0.9, 5.2)), a1 = min(h0 * 0.52, dur * 0.28), outT = climax + (dur - climax) * 0.62, lo = isRave ? 0.38 : 0.17, hush = isRave ? 0.34 : 0.16;
  const arc: Arc = [
    [0, lo], [a1 * 0.5, lo + 0.04], [a1, lo + 0.09], [a1 + (h0 - a1) * 0.35, isRave ? 0.56 : 0.34], [h0 - 0.3, isRave ? 0.78 : 0.64],
    [h0, hush], [rStart, hush + 0.04], [rEnd, 0.78], [climax, 0.94], [min(dur, climax + 0.35), 1], [outT, 0.96], [max(outT + 0.2, dur - 0.35), lo + 0.03], [dur, 0],
  ];
  const music = bed ? st(N) : synthScore(grid, pal, N, arc, stems, rngOf(seed, `sc:${doc.id}:${palId}`)), sup = st(N), hero = st(N), rEnds: number[] = [];
  if (bed) { music.l.set(bed.left.subarray(0, min(N, bed.left.length))); music.r.set(bed.right.subarray(0, min(N, bed.right.length))); }
  mixExtras(doc, grid, music, sup, opts);
  for (const m of hm) {
    if (!inR(m.frame) || m.kind === 'silence_vacuum' || isHit(m.kind)) continue;
    const at = f2s(m.frame);
    if (m.kind === 'riser') {
      const nv = vacs.find((v) => v.startSample > at), s1 = nv && nv.startSample - at <= ms(2400) ? nv.startSample : min(N, at + (m.riserMs ? ms(m.riserMs) : durS(m, pal[4])));
      addRiser(hero, at, s1, m.gainDb ?? 0, stems, m.cueRef, rngOf(seed, `r:${m.id}`)); rEnds.push(s1);
    } else {
      const dL = min(N - at, durS(m, 180)), g = 0.52 * db(m.gainDb ?? 0), [gL, gR] = pan(m.pan ?? 0), rng = rngOf(seed, `s:${m.id}`), c = cl(m.pitchCents ?? 0, -MAX_C, MAX_C), rat = cRat(c);
      const stem = prepStem(stems, m.cueRef ?? CUE_DEF[m.kind] ?? 'audio.foley.pen_scratch', dL, c);
      if (stem) mixM(sup, at, stem, g * 0.7 * gL, g * 0.7 * gR);
      addNoise(sup.l, sup.r, at, min(dL, ms(18)), 2900 * rat, 8000 * rat, 5.2, g * 0.62, rng, 0.35, gL, gR);
      addDrop(sup.l, sup.r, at, min(dL, ms(95)), (CUE_F0[m.kind] ?? 108) * rat, 42 * rat, 20, 32, g * 0.34);
    }
  }
  for (let vi = 0; vi < vacs.length; vi++) {
    const { startSample: s0, hitSample: hs } = vacs[vi]; if (rEnds.some((e) => abs(e - s0) <= ms(120))) continue;
    const hit = impacts.find((h) => f2s(h.frame) === hs);
    addRiser(hero, max(0, s0 - ms(cl(hit?.riserMs ?? pal[4], 600, 1800))), s0, 0, stems, undefined, rngOf(seed, `ar:${vi}`));
  }
  for (const m of impacts) addImpact(hero, m, pal, stems, rngOf(seed, `i:${m.id}`));
  const duck = f64(N).fill(1), dW = ms(45), hW = ms(200), rW = ms(150), fOut = min(ms(280), max(1, N >> 3)), fIn = min(ms(20), max(1, N >> 4));
  for (const h of impacts) {
    const hs = f2s(h.frame), end = min(N, hs + hW + rW * 4);
    for (let i = hs; i < end; i++) { const k = i - hs, r = k / dW, g = k < dW ? 0.06 + 0.36 * r * r : k < hW ? 0.42 : 1 - 0.58 * exp(-(k - hW) / rW); if (g < duck[i]) duck[i] = g; }
  }
  for (let i = 0; i < N; i++) { const f = win(i, N, fIn, fOut), d = duck[i]; music.l[i] = ((music.l[i] + sup.l[i]) * d + hero.l[i]) * f; music.r[i] = ((music.r[i] + sup.r[i]) * d + hero.r[i]) * f; }
  gateVac(music.l, music.r, vacs, 1.5);
  const mOut = masterChainV2(music, { sampleRate: SR, targetLufs: tgt, ceilingDbtp: ceil, monoBelowHz: 120, releaseMs: 55, seed });
  let left: F32 = new Float32Array(mOut.l), right: F32 = new Float32Array(mOut.r); gateVac(left, right, vacs, 1.5);
  let tp = measureTruePeakDbtpV2(left, right);
  if (tp > ceil) { const rl = truePeakLimitV2(left, right, ceil, SR, 55); left = rl.left; right = rl.right; gateVac(left, right, vacs, 0); tp = measureTruePeakDbtpV2(left, right); }
  const loud = measureLoudnessV2(left, right, SR);
  return {
    sampleRate: SR, durationFrames: nF, totalSamples: N, left, right,
    wav24: encodeWav24Stereo(left, right, SR), pcmSha256: hashCanonicalPcm24(left, right, SR),
    integratedLufs: r2(loud.lufsI), truePeakDbTp: r2(tp), lraLu: r2(loud.lraLu), spread400Db: r2(loud.spread400Db),
    envelopes: extractEnv(left, right, nF, grid), vacuumSpans: vacs, ai_generated_samples: 0,
  };
}
