/**
 * Slice B (L0 contracts): declarative Portal Compositor doc validation, hex normalisation and the
 * deterministic portal motion drivers (lissajous / orbit periodicity, keyframe Hermite, pointer / hand tracking).
 */
import { describe, expect, it } from 'vitest';
import {
  LayerStyleOverride,
  PORTAL_MOTION_DRIVERS,
  PORTAL_PASS_MODES,
  PortalCompositorDoc,
  createDefaultPortalCascadeDoc,
  evalPortalCenterAt,
  evalPortalRectAt,
  normalizeHex6,
  validate,
  type PortalWindowLayerSpec,
} from '../src/index.ts';

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

describe('PortalCompositorDoc schema', () => {
  it('accepts the default portal cascade doc and honours size overrides', () => {
    const doc = createDefaultPortalCascadeDoc();
    expect(validate(PortalCompositorDoc, doc)).toEqual([]);
    expect([doc.width, doc.height, doc.fps, doc.durationSec]).toEqual([540, 960, 60, 6]);
    expect(doc.portals.map((p) => p.id)).toEqual(['angel_real', 'xray_exe', 'mesh_obj']);
    expect(doc.portals.map((p) => p.styleOverride?.passMode)).toEqual(['smooth_shaded', 'xray_translucent', 'wire_silhouette']);
    expect(doc.portals.map((p) => p.trail.echoCount)).toEqual([14, 14, 12]);
    expect(doc.baseStyleOverride?.passMode).toBe('dense_ascii');
    const big = createDefaultPortalCascadeDoc({ width: 1200, height: 2058, fps: 30, durationSec: 4 });
    expect(validate(PortalCompositorDoc, big)).toEqual([]);
    expect([big.width, big.height, big.fps, big.durationSec]).toEqual([1200, 2058, 30, 4]);
  });

  it('only references Free Core starter cartridges by default', () => {
    const doc = createDefaultPortalCascadeDoc();
    const ids = [doc.baseCartridgeId, ...doc.portals.map((p) => p.cartridgeId)];
    for (const id of ids) expect(['sobel_ascii', 'dore_engraving', 'maritime_1bit_stipple']).toContain(id);
  });

  it('rejects invalid hex colours', () => {
    for (const bad of ['0022e', '#0022eeff', 'gg22ee', 'blue', '']) {
      const doc = clone(createDefaultPortalCascadeDoc());
      doc.portals[0].styleOverride!.bgHex = bad;
      expect(validate(PortalCompositorDoc, doc).join('\n')).toMatch(/bgHex/);
    }
    expect(validate(LayerStyleOverride, { inkHex: '#AbCdEf' })).toEqual([]);
    expect(validate(LayerStyleOverride, { rampHexes: ['000000'] }).length).toBeGreaterThan(0);
    expect(validate(LayerStyleOverride, { rampHexes: ['000000', 'zzzzzz'] }).length).toBeGreaterThan(0);
  });

  it('rejects echoCount > 24, frameStep out of range, widthFrac <= 0 and unknown keys', () => {
    const d1 = clone(createDefaultPortalCascadeDoc());
    d1.portals[0].trail.echoCount = 25;
    expect(validate(PortalCompositorDoc, d1).join('\n')).toMatch(/echoCount/);
    const d2 = clone(createDefaultPortalCascadeDoc());
    d2.portals[1].widthFrac = 0;
    expect(validate(PortalCompositorDoc, d2).join('\n')).toMatch(/widthFrac/);
    d2.portals[1].widthFrac = -0.2;
    expect(validate(PortalCompositorDoc, d2).join('\n')).toMatch(/widthFrac/);
    const d3 = clone(createDefaultPortalCascadeDoc());
    (d3.portals[2] as unknown as Record<string, unknown>).blendMode = 'screen';
    expect(validate(PortalCompositorDoc, d3).join('\n')).toMatch(/blendMode: unknown key/);
    const d4 = clone(createDefaultPortalCascadeDoc());
    (d4 as unknown as Record<string, unknown>).extra = 1;
    expect(validate(PortalCompositorDoc, d4).join('\n')).toMatch(/extra: unknown key/);
    const d5 = clone(createDefaultPortalCascadeDoc());
    d5.portals[0].trail.frameStep = 9;
    expect(validate(PortalCompositorDoc, d5).join('\n')).toMatch(/frameStep/);
    const d6 = clone(createDefaultPortalCascadeDoc());
    d6.portals[0].trail.echoCount = 2.5;
    expect(validate(PortalCompositorDoc, d6).join('\n')).toMatch(/echoCount/);
  });

  it('rejects bad pass modes, duplicate portal ids, >16 portals and unsorted keyframes', () => {
    const d1 = clone(createDefaultPortalCascadeDoc());
    (d1.portals[0].styleOverride as Record<string, unknown>).passMode = 'neon';
    expect(validate(PortalCompositorDoc, d1).join('\n')).toMatch(/passMode/);
    const d2 = clone(createDefaultPortalCascadeDoc());
    d2.portals[1].id = d2.portals[0].id;
    expect(validate(PortalCompositorDoc, d2).join('\n')).toMatch(/duplicate portal id/);
    const d3 = clone(createDefaultPortalCascadeDoc());
    d3.portals = Array.from({ length: 17 }, (_, i) => ({ ...clone(d3.portals[0]), id: `p${i}` }));
    expect(validate(PortalCompositorDoc, d3).join('\n')).toMatch(/length 17 > 16/);
    const d4 = clone(createDefaultPortalCascadeDoc());
    d4.portals[0].motion = { driver: 'keyframed', centerX: 0.5, centerY: 0.5, keyframes: [{ t: 1, x: 0, y: 0 }, { t: 1, x: 1, y: 1 }] };
    expect(validate(PortalCompositorDoc, d4).join('\n')).toMatch(/keyframes\[1\]\.t/);
    d4.portals[0].motion = { driver: 'keyframed', centerX: 0.5, centerY: 0.5 };
    expect(validate(PortalCompositorDoc, d4).join('\n')).toMatch(/at least one keyframe/);
    expect(PORTAL_PASS_MODES).toHaveLength(5);
    expect(PORTAL_MOTION_DRIVERS).toContain('hand_mocap');
  });
});

