import { describe, expect, it } from 'vitest';
import {
  EDITORIAL_PRIMITIVE_KINDS, SAFE_ZONE_9X16, sha256Hex,
  type CaptionCueSpec, type DiegeticHudSpec, type StageLayerSpec,
} from '@sakugra/contracts';
import { renderPerspectiveStageFrame, type StageLayerSourceProvider } from '../src/stage/perspectiveStage.ts';
import {
  blendPixel, drawFrostedPlaque, drawKineticCallout, fillRect, strokeLine, strokeRing, type RgbaSurface,
} from '../src/index.ts';
import {
  measureDeterministicText, renderDeterministicText, renderDiegeticHudLayer,
  renderEditorialPrimitive, renderKineticTextLayer, renderTimedCaptions,
  type DeterministicFontFace,
} from '../src/type/index.ts';

const FACES: readonly DeterministicFontFace[] = ['grotesk_display', 'editorial_mono', 'condensed_poster'];
const FONT_CASES = FACES.flatMap(face => [16, 48, 120].map(size => [face, size] as const));

function scan(rgba: Uint8Array, width: number) {
  let solid = 0;
  let partial = 0;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (let i = 3; i < rgba.length; i += 4) {
    const alpha = rgba[i];
    if (!alpha) continue;
    if (alpha === 255) solid++;
    else partial++;
    const pixel = (i - 3) / 4;
    const x = pixel % width;
    const y = Math.floor(pixel / width);
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + 1);
    bottom = Math.max(bottom, y + 1);
  }
  return { solid, partial, count: solid + partial, left, top, right, bottom };
}

const newFrame = (width: number, height: number) => new Uint8Array(width * height * 4);
const pixelAt = (rgba: Uint8Array, width: number, x: number, y: number) =>
  [...rgba.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)];

describe('deterministic vector type', () => {
  it.each(FONT_CASES)('renders crisp coverage in %s at %i px', (face, sizePx) => {
    const rasterize = () => {
      const rgba = newFrame(768, 220);
      renderDeterministicText(rgba, 768, 220, 'Aa 09?!', { face, sizePx, x: 4.3, y: 4.2 });
      return rgba;
    };
    const first = rasterize();
    const stats = scan(first, 768);
    expect(stats.solid).toBeGreaterThan(sizePx);
    expect(stats.partial).toBeGreaterThan(sizePx);
    expect(stats.partial / stats.count).toBeLessThan(sizePx === 16 ? 0.82 : 0.45);
    expect(stats.right).toBeLessThan(768);
    expect(sha256Hex(rasterize())).toBe(sha256Hex(first));
  });

  it('draws printable ASCII glyphs with distinct case and a deterministic replacement', () => {
    const glyphHash = (char: string) => {
      const rgba = newFrame(54, 54);
      renderDeterministicText(rgba, 54, 54, char, { sizePx: 27, x: 3, y: 3 });
      expect(scan(rgba, 54).count).toBeGreaterThan(0);
      return sha256Hex(rgba);
    };
    const glyphs = Array.from({ length: 94 }, (_, i) => glyphHash(String.fromCharCode(33 + i)));
    expect(new Set(glyphs).size).toBe(94);
    expect(glyphHash('🦊')).toBe(glyphHash('?'));
  });

  it('distinguishes faces, preserves mono advances, and applies kerning, tracking, and weight', () => {
    const hash = (face: DeterministicFontFace, weight: 'light' | 'regular' | 'bold') => {
      const rgba = newFrame(244, 90);
      renderDeterministicText(rgba, 244, 90, 'AVi WO', { face, sizePx: 32, x: 3, y: 3, weight });
      return sha256Hex(rgba);
    };
    expect(new Set(FACES.map(face => hash(face, 'regular'))).size).toBe(3);
    expect(new Set((['light', 'regular', 'bold'] as const).map(weight => hash('grotesk_display', weight))).size).toBe(3);

    const tight = measureDeterministicText('AV', { sizePx: 48 });
    const open = measureDeterministicText('AV', { sizePx: 48, kerning: false });
    const tracked = measureDeterministicText('AV', { sizePx: 48, kerning: false, trackingPx: 10 });
    expect(tight.width).toBeLessThan(open.width);
    expect(tracked.width).toBeGreaterThan(open.width + 8);
    const mono = { face: 'editorial_mono', sizePx: 48 } as const;
    expect(measureDeterministicText('Wi .', mono).width).toBe(measureDeterministicText('1111', mono).width);
  });

  it.each([10, 240])('renders at the %i px cap-height boundary', sizePx => {
    const rgba = newFrame(320, 360);
    renderDeterministicText(rgba, 320, 360, 'O', { sizePx, x: 10, y: 10 });
    expect(scan(rgba, 320).solid).toBeGreaterThan(0);
    expect(scan(rgba, 320).partial).toBeGreaterThan(0);
  });
});

