/**
 * Deterministic browser-clean AudioWorklet live preview generator (`audioWorkletPreview.ts`).
 *
 * Strictly off the canonical mastering path:
 * "NON-CANONICAL LIVE PREVIEW ONLY — canonical masters render offline in 48 kHz Float64".
 *
 * Emits a self-contained ES module AudioWorkletProcessor source string with zero external
 * URLs, phase-accumulator oscillators, coupled 2-pole modal resonators, and one-pole
 * parameter smoothing, plus a compact sample-stamped preview schedule builder from `Score`.
 */
import { clamp, pow, type Sample, type Score, type Track } from '@sakugra/contracts';
import { expandScorePatterns } from './compile/expandPatterns.ts';

export const AUDIO_WORKLET_PREVIEW_DISCLAIMER =
  'NON-CANONICAL LIVE PREVIEW ONLY — canonical masters render offline in 48 kHz Float64' as const;

export const AUDIO_WORKLET_PROCESSOR_NAME = 'sakugra-preview-processor' as const;

export type PreviewVoiceMode = 'osc' | 'modal' | 'perc';

export interface PreviewNoteEvent {
  readonly id: string;
  readonly trackId: string;
  readonly sample: Sample;
  readonly durSamples: Sample;
  readonly freqHz: number;
  readonly midiCents: number;
  readonly velocity: number;
  readonly mode: PreviewVoiceMode;
  readonly pan: number;
  readonly gain: number;
}

export type PreviewWorkletMessage =
  | { readonly type: 'note'; readonly event: Omit<PreviewNoteEvent, 'id' | 'trackId' | 'sample'> & { readonly id?: string } }
  | { readonly type: 'schedule'; readonly events: readonly PreviewNoteEvent[] }
  | { readonly type: 'transport'; readonly playing: boolean; readonly sample?: Sample }
  | { readonly type: 'gain'; readonly gain: number }
  | { readonly type: 'clear' };

export interface PreviewWorkletControllerContract {
  readonly processorName: typeof AUDIO_WORKLET_PROCESSOR_NAME;
  readonly disclaimer: typeof AUDIO_WORKLET_PREVIEW_DISCLAIMER;
  readonly canonical: false;
  postMessage(message: PreviewWorkletMessage): void;
}

function voiceModeForTrack(track: Track): PreviewVoiceMode {
  if (
    track.role === 'perc' ||
    track.bus === 'drums' ||
    track.mixRole === 'kick' ||
    track.mixRole === 'snare' ||
    track.mixRole === 'hats'
  ) {
    return 'perc';
  }
  const inst = track.instrument;
  if (
    inst.includes('modal') ||
    inst.includes('prop') ||
    inst.includes('bell') ||
    inst.includes('ring') ||
    inst.includes('plate')
  ) {
    return 'modal';
  }
  return 'osc';
}

function previewPanForTrack(track: Track, trackIndex: number): number {
  if (track.bus === 'bass' || track.mixRole === 'kick' || track.mixRole === 'bass') {
    return 0;
  }
  const slot = (trackIndex % 4) - 1.5;
  return clamp(slot * 0.18, -0.5, 0.5);
}

/**
 * Convert a frozen integer `Score` into compact sample-stamped events for live worklet preview.
 */
