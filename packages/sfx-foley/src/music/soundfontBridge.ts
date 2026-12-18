/**
 * Deterministic FluidSynth (`FluidR3_GM.sf2`) & `sfizz_render` Acoustic SoundFont Bridge (`soundfontBridge.ts`).
 *
 * Node-only module (`@sakugra/sfx-foley/soundfont`) enabling real multi-sampled acoustic
 * piano, violin, cello, and orchestral stems to render cleanly alongside Sakugra's Float64 DSP
 * (`ai_generated_samples: 0`, `diffusion_weights_loaded: false`).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { sha256Hex } from '@sakugra/contracts';

export interface SoundfontNoteEvent {
  readonly midi: number;
  readonly startSec: number;
  readonly durationSec: number;
  readonly velocity?: number;
  readonly channel?: number;
}

export interface SoundfontProbeResult {
  readonly fluidsynth: string | null;
  readonly sfizzRender: string | null;
  readonly defaultSf2: string | null;
  readonly available: boolean;
}

export interface RenderSoundfontOptions {
  readonly notes: readonly SoundfontNoteEvent[];
  readonly outWavPath: string;
  readonly outMidiPath?: string;
  readonly program?: number;
  readonly bpm?: number;
  readonly sampleRate?: number;
  readonly gain?: number;
  readonly sf2Path?: string;
  readonly sfzPath?: string;
}

export interface RenderSoundfontResult {
  readonly ok: boolean;
  readonly engine: 'fluidsynth' | 'sfizz_render' | 'unavailable';
  readonly wavPath: string;
  readonly midiPath: string;
  readonly bytes: number;
  readonly wavSha256: string | null;
  readonly error: string | null;
  readonly zero_ai_attestation: {
    readonly ai_generated_samples: 0;
    readonly diffusion_weights_loaded: false;
  };
}

const DEFAULT_SF2_CANDIDATES = [
  '/usr/share/soundfonts/FluidR3_GM.sf2',
  '/usr/share/sounds/sf2/FluidR3_GM.sf2',
  '/usr/share/soundfonts/default.sf2',
  '/usr/share/sounds/sf2/TimGM6mb.sf2',
] as const;

function findExecutable(name: string): string | null {
  const cmd = process.platform === 'win32' ? 'where' : 'which';
  const r = spawnSync(cmd, [name], { encoding: 'utf8', timeout: 3000, windowsHide: true });
  const first = (r.stdout || '').trim().split(/\r?\n/)[0]?.trim();
  return r.status === 0 && first && existsSync(first) ? first : null;
}

/** Probe installed deterministic SoundFont/SFZ engines and default SoundFont bank. */
export function probeSoundfontRenderers(): SoundfontProbeResult {
  const fluidsynth = findExecutable('fluidsynth');
  const sfizzRender = findExecutable('sfizz_render') ?? findExecutable('sfizz-render');
  const envSf2 = process.env.SAKUGRA_SF2_PATH;
  const defaultSf2 =
    (envSf2 && existsSync(envSf2) ? envSf2 : null) ??
    DEFAULT_SF2_CANDIDATES.find((p) => existsSync(p)) ??
    null;
  return {
    fluidsynth,
    sfizzRender,
    defaultSf2,
    available: Boolean((fluidsynth && defaultSf2) || sfizzRender),
  };
}

function writeVarLen(value: number): number[] {
  let v = Math.max(0, Math.round(value));
  const bytes = [v & 0x7f];
  v >>= 7;
  while (v > 0) {
    bytes.unshift((v & 0x7f) | 0x80);
    v >>= 7;
  }
  return bytes;
}

