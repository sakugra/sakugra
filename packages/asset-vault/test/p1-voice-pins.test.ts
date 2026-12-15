/**
 * Pre-change byte pins for the four P1 voices (Sakugra Music plan, Phase 0 step P0.1).
 *
 * SHA-256 over the raw Float32 PCM bytes (left bytes, then right bytes) of one fixed call per voice on a fresh 4 s
 * bus. The music engine wraps these voices as instruments later; these pins prove the wrapping never moves a sample.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { feltPiano, glassBell, glassPad, heartbeat, stereoBus, type StereoBus } from '../src/p1/voices.ts';

function busSha256(b: StereoBus): string {
  const h = createHash('sha256');
  h.update(new Uint8Array(b.l.buffer, b.l.byteOffset, b.l.byteLength));
  h.update(new Uint8Array(b.r.buffer, b.r.byteOffset, b.r.byteLength));
  return h.digest('hex');
}

const VOICES: readonly { name: string; render: (b: StereoBus) => void; pin: string }[] = [
  { name: 'feltPiano', render: (b) => feltPiano(b, 0.1, 60, 0.5, { pan: -0.2 }), pin: '1acb79b75d5534292277decf7219fee8a0ee2932bb7a3c319d3e24f08e79f49f' },
  { name: 'glassPad', render: (b) => glassPad(b, 0.1, 3.0, 57, 0.4, 0.3), pin: 'ce1b517421f06ea9371fa80b2760ea3f2868e5d14d6d9b81c6906ff5feb454df' },
  { name: 'glassBell', render: (b) => glassBell(b, 0.1, 72, 0.4, 0.25), pin: '5e88e9e0d9198dd307798c6eff6cc980de49f105a278c6a55bdb5e16681fe5cd' },
  { name: 'heartbeat', render: (b) => heartbeat(b, 0.1, 0.8), pin: '2eec74a798f16c5643c70fd200bd7a530cc5588d85a30799326de5578fe86b4b' },
];

describe('P0.1 pre-change byte pins: P1 voices', () => {
  for (const v of VOICES) {
    it(`${v.name} on a fresh 4 s bus is byte-pinned`, () => {
      const b = stereoBus(4);
      v.render(b);
      expect(b.l.length).toBe(4 * 48000);
      expect(busSha256(b)).toBe(v.pin);
    });
  }
});