export function createPreviewNoteSchedule(score: Score): readonly PreviewNoteEvent[] {
  const expanded = expandScorePatterns(score);
  const events: PreviewNoteEvent[] = [];

  for (let t = 0; t < score.song.tracks.length; t++) {
    const track = score.song.tracks[t];
    const mode = voiceModeForTrack(track);
    const pan = previewPanForTrack(track, t);
    const trackGain = clamp(pow(10, track.gainCdB / 2000) * 0.22, 0.02, 0.45);
    const notes = expanded[t] ?? [];

    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      const freqHz = clamp(440 * pow(2, (n.midiCents - 6900) / 1200), 24, 14_000);
      events.push({
        id: n.id,
        trackId: track.id,
        sample: n.startSample,
        durSamples: Math.max(128, n.endSample - n.startSample),
        freqHz,
        midiCents: n.midiCents,
        velocity: clamp(Math.round(n.velocity), 1, 127),
        mode,
        pan,
        gain: trackGain,
      });
    }
  }

  events.sort((a, b) => {
    if (a.sample !== b.sample) return a.sample - b.sample;
    if (a.trackId !== b.trackId) return a.trackId < b.trackId ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  return events;
}

/**
 * Build a self-contained, browser-clean ES module source string defining
 * `SakugraPreviewProcessor extends AudioWorkletProcessor`.
 *
 * Contains zero external URLs and strictly declares itself non-canonical preview only.
 */
export function buildSakugraPreviewWorkletSource(): string {
  return [
    `// ${AUDIO_WORKLET_PREVIEW_DISCLAIMER}`,
    '// Self-contained deterministic preview DSP: phase-accumulator osc + 2-pole coupled modal bank + one-pole smoothing.',
    'const SAKUGRA_PREVIEW_DISCLAIMER = ' + JSON.stringify(AUDIO_WORKLET_PREVIEW_DISCLAIMER) + ';',
    'const PI = 3.141592653589793;',
    'const TAU = 6.283185307179586;',
    'const HALF_PI = 1.5707963267948966;',
    'const INV_HALF_PI = 0.6366197723675814;',
    'const MAX_VOICES = 24;',
    '',
    'function detClamp(x, lo, hi) {',
    '  return x < lo ? lo : x > hi ? hi : x;',
    '}',
    '',
    'function detSinCore(x) {',
    '  const z = x * x;',
    '  return x * (1 + z * (-0.16666666666666324 + z * (0.008333333333224895 + z * (-0.0001984126982985795 + z * 0.0000027557313707070068))));',
    '}',
    '',
    'function detCosCore(x) {',
    '  const z = x * x;',
    '  return 1 - 0.5 * z + z * z * (0.04166666666666602 + z * (-0.001388888888887411 + z * (0.00002480158728947673 - z * 0.00000027557314351390663)));',
    '}',
    '',
    'function detSin(x) {',
    '  const n = Math.floor(x * INV_HALF_PI + 0.5);',
    '  const r = x - n * HALF_PI;',
    '  const q = ((n % 4) + 4) % 4;',
    '  return q === 0 ? detSinCore(r) : q === 1 ? detCosCore(r) : q === 2 ? -detSinCore(r) : -detCosCore(r);',
    '}',
    '',
    'function detCos(x) {',
    '  const n = Math.floor(x * INV_HALF_PI + 0.5);',
    '  const r = x - n * HALF_PI;',
    '  const q = ((n % 4) + 4) % 4;',
    '  return q === 0 ? detCosCore(r) : q === 1 ? -detSinCore(r) : q === 2 ? -detCosCore(r) : detSinCore(r);',
    '}',
    '',
    'function detExpNeg(x) {',
    '  // Accurate Pade-style decay approximation for x >= 0 (exp(-x))',
    '  const a = detClamp(x, 0, 40);',
    '  if (a === 0) return 1;',
    '  const s = a * 0.125;',
    '  let t = 1 / (1 + s + 0.5 * s * s + 0.16666666666666666 * s * s * s + 0.041666666666666664 * s * s * s * s);',
    '  t = t * t;',
    '  t = t * t;',
    '  t = t * t;',
    '  return t;',
    '}',
    '',
    'class SakugraPreviewProcessor extends AudioWorkletProcessor {',
    '  constructor() {',
    '    super();',
    '    this.disclaimer = SAKUGRA_PREVIEW_DISCLAIMER;',
    '    this.sr = typeof sampleRate === "number" && sampleRate > 0 ? sampleRate : 48000;',
    '    this.voices = [];',
    '    this.queue = [];',
    '    this.queueIdx = 0;',
    '    this.sampleCursor = 0;',
    '    this.playing = true;',
    '    this.masterGainTarget = 0.72;',
    '    this.masterGainSmoothed = 0.72;',
    '    this.masterSmoothAlpha = 1 - detExpNeg(1 / (0.015 * this.sr));',
    '    this.rngState = 0x6d2b79f5;',
    '    if (this.port) {',
    '      this.port.onmessage = (ev) => this._onMessage(ev && ev.data ? ev.data : ev);',
    '    }',
    '  }',
    '',
    '  _nextNoise() {',
    '    let x = this.rngState | 0;',
    '    x ^= x << 13;',
    '    x ^= x >>> 17;',
    '    x ^= x << 5;',
    '    this.rngState = x >>> 0;',
    '    return ((this.rngState & 0xffff) / 32768) - 1;',
    '  }',
    '',
    '  _onMessage(msg) {',
    '    if (!msg || typeof msg !== "object") return;',
    '    if (msg.type === "clear") {',
    '      this.voices = [];',
    '      this.queue = [];',
    '      this.queueIdx = 0;',
    '      this.sampleCursor = 0;',
    '      return;',
    '    }',
    '    if (msg.type === "gain" && typeof msg.gain === "number") {',
    '      this.masterGainTarget = detClamp(msg.gain, 0, 1);',
    '      return;',
    '    }',
    '    if (msg.type === "transport") {',
    '      if (typeof msg.playing === "boolean") this.playing = msg.playing;',
    '      if (typeof msg.sample === "number" && msg.sample >= 0) {',
    '        this.sampleCursor = Math.floor(msg.sample);',
    '        let idx = 0;',
    '        while (idx < this.queue.length && this.queue[idx].sample < this.sampleCursor) idx++;',
    '        this.queueIdx = idx;',
    '      }',
    '      return;',
    '    }',
    '    if (msg.type === "schedule" && Array.isArray(msg.events)) {',
    '      this.queue = msg.events.slice();',
    '      this.queueIdx = 0;',
    '      this.sampleCursor = 0;',
    '      this.playing = true;',
    '      return;',
    '    }',
    '    if (msg.type === "note") {',
    '      const ev = msg.event || msg;',
    '      this._spawnVoice(ev);',
    '    }',
    '  }',
    '',
    '  _spawnVoice(ev) {',
    '    const sr = this.sr;',
    '    const freqHz = detClamp(typeof ev.freqHz === "number" ? ev.freqHz : 220, 24, sr * 0.42);',
    '    const vel01 = detClamp(typeof ev.velocity === "number" ? ev.velocity : 96, 1, 127) / 127;',
    '    const durSamples = Math.max(128, Math.floor(typeof ev.durSamples === "number" ? ev.durSamples : sr * 0.35));',
    '    const mode = ev.mode === "modal" || ev.mode === "perc" ? ev.mode : "osc";',
    '    const pan = detClamp(typeof ev.pan === "number" ? ev.pan : 0, -1, 1);',
    '    const gain = detClamp(typeof ev.gain === "number" ? ev.gain : 0.25, 0.01, 0.8) * vel01;',
    '    const angle = (pan + 1) * 0.25 * PI;',
    '    const gL = detCos(angle);',
    '    const gR = detSin(angle);',
    '',
    '    const ratios = mode === "modal" ? [1, 2.76, 5.4] : [1, 1.5, 2];',
    '    const c = [0, 0, 0];',
    '    const s = [0, 0, 0];',
    '    const x = [0, 0, 0];',
    '    const y = [0, 0, 0];',
    '    const amps = [0.62, 0.26, 0.12];',
    '    for (let m = 0; m < 3; m++) {',
    '      const f = detClamp(freqHz * ratios[m], 28, sr * 0.44);',
    '      const tau = mode === "modal" ? (0.85 / (m + 1)) : 0.14;',
    '      const rad = detExpNeg(1 / (tau * sr));',
    '      const w = (TAU * f) / sr;',
    '      c[m] = rad * detCos(w);',
    '      s[m] = rad * detSin(w);',
    '      if (mode === "modal") x[m] = amps[m];',
    '    }',
    '',
    '    const voice = {',
    '      mode,',
    '      freqHz,',
    '      phase: 0,',
    '      lp: 0,',
    '      lpAlpha: 1 - detExpNeg((TAU * detClamp(freqHz * (3 + 4 * vel01), 350, 9000)) / sr),',
    '      env: 0,',
    '      atkAlpha: 1 - detExpNeg(1 / (0.004 * sr)),',
    '      relAlpha: 1 - detExpNeg(1 / ((mode === "perc" ? 0.045 : 0.09) * sr)),',
    '      age: 0,',
    '      durSamples,',
    '      maxSamples: durSamples + Math.round((mode === "modal" ? 0.9 : 0.35) * sr),',
    '      gain,',
    '      gL,',
    '      gR,',
    '      c,',
    '      s,',
    '      x,',
    '      y,',
    '    };',
    '',
    '    if (this.voices.length >= MAX_VOICES) {',
    '      this.voices.shift();',
    '    }',
    '    this.voices.push(voice);',
    '  }',
    '',
    '  process(_inputs, outputs) {',
    '    const outBus = outputs && outputs[0];',
    '    if (!outBus || outBus.length === 0) return true;',
    '    const outL = outBus[0];',
    '    const outR = outBus.length > 1 ? outBus[1] : null;',
    '    const frames = outL.length;',
    '    const sr = this.sr;',
    '',
    '    for (let i = 0; i < frames; i++) {',
    '      if (this.playing) {',
    '        while (this.queueIdx < this.queue.length && this.queue[this.queueIdx].sample <= this.sampleCursor) {',
    '          this._spawnVoice(this.queue[this.queueIdx]);',
    '          this.queueIdx++;',
    '        }',
    '        this.sampleCursor++;',
    '      }',
    '',
    '      this.masterGainSmoothed += (this.masterGainTarget - this.masterGainSmoothed) * this.masterSmoothAlpha;',
    '      let accL = 0;',
    '      let accR = 0;',
    '',
    '      for (let v = this.voices.length - 1; v >= 0; v--) {',
    '        const voice = this.voices[v];',
    '        const releasing = voice.age >= voice.durSamples;',
    '        const envTarget = releasing ? 0 : 1;',
    '        const envAlpha = releasing ? voice.relAlpha : voice.atkAlpha;',
    '        voice.env += (envTarget - voice.env) * envAlpha;',
    '',
    '        let sample = 0;',
    '        if (voice.mode === "modal") {',
    '          let sum = 0;',
    '          for (let m = 0; m < 3; m++) {',
    '            const xm = voice.x[m];',
    '            const ym = voice.y[m];',
    '            const nx = voice.c[m] * xm - voice.s[m] * ym;',
    '            const ny = voice.s[m] * xm + voice.c[m] * ym;',
    '            voice.x[m] = nx;',
    '            voice.y[m] = ny;',
    '            sum += ny;',
    '          }',
    '          sample = sum;',
    '        } else if (voice.mode === "perc") {',
    '          const drop = 1 + 2.2 * detExpNeg(voice.age / (0.018 * sr));',
    '          voice.phase += (voice.freqHz * drop) / sr;',
    '          if (voice.phase >= 1) voice.phase -= 1;',
    '          const body = detSin(TAU * voice.phase);',
    '          const snap = this._nextNoise() * detExpNeg(voice.age / (0.012 * sr));',
    '          sample = (body * 0.65 + snap * 0.35) * voice.env;',
    '        } else {',
    '          voice.phase += voice.freqHz / sr;',
    '          if (voice.phase >= 1) voice.phase -= 1;',
    '          const saw = 2 * voice.phase - 1;',
    '          const sine = detSin(TAU * voice.phase);',
    '          const raw = saw * 0.42 + sine * 0.58;',
    '          voice.lp += (raw - voice.lp) * voice.lpAlpha;',
    '          sample = voice.lp * voice.env;',
    '        }',
    '',
    '        const scaled = sample * voice.gain;',
    '        accL += scaled * voice.gL;',
    '        accR += scaled * voice.gR;',
    '        voice.age++;',
    '',
    '        if (voice.age >= voice.maxSamples || (releasing && voice.env < 0.0005 && voice.mode !== "modal")) {',
    '          this.voices.splice(v, 1);',
    '        }',
    '      }',
    '',
    '      const sL = detClamp(accL * this.masterGainSmoothed, -0.98, 0.98);',
    '      const sR = detClamp(accR * this.masterGainSmoothed, -0.98, 0.98);',
    '      outL[i] = outR ? sL : 0.5 * (sL + sR);',
    '      if (outR) outR[i] = sR;',
    '    }',
    '    return true;',
    '  }',
    '}',
    '',
    'if (typeof registerProcessor === "function") {',
    `  registerProcessor(${JSON.stringify(AUDIO_WORKLET_PROCESSOR_NAME)}, SakugraPreviewProcessor);`,
    '}',
    '',
  ].join('\n');
}