describe('editorial primitives', () => {
  const width = 360;
  const height = 220;

  it.each(EDITORIAL_PRIMITIVE_KINDS)('draws %s deterministically in the supplied ink', kind => {
    const render = () => {
      const rgba = newFrame(width, height);
      renderEditorialPrimitive(rgba, width, height, { kind, text: 'SA-KU-GRA', colorHex: '507098' });
      return rgba;
    };
    const first = render();
    const stats = scan(first, width);
    expect(stats.count).toBeGreaterThan(100);
    const solidOffset = first.findIndex((byte, offset) => offset % 4 === 3 && byte === 255);
    expect([...first.subarray(solidOffset - 3, solidOffset)]).toEqual([80, 112, 152]);
    expect(sha256Hex(render())).toBe(sha256Hex(first));
  });

  it('honors grid rows and columns and draws the archival rule and corner crops', () => {
    const grid = newFrame(width, height);
    renderEditorialPrimitive(grid, width, height, { kind: 'swiss_grid', columns: 3, rows: 2 });
    const activeX = Array.from({ length: width }, (_, x) => pixelAt(grid, width, x, 25)[3]).filter(Boolean);
    const activeY = Array.from({ length: height }, (_, y) => pixelAt(grid, width, 38, y)[3]).filter(Boolean);
    expect(activeX).toHaveLength(4);
    expect(activeY).toHaveLength(3);
    const rect = newFrame(width, height);
    renderEditorialPrimitive(rect, width, height, { kind: 'crosshair_reticle' });
    expect(pixelAt(rect, width, 17, 17)).toEqual([30, 63, 115, 255]);
    expect(pixelAt(rect, width, 180, 110)).toEqual([214, 54, 31, 255]);
    const header = newFrame(width, height);
    renderEditorialPrimitive(header, width, height, { kind: 'serial_header', serialNo: '042' });
    const ruleY = scan(header, width).bottom - 1;
    expect(pixelAt(header, width, 180, ruleY)).toEqual([20, 19, 17, 255]);
    const prefixed = newFrame(width, height);
    renderEditorialPrimitive(prefixed, width, height, { kind: 'serial_header', serialNo: 'No. 042' });
    expect(sha256Hex(prefixed)).toBe(sha256Hex(header));
  });

  it('encodes the Code 128 start, data, checksum and stop as integer modules', () => {
    const w = 260;
    const h = 120;
    const barcode = newFrame(w, h);
    renderEditorialPrimitive(barcode, w, h, { kind: 'barcode', serialNo: 'A' });
    const expected = ['211214', '111323', '131123', '2331112'].map(runs =>
      [...runs].map((run, i) => (i % 2 === 0 ? '1' : '0').repeat(Number(run) * 3)).join('')).join('');
    const row = Array.from({ length: w }, (_, x) => Number(pixelAt(barcode, w, x, 60)[3] === 255)).join('');
    expect(row).toBe('0'.repeat(61) + expected + '0'.repeat(61));
    expect(scan(barcode, w).partial).toBe(0);
    const other = newFrame(w, h);
    renderEditorialPrimitive(other, w, h, { kind: 'barcode', text: 'B', serialNo: 'A' });
    expect(sha256Hex(other)).not.toBe(sha256Hex(barcode));
  });

  it('stretches the masthead to the plate and sets distinct rows in the vertical stack', () => {
    const masthead = newFrame(width, height);
    renderEditorialPrimitive(masthead, width, height, { kind: 'stretched_masthead', text: 'Imprint' });
    const spread = scan(masthead, width);
    expect(spread.right - spread.left).toBeGreaterThan(width * 0.9);

    const column = newFrame(width, height);
    renderEditorialPrimitive(column, width, height, { kind: 'vertical_stack', text: 'SAKUGRA' });
    let runs = 0;
    let previous = false;
    for (let y = 0; y < height; y++) {
      const active = column.subarray(y * width * 4, (y + 1) * width * 4).some((byte, i) => i % 4 === 3 && byte > 0);
      if (active && !previous) runs++;
      previous = active;
    }
    expect(runs).toBe(3);
    expect(scan(column, width).right).toBeLessThan(width * 0.68);
  });
});