describe('normalizeHex6', () => {
  it('strips # and lowercases, falling back on malformed input', () => {
    expect(normalizeHex6('#0022EE', 'ffffff')).toBe('0022ee');
    expect(normalizeHex6('AbCdEf', '000000')).toBe('abcdef');
    expect(normalizeHex6(undefined, '#F5F7FF')).toBe('f5f7ff');
    expect(normalizeHex6('nope', '#F5F7FF')).toBe('f5f7ff');
    expect(normalizeHex6('nope', 'bad')).toBe('000000');
  });
});

describe('portal motion', () => {
  const doc = createDefaultPortalCascadeDoc({ durationSec: 4 });
  const [angel, xray, mesh] = doc.portals;
  const D = doc.durationSec;

  it('is deterministic and integer-pixel', () => {
    for (const l of doc.portals) {
      for (const t of [0, 0.37, 1.5, 3.99]) {
        const a = evalPortalRectAt(l, t, D, 540, 960);
        const b = evalPortalRectAt(clone(l), t, D, 540, 960);
        expect(a).toEqual(b);
        for (const v of Object.values(a)) expect(Number.isInteger(v)).toBe(true);
        expect(a.w).toBe(Math.round(l.widthFrac * 540));
        expect(a.h).toBe(Math.round(l.heightFrac * 960));
      }
    }
  });

  it('lissajous and orbit loop seamlessly over durationSec and actually move', () => {
    for (const l of [angel, xray, mesh]) {
      expect(evalPortalRectAt(l, D, D, 540, 960)).toEqual(evalPortalRectAt(l, 0, D, 540, 960));
      expect(evalPortalRectAt(l, 2 * D + 0.5, D, 540, 960)).toEqual(evalPortalRectAt(l, 0.5, D, 540, 960));
      expect(evalPortalRectAt(l, D * 0.25, D, 540, 960)).not.toEqual(evalPortalRectAt(l, 0, D, 540, 960));
    }
    // Counter-phase: the x-ray window mirrors the angel window's horizontal swing.
    const a = evalPortalCenterAt(angel.motion, 1, D);
    const x = evalPortalCenterAt(xray.motion, 1, D);
    expect(Math.sign(a.cx - angel.motion.centerX)).toBe(-Math.sign(x.cx - xray.motion.centerX));
    // Orbit stays on its ellipse.
    for (const t of [0, 0.7, 1.9, 3.1]) {
      const c = evalPortalCenterAt(mesh.motion, t, D);
      const ex = (c.cx - mesh.motion.centerX) / mesh.motion.ampX!;
      const ey = (c.cy - mesh.motion.centerY) / mesh.motion.ampY!;
      expect(ex * ex + ey * ey).toBeCloseTo(1, 9);
    }
  });

  it('keyframed hits its keys, interpolates smoothly between them and clamps outside', () => {
    const motion = {
      driver: 'keyframed' as const, centerX: 0.5, centerY: 0.5,
      keyframes: [{ t: 0, x: 0.1, y: 0.2 }, { t: 1, x: 0.5, y: 0.8 }, { t: 2, x: 0.9, y: 0.2 }],
    };
    expect(evalPortalCenterAt(motion, 0, 4)).toEqual({ cx: 0.1, cy: 0.2 });
    const k1 = evalPortalCenterAt(motion, 1, 4);
    expect(k1.cx).toBeCloseTo(0.5, 12);
    expect(k1.cy).toBeCloseTo(0.8, 12);
    expect(evalPortalCenterAt(motion, 3, 4)).toEqual({ cx: 0.9, cy: 0.2 });
    const mid = evalPortalCenterAt(motion, 0.5, 4);
    expect(mid.cx).toBeGreaterThan(0.1);
    expect(mid.cx).toBeLessThan(0.5);
    // C1 continuity across the middle key: one-sided slopes agree.
    const e = 1e-5;
    const left = (evalPortalCenterAt(motion, 1, 4).cx - evalPortalCenterAt(motion, 1 - e, 4).cx) / e;
    const right = (evalPortalCenterAt(motion, 1 + e, 4).cx - evalPortalCenterAt(motion, 1, 4).cx) / e;
    expect(Math.abs(left - right)).toBeLessThan(1e-3);
    const layer: PortalWindowLayerSpec = { ...clone(angel), motion };
    expect(validate(PortalCompositorDoc, { ...doc, portals: [layer] })).toEqual([]);
  });

  it('tracks pointer and hand mocap input, falling back to the centre', () => {
    const p = { driver: 'pointer' as const, centerX: 0.5, centerY: 0.5 };
    expect(evalPortalCenterAt(p, 0, 4, { pointerX: 0.2, pointerY: 0.9 })).toEqual({ cx: 0.2, cy: 0.9 });
    expect(evalPortalCenterAt(p, 0, 4)).toEqual({ cx: 0.5, cy: 0.5 });
    expect(evalPortalCenterAt(p, 0, 4, { pointerX: Number.NaN })).toEqual({ cx: 0.5, cy: 0.5 });
    const hm = { driver: 'hand_mocap' as const, centerX: 0.3, centerY: 0.4 };
    expect(evalPortalCenterAt(hm, 0, 4, { handX: 0.75, handY: 0.25, pointerX: 0 })).toEqual({ cx: 0.75, cy: 0.25 });
    const layer: PortalWindowLayerSpec = { ...clone(angel), widthFrac: 0.2, heightFrac: 0.1, motion: p };
    expect(evalPortalRectAt(layer, 0, 4, 500, 1000, { pointerX: 0.5, pointerY: 0.5 })).toEqual({ x: 200, y: 450, w: 100, h: 100 });
    expect(evalPortalCenterAt({ driver: 'static', centerX: 0.25, centerY: 0.75 }, 9, 4)).toEqual({ cx: 0.25, cy: 0.75 });
  });
});
