/**
 * Sakugra Music Human Take Extractors barrel (`packages/studio-app/src/music/takes/index.ts`).
 */
import { canonicalJson, sha256Hex, utf8, type Score, type ScoreTakeRef } from '@sakugra/contracts';
import { importMidiToScore, type MidiImportOptions } from '../midi/smfCodec.ts';

export * from './tapTempo.ts';
export * from './curve.ts';
export * from './yin.ts';
export * from './notesFromF0.ts';

export interface MidiTake {
  readonly score: Score;
  readonly scoreSha256: string;
  readonly takeRef: ScoreTakeRef;
  readonly zero_ai_attestation: { readonly ai_generated_samples: 0 };
}

export function extractMidiTake(bytes: Uint8Array, options?: MidiImportOptions): MidiTake {
  const score = importMidiToScore(bytes, options);
  return {
    score,
    scoreSha256: sha256Hex(utf8(canonicalJson(score))),
    takeRef: score.takes[0],
    zero_ai_attestation: { ai_generated_samples: 0 },
  };
}
