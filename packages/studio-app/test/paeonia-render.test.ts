import { describe, expect, it } from 'vitest';
import { checkPaeoniaFrameParity, PAEONIA_PARITY_FRAMES, paeoniaAudioEnvelopes } from '../src/film/paeoniaTenebraeRender.ts';

describe('Paeonia Tenebrae worker bake', () => {
  it.each(['film', 'wallpaper'] as const)('matches direct %s RGBA at 320×180', async (mode) => {
    const pulse = new Float64Array(1440);
    pulse[990] = 1;
    pulse[1020] = 0.5;
    const audioEnvelopes = mode === 'film' ? paeoniaAudioEnvelopes({ frameRms: pulse, frameTransient: pulse }) : undefined;
    const parity = await checkPaeoniaFrameParity({ width: 320, height: 180, mode, audioEnvelopes });
    expect(parity.map(({ frame }) => frame)).toEqual(PAEONIA_PARITY_FRAMES);
    for (const { frame, directSha256, workerSha256 } of parity) {
      expect(workerSha256, `frame ${frame}`).toBe(directSha256);
    }
  }, 30_000);
});