type KineticLayer = Extract<StageLayerSpec, { kind: 'kinetic_text' }>;
const layer: KineticLayer = {
  id: 'plate-title', kind: 'kinetic_text', zIndex: 0, transform: { position: [0, 0, 0] },
  text: 'MOTION', behavior: 'static', colorHex: '141311', sizePx: 37, fromFrame: 10, toFrame: 100,
};

describe('kinetic text layer', () => {
  const draw = (behavior: KineticLayer['behavior'], frame: number, spec: Partial<KineticLayer> = {}) =>
    renderKineticTextLayer({ ...layer, ...spec, behavior }, 256, 128, frame);

  it('holds static type through both frame endpoints and composites its editorial primitive', () => {
    const first = draw('static', 10, { editorial: { kind: 'swiss_grid' } });
    expect(first).toMatchObject({ width: 256, height: 128 });
    expect(sha256Hex(first.rgba)).toBe(sha256Hex(draw('static', 100, { editorial: { kind: 'swiss_grid' } }).rgba));
    expect(scan(first.rgba, 256).count).toBeGreaterThan(scan(draw('static', 10).rgba, 256).count);
    expect(draw('static', 9).rgba.some(Boolean)).toBe(false);
    expect(draw('static', 101).rgba.some(Boolean)).toBe(false);
  });

  it('reveals successive glyphs and settles a stagger against the static baseline', () => {
    const start = scan(draw('char_stagger', 10).rgba, 256);
    const middle = scan(draw('char_stagger', 18).rgba, 256);
    const end = draw('char_stagger', 60).rgba;
    expect(start.count).toBeGreaterThan(0);
    expect(start.right).toBeLessThan(middle.right);
    expect(middle.right).toBeLessThan(scan(end, 256).right);
    expect(sha256Hex(end)).toBe(sha256Hex(draw('static', 60).rgba));
  });

  it('advances a blinking block independently of the revealed characters', () => {
    const sizePx = 31;
    const render = (frame: number, cursorBlinkFrames: number) => renderKineticTextLayer(
      { ...layer, behavior: 'cursor_block', sizePx }, 256, 128, frame, { framesPerCharacter: 4, cursorBlinkFrames },
    ).rgba;
    expect(scan(render(10, 2), 256).solid).toBeGreaterThan(100);
    expect(scan(render(12, 2), 256).count).toBe(0);
    expect(scan(render(18, 200), 256).right).toBeGreaterThan(scan(render(10, 200), 256).right);
    expect(sha256Hex(render(40, 2))).toBe(sha256Hex(draw('static', 40, { fontRef: 'editorial_mono', sizePx }).rgba));
  });

  it('substitutes an emblem in the target slot and keeps its neighbors registered', () => {
    const staticText = draw('static', 20).rgba;
    const substituted = draw('object_sub', 20).rgba;
    expect(sha256Hex(substituted)).not.toBe(sha256Hex(staticText));
    expect(sha256Hex(substituted)).toBe(sha256Hex(draw('object_sub', 70).rgba));
    const unchanged = draw('object_sub', 20, { text: 'INK' }).rgba;
    expect(sha256Hex(unchanged)).toBe(sha256Hex(draw('static', 20, { text: 'INK' }).rgba));
    const cut = scan(draw('static', 20, { text: 'MOTION' }).rgba, 256).left + 16;
    for (let y = 50; y < 75; y++) {
      expect(pixelAt(substituted, 256, cut, y)).toEqual(pixelAt(staticText, 256, cut, y));
    }
  });

  it('projects deterministic scatter motion and settles back to the static baseline', () => {
    const start = draw('scatter_3d', 10).rgba;
    const middle = draw('scatter_3d', 22).rgba;
    const end = draw('scatter_3d', 65).rgba;
    expect(new Set([start, middle, end].map(sha256Hex)).size).toBe(3);
    expect(sha256Hex(start)).toBe(sha256Hex(draw('scatter_3d', 10).rgba));
    expect(sha256Hex(start)).not.toBe(sha256Hex(draw('scatter_3d', 10, { id: 'alternate' }).rgba));
    expect(sha256Hex(end)).toBe(sha256Hex(draw('static', 65).rgba));
  });

  it('passes kinetic and HUD sources through the perspective stage provider', () => {
    const provider: StageLayerSourceProvider = {
      sourceFor: (spec, ctx) => {
        if (spec.kind === 'kinetic_text') return renderKineticTextLayer(spec, 128, 80, ctx.frame);
        if (spec.kind === 'hud_overlay') return renderDiegeticHudLayer(spec.hud, 128, 80, ctx.frame, 101);
        return undefined;
      },
    };
    const hud = { id: 'hud', kind: 'hud_overlay', zIndex: 1, transform: layer.transform, hud: {} } as const;
    const frame = renderPerspectiveStageFrame({
      stage: { layers: [layer, { ...hud, transform: { position: [0, 0, 0] } }] }, provider, frame: 20,
      camera: { position: [0, 0, 5], target: [0, 0, 0], fovDeg: 55, near: 0.1, far: 80 },
      width: 128, height: 80,
    });
    expect(frame.skippedLayerIds).toEqual([]);
    expect(frame.layerBuffers[layer.id].alpha.some(Boolean)).toBe(true);
    expect(frame.layerBuffers[hud.id].alpha.some(Boolean)).toBe(true);
  });
});

