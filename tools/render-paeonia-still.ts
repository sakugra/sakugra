import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodePng, encodePng, type Image } from '../packages/contracts/src/index.ts';
import { PAEONIA_AUDIO, measurePaeoniaNegativeSpace, renderPaeoniaFrame } from '../packages/studio-app/src/film/paeoniaTenebraeFilm.ts';
import { renderAcousticSightPlate } from '../packages/studio-app/src/mcp/acousticSight.ts';
import { renderPaeoniaScore } from '../packages/studio-app/src/film/paeoniaTenebraeScore.ts';

const OUTPUT = 'out/paeonia_tenebrae';
const FRAME = 1020;
const size = { width: 3840, height: 2160, mode: 'film' } as const;
const { frameRms, frameTransient, wav24 } = renderPaeoniaScore();
const audioEnvelopes = {
  [PAEONIA_AUDIO.rms]: { frameRms },
  [PAEONIA_AUDIO.transient]: { frameTransient },
};
mkdirSync(OUTPUT, { recursive: true });

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

function writePlate(name: string, { width, height, rgba }: Image) {
  const path = join(OUTPUT, name);
  const png = encodePng(width, height, rgba);
  writeFileSync(path, png);
  const written = readFileSync(path);
  const decoded = decodePng(written);
  const digest = sha256(written);
  if (decoded.width !== width || decoded.height !== height || digest !== sha256(png)) {
    throw new Error(`Plate verification failed for ${path}`);
  }
  console.log(`${path}  ${width}x${height}  SHA-256 ${digest}`);
}

const canvas = (width: number, height: number): Image => ({ width, height, rgba: new Uint8Array(width * height * 4) });

function blit(source: Image, dest: Image, sx: number, sy: number, w: number, h: number, dx: number, dy: number) {
  if (sx < 0 || sy < 0 || sx + w > source.width || sy + h > source.height ||
      dx < 0 || dy < 0 || dx + w > dest.width || dy + h > dest.height) throw new RangeError('Crop exceeds plate bounds');
  for (let row = 0; row < h; row++) {
    const from = ((sy + row) * source.width + sx) * 4;
    dest.rgba.set(source.rgba.subarray(from, from + w * 4), ((dy + row) * dest.width + dx) * 4);
  }
}

function renderGalleryStill() {
  const still = renderPaeoniaFrame(FRAME, { ...size, audioEnvelopes });
  const metrics = measurePaeoniaNegativeSpace(still);
  console.log(`F1020 RGBA SHA-256 ${sha256(still.rgba)}`);
  writePlate('still_f1020_4k.png', still);

  const crops = canvas(1920, 1080);
  // Native pixels: hero corolla, side bloom and glass, urn and water, dome and shafts.
  const origins = [[2450, 175], [1910, 535], [2260, 1390], [2710, 30]];
  for (const [i, [x, y]] of origins.entries()) {
    blit(still, crops, x, y, 960, 540, (i % 2) * 960, Math.floor(i / 2) * 540);
  }
  return { crops, metrics };
}

const { crops, metrics } = renderGalleryStill();
const base = renderPaeoniaFrame(FRAME, { ...size, audioEnvelopes, disableAccents: true });
writePlate('still_f1020_base_4k.png', base);
writePlate('still_f1020_crops_2x2.png', crops);

const strip = canvas(1920, 720);
for (const [i, frame] of [0, 360, 720, 984, 1020, 1380].entries()) {
  const image = renderPaeoniaFrame(frame, { width: 640, height: 360, audioEnvelopes });
  blit(image, strip, 0, 0, 640, 360, (i % 3) * 640, Math.floor(i / 3) * 360);
}
writePlate('keyframe_strip_1080p.png', strip);

const microburst = canvas(1920, 810);
const climax = [976, 984, 990, 992, 996, 1002, 1008, 1014, 1020, 1026, 1038, 1060];
for (const [i, frame] of climax.entries()) {
  const image = renderPaeoniaFrame(frame, { width: 480, height: 270, audioEnvelopes });
  blit(image, microburst, 0, 0, 480, 270, (i % 4) * 480, Math.floor(i / 4) * 270);
}
writePlate('microburst_climax_12f.png', microburst);
const acoustic = renderAcousticSightPlate(wav24, { title: 'PAEONIA TENEBRAE', cartridgeId: 'S-B1' });
writePlate('acoustic_sight_plate.png', decodePng(acoustic.png));

console.log(`F1020 negative space ${metrics.negativeSpacePct}%`);
console.log(`F1020 left 36% exact #09090C ${metrics.left36BlackPct}%`);
console.log(JSON.stringify({ ai_generated_pixels: 0, ai_generated_samples: 0 }));
if (metrics.negativeSpacePct < 36) throw new Error('F1020 needs at least 36% negative space');
if (metrics.left36BlackPct < 85) throw new Error('F1020 needs at least 85% exact OLED black in the left 36%');