/** Encode deterministic Standard MIDI File Type-0 bytes from note events. */
export function encodeSmfType0(
  notes: readonly SoundfontNoteEvent[],
  opts: { readonly bpm?: number; readonly program?: number; readonly ppq?: number } = {},
): Uint8Array {
  const bpm = Math.max(30, Math.min(240, opts.bpm ?? 120));
  const ppq = Math.max(96, Math.round(opts.ppq ?? 480));
  const program = Math.max(0, Math.min(127, Math.round(opts.program ?? 0)));
  const usPerBeat = Math.round(60_000_000 / bpm);
  const ticksPerSec = (ppq * bpm) / 60;

  interface Ev { tick: number; order: number; data: number[] }
  const events: Ev[] = [
    { tick: 0, order: 0, data: [0xff, 0x51, 0x03, (usPerBeat >> 16) & 0xff, (usPerBeat >> 8) & 0xff, usPerBeat & 0xff] },
    { tick: 0, order: 1, data: [0xc0, program] },
  ];
  for (const n of notes) {
    const ch = Math.max(0, Math.min(15, Math.round(n.channel ?? 0)));
    const key = Math.max(0, Math.min(127, Math.round(n.midi)));
    const vel = Math.max(1, Math.min(127, Math.round(n.velocity ?? 92)));
    const t0 = Math.max(0, Math.round(n.startSec * ticksPerSec));
    const t1 = Math.max(t0 + 1, Math.round((n.startSec + Math.max(0.02, n.durationSec)) * ticksPerSec));
    events.push({ tick: t0, order: 3, data: [0x90 | ch, key, vel] });
    events.push({ tick: t1, order: 2, data: [0x80 | ch, key, 0] });
  }
  events.sort((a, b) => a.tick - b.tick || a.order - b.order);

  const track: number[] = [];
  let prevTick = 0;
  for (const ev of events) {
    track.push(...writeVarLen(ev.tick - prevTick), ...ev.data);
    prevTick = ev.tick;
  }
  track.push(0x00, 0xff, 0x2f, 0x00);

  const header = [
    0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, (ppq >> 8) & 0xff, ppq & 0xff,
    0x4d, 0x54, 0x72, 0x6b,
    (track.length >>> 24) & 0xff,
    (track.length >>> 16) & 0xff,
    (track.length >>> 8) & 0xff,
    track.length & 0xff,
  ];
  return new Uint8Array([...header, ...track]);
}

/** Render deterministic 48 kHz WAV via FluidSynth (`FluidR3_GM.sf2`) or `sfizz_render` (SFZ). */
export function renderMidiViaSoundfont(opts: RenderSoundfontOptions): RenderSoundfontResult {
  const wavPath = resolve(opts.outWavPath);
  const midiPath = resolve(opts.outMidiPath ?? wavPath.replace(/\.wav$/i, '.mid'));
  const probe = probeSoundfontRenderers();
  const zeroAi = { ai_generated_samples: 0 as const, diffusion_weights_loaded: false as const };
  mkdirSync(dirname(wavPath), { recursive: true });
  mkdirSync(dirname(midiPath), { recursive: true });
  writeFileSync(midiPath, encodeSmfType0(opts.notes, { bpm: opts.bpm, program: opts.program }));

  const sr = Math.max(22050, Math.round(opts.sampleRate ?? 48000));
  if (opts.sfzPath && existsSync(opts.sfzPath) && probe.sfizzRender) {
    const run = spawnSync(
      probe.sfizzRender,
      ['--sfz', resolve(opts.sfzPath), '--midi', midiPath, '--wav', wavPath, '--samplerate', String(sr)],
      { encoding: 'utf8', timeout: 60_000, windowsHide: true },
    );
    if (!run.error && run.status === 0 && existsSync(wavPath)) {
      const bytes = statSync(wavPath).size;
      return { ok: true, engine: 'sfizz_render', wavPath, midiPath, bytes, wavSha256: sha256Hex(readFileSync(wavPath)), error: null, zero_ai_attestation: zeroAi };
    }
    return { ok: false, engine: 'sfizz_render', wavPath, midiPath, bytes: 0, wavSha256: null, error: run.error?.message ?? run.stderr, zero_ai_attestation: zeroAi };
  }

  const sf2 = opts.sf2Path ?? probe.defaultSf2;
  if (!probe.fluidsynth || !sf2 || !existsSync(sf2)) {
    return {
      ok: false,
      engine: 'unavailable',
      wavPath,
      midiPath,
      bytes: 0,
      wavSha256: null,
      error: 'FluidSynth or SoundFont (.sf2) not found on host',
      zero_ai_attestation: zeroAi,
    };
  }
  const gain = Math.max(0.1, Math.min(2.0, opts.gain ?? 0.95));
  const run = spawnSync(
    probe.fluidsynth,
    ['-ni', '-R', '0', '-C', '0', '-g', String(gain), '-r', String(sr), '-O', 's24', '-F', wavPath, sf2, midiPath],
    { encoding: 'utf8', timeout: 60_000, windowsHide: true },
  );
  if (run.error || run.status !== 0 || !existsSync(wavPath)) {
    return { ok: false, engine: 'fluidsynth', wavPath, midiPath, bytes: 0, wavSha256: null, error: run.error?.message ?? (run.stderr || `exit ${run.status}`), zero_ai_attestation: zeroAi };
  }
  const bytes = statSync(wavPath).size;
  return { ok: true, engine: 'fluidsynth', wavPath, midiPath, bytes, wavSha256: sha256Hex(readFileSync(wavPath)), error: null, zero_ai_attestation: zeroAi };
}