describe('timed captions', () => {
  const width = 270;
  const height = 480;
  const cue: CaptionCueSpec = { id: 'words', fromFrame: 12, toFrame: 24, text: 'An editorial subtitle.' };
  const draw = (frame: number, captions: readonly CaptionCueSpec[]) => {
    const rgba = newFrame(width, height);
    renderTimedCaptions(rgba, width, height, frame, captions);
    return rgba;
  };
  const safe = {
    left: Math.ceil(width * SAFE_ZONE_9X16.fx0), right: Math.floor(width * SAFE_ZONE_9X16.fx1),
    top: Math.ceil(height * SAFE_ZONE_9X16.fy0), bottom: Math.floor(height * SAFE_ZONE_9X16.fy1),
  };

  it('burns captions on inclusive endpoints without writing earlier or later', () => {
    expect(draw(11, [cue]).some(Boolean)).toBe(false);
    expect(draw(25, [cue]).some(Boolean)).toBe(false);
    const start = draw(12, [cue]);
    expect(scan(start, width).count).toBeGreaterThan(0);
    expect(sha256Hex(start)).toBe(sha256Hex(draw(24, [cue])));
  });

  it.each([['top', 'clean'], ['center', 'editorial'], ['bottom', 'terminal']] as const)(
    'keeps %s captions with the %s style inside the 9:16 safe rect', (position, style) => {
      const pixels = draw(12, [{ ...cue, position, style, bgHex: '1E3F73', colorHex: 'F7F3EA' }]);
      const bounds = scan(pixels, width);
      expect(bounds.left).toBeGreaterThanOrEqual(safe.left);
      expect(bounds.right).toBeLessThanOrEqual(safe.right);
      expect(bounds.top).toBeGreaterThanOrEqual(safe.top);
      expect(bounds.bottom).toBeLessThanOrEqual(safe.bottom);
      if (position === 'top') expect(bounds.top).toBe(safe.top);
      if (position === 'bottom') expect(bounds.bottom).toBe(safe.bottom);
      if (position === 'center') expect((bounds.top + bounds.bottom) / 2).toBeCloseTo((safe.top + safe.bottom) / 2, 0);
      expect(pixelAt(pixels, width, bounds.left, bounds.top + 2)).toEqual([30, 63, 115, 255]);
    },
  );

  it('fits overlapping cues, explicit newlines and long words inside the safe rectangle', () => {
    const sentence = 'Copperplate impressions\n' + 'UninterruptedTypesetting'.repeat(7);
    const cues = (['top', 'center', 'bottom'] as const).map(position => ({ ...cue, id: position, position, text: sentence }));
    const pixels = draw(20, cues);
    expect(sha256Hex(draw(20, cues))).toBe(sha256Hex(pixels));
    const bounds = scan(pixels, width);
    expect(bounds.top).toBe(safe.top);
    expect(bounds.bottom).toBe(safe.bottom);
    expect(bounds.left).toBeGreaterThanOrEqual(safe.left);
    expect(bounds.right).toBeLessThanOrEqual(safe.right);
  });

  it('burns into an opaque frame without reducing its alpha or writing into the margins', () => {
    const rgba = new Uint8Array(width * height * 4).fill(255);
    renderTimedCaptions(rgba, width, height, 12, [cue]);
    expect(pixelAt(rgba, width, 0, height - 1)).toEqual([255, 255, 255, 255]);
    expect(rgba.some((byte, i) => i % 4 !== 3 && byte !== 255)).toBe(true);
    expect(rgba.every((byte, i) => i % 4 !== 3 || byte === 255)).toBe(true);
  });
});

describe('diegetic HUD', () => {
  const width = 260;
  const height = 320;
  const disabled: DiegeticHudSpec = {
    showTimeline: false, showWaveform: false, showCartridgeCode: false, showFrameCounter: false,
  };
  const draw = (hud: DiegeticHudSpec, frame: number, waveform?: readonly number[], cartridgeCode = 'F33') =>
    renderDiegeticHudLayer(hud, width, height, frame, 120, { waveform, cartridgeCode }).rgba;

  it('is transparent outside the live HUD and yields 2x identical hashes for each frame', () => {
    const frames = [0, 37, 119];
    const first = frames.map(frame => sha256Hex(draw({}, frame)));
    expect(frames.map(frame => sha256Hex(draw({}, frame)))).toEqual(first);
    expect(new Set(first).size).toBe(frames.length);
    expect(pixelAt(draw({}, 37), width, 0, 0)).toEqual([0, 0, 0, 0]);
    expect(draw(disabled, 37).some(Boolean)).toBe(false);
  });

  it('moves the playhead from the start to the last timeline tick and applies localized glow', () => {
    const left = Math.round(width * 0.073);
    const right = width - left - 1;
    const y = Math.round((height - 1) * 0.931);
    const spec = { ...disabled, showTimeline: true };
    expect(pixelAt(draw(spec, 0), width, left, y)).toEqual([247, 243, 234, 255]);
    expect(pixelAt(draw(spec, 119), width, right, y)).toEqual([247, 243, 234, 255]);
    expect(pixelAt(draw(spec, 0), width, left - 2, y)[3]).toBeGreaterThan(0);
    expect(pixelAt(draw({ ...spec, glowIntensity: 0 }, 0), width, left - 2, y)[3]).toBe(0);
  });

  it('scrolls the waveform with frame time and supports supplied signed samples', () => {
    const spec = { ...disabled, showWaveform: true, glowIntensity: 0 };
    expect(sha256Hex(draw(spec, 0))).not.toBe(sha256Hex(draw(spec, 26)));
    const silence = [0, 0, 0, 0];
    expect(sha256Hex(draw(spec, 0, silence))).toBe(sha256Hex(draw(spec, 26, silence)));
    const signal = [-0.9, 0.4, 0.8, -0.4];
    expect(sha256Hex(draw(spec, 30, signal))).not.toBe(sha256Hex(draw(spec, 80, signal)));
    expect(sha256Hex(draw(spec, 30, signal))).toBe(sha256Hex(draw(spec, 30, signal)));
  });

  it('updates the frame counter and draws the supplied cartridge code', () => {
    const counter = { ...disabled, showFrameCounter: true };
    const code = { ...disabled, showCartridgeCode: true };
    expect(sha256Hex(draw(counter, 0))).not.toBe(sha256Hex(draw(counter, 1)));
    expect(sha256Hex(draw(code, 0))).toBe(sha256Hex(draw(code, 1)));
    expect(sha256Hex(draw(code, 0, undefined, 'F03'))).not.toBe(sha256Hex(draw(code, 0)));
  });
});

describe('root raster exports, frosted glass plaques, and kinetic callouts', () => {
  it('exports fillRect, strokeLine, strokeRing, blendPixel, and RgbaSurface from the package root', () => {
    const surface: RgbaSurface = { rgba: new Uint8Array(32 * 32 * 4), width: 32, height: 32 };
    fillRect(surface, 2, 2, 10, 10, [214, 54, 31], 1);
    strokeLine(surface, 0, 16, 31, 16, 2, [30, 63, 115], 1);
    strokeRing(surface, 20, 20, 6, 2, [20, 19, 17]);
    blendPixel(surface.rgba, 0, [247, 243, 234], 1);
    expect([...surface.rgba.subarray(0, 4)]).toEqual([247, 243, 234, 255]);
    expect(surface.rgba[(5 * 32 + 5) * 4]).toBe(214);
    expect(surface.rgba[(16 * 32 + 10) * 4 + 2]).toBe(115);
    expect(surface.rgba[(14 * 32 + 20) * 4 + 3]).toBeGreaterThan(0);
  });

  it('renders deterministic frosted glass plaques and kinetic drafting callouts', () => {
    const make = () => {
      const s: RgbaSurface = { rgba: new Uint8Array(320 * 160 * 4), width: 320, height: 160 };
      drawFrostedPlaque(s, {
        x: 16, y: 16, width: 140, height: 48,
        fillRgb: [24, 20, 17], fillOpacity: 0.86, opacity: 1,
        shadow: { dx: 3, dy: 4, opacity: 0.4 },
        topEdge: { color: [222, 182, 104], widthPx: 1.5 },
        accentBar: { side: 'left', widthPx: 4, color: [224, 92, 66] },
        progressBar: { progress01: 0.5, color: [224, 92, 66] },
      });
      drawKineticCallout(s, {
        targetX: 80, targetY: 120, elbowX: 140, marginX: 170, labelY: 100,
        side: 'left', plaqueWidth: 130, plaqueHeight: 28,
        ringRadiusPx: 6, ringColor: [224, 78, 52], lineColor: [218, 178, 96],
        plaque: {
          fillRgb: [24, 20, 17], fillOpacity: 0.84,
          topEdge: { color: [246, 224, 182], widthPx: 1 },
          accentBar: { side: 'left', widthPx: 3, color: [224, 78, 52] },
        },
        label: { text: '01 BALANCE WHEEL', sizePx: 11, color: [247, 243, 234], shadow: true },
      });
      return sha256Hex(s.rgba);
    };
    const a = make();
    const b = make();
    expect(a).toBe(b);
  });
});
