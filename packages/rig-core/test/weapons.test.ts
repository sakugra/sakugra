import { describe, expect, it } from 'vitest';
import { ANCHOR, FrameSceneBuilder, RAMP_SPECS, STROKE_FLAG, TAU, WeaponSpec, cameraBasis, projectPoint, standardCamera, validate, validateFrameScene, type FrameScene, type MotionClip } from '@sakugra/contracts';
import {
  CAST_PRESETS,
  HALO_LEAN_SATURATION,
  PART,
  SMEAR_SUBFRAMES,
  WEAPONS,
  WEAPON_IDS,
  appendCharacter,
  clipWeaponScale,
  dampedResponse,
  HALO_REACH_MAX,
  gameplayClip,
  haloBallRadius,
  haloBallWorld,
  haloHeadClearance,
  haloLean,
  haloOffset,
  haloPathThickness,
  poseTrack,
  poserFromKey,
  smearSubframes,
  toWorld,
  torsoLeanDeg,
  weaponXf,
  type CharacterOptions,
  type GameplayState,
} from '../src/index.ts';

const preset = CAST_PRESETS.hero_vagabond();
const ramps = RAMP_SPECS.hero;
const scene = (clip: MotionClip, k: number, o: CharacterOptions): FrameScene => {
  const track = poseTrack(preset, clip);
  const b = new FrameSceneBuilder(k, clip.keys[k].t_ms);
  appendCharacter(b, preset, track, track.key_ticks[k], { t_ms: clip.keys[k].t_ms, period_ms: clip.period_ms, ...o });
  return b.finish();
};

describe('the four Sovereign Living-Light Weapons', () => {
  it('is exactly the arsenal, every weapon a valid WeaponSpec on one 3D socket', () => {
    expect(Object.keys(WEAPONS).sort()).toEqual([...WEAPON_IDS].sort());
    expect([...WEAPON_IDS]).toEqual(['moon_greatsword', 'war_javelin', 'twin_blades', 'halo_ball_chain']);
    for (const id of WEAPON_IDS) {
      const specs = WEAPONS[id]();
      expect(specs).toHaveLength(id === 'twin_blades' ? 2 : 1);
      for (const w of specs) {
        expect(validate(WeaponSpec, w), w.id).toEqual([]);
        // One socket on one bone of the humanoid; no per-direction data anywhere in the spec.
        expect(preset.skeleton.bones.some((b) => b.name === w.socket.bone), w.id).toBe(true);
        expect(w.emission.length, w.id).toBeGreaterThan(0);
        for (const e of w.emission) expect(ramps.ramps[e.material].emissive, `${w.id}/${e.id}`).toBe(true);
        expect(w.shafts.length, w.id).toBeGreaterThan(0);
        for (const c of w.crystals) expect(ramps.ramps[c.material].emissive, `${w.id}/${c.id}`).toBe(true);
      }
    }
  });

  it('greatsword and javelin sit in the right hand; the twin blades are Moon-Silver right, Heaven-Gold left, never mirrored', () => {
    expect(WEAPONS.moon_greatsword()[0].socket.bone).toBe('RightHand');
    expect(WEAPONS.war_javelin()[0].socket.bone).toBe('RightHand');
    const [moon, gold] = WEAPONS.twin_blades();
    expect(moon.socket.bone).toBe('RightHand');
    expect(gold.socket.bone).toBe('LeftHand');
    expect(ramps.ramps[moon.crystals[0].material].name).toBe('moon_silver');
    expect(ramps.ramps[gold.crystals[0].material].name).toBe('heaven_gold');
    expect(moon.occlusion_group).not.toBe(gold.occlusion_group);
    expect(WEAPONS.halo_ball_chain()[0].socket.bone).toBe('UpperChest');
  });

  it('the javelin shaft, the sword grip and guard, and the halo chain are StrokeSpec shafts', () => {
    expect(WEAPONS.war_javelin()[0].shafts.map((s) => s.id)).toEqual(['shaft']);
    expect(WEAPONS.moon_greatsword()[0].shafts.map((s) => s.id)).toEqual(['grip', 'guard']);
    const chain = WEAPONS.halo_ball_chain()[0].shafts[0];
    expect(chain.id).toBe('chain');
    expect(chain.dotted).toEqual({ on_px: 1, off_px: 1 });
  });

  it('follows the hand: the tip anchor is the weapon tip through the socket, and the blade points where the clip aims it', () => {
    const clip = gameplayClip('idle_armed', { preset, weapon: 'moon_greatsword' });
    const w = WEAPONS.moon_greatsword();
    const track = poseTrack(preset, clip);
    const sc = scene(clip, 0, { weapons: w });
    expect(validateFrameScene(sc)).toEqual([]);
    const i = Array.from(sc.anchorId).indexOf(ANCHOR.weapon_tip);
    expect(i).toBeGreaterThanOrEqual(0);
    const xf = weaponXf(w[0], track, 0);
    const tip = toWorld(xf, w[0].tip);
    for (let c = 0; c < 3; c++) expect(sc.anchorData[i * 6 + c]).toBeCloseTo(tip[c], 9);
    // Shoulderblade Rest: the blade slants diagonally down and behind the upper back from the raised right shoulder grip.
    expect(tip[1]).toBeLessThan(xf.pos[1] - 0.5);
    expect(tip[2]).toBeLessThan(xf.pos[2] - 0.5);
    expect(Math.hypot(tip[0] - xf.pos[0], tip[1] - xf.pos[1], tip[2] - xf.pos[2])).toBeCloseTo(1.22, 6);
  });

  it('scales with the wielder', () => {
    const small = WEAPONS.moon_greatsword({ scale: 0.6 })[0];
    expect(small.tip[1]).toBeCloseTo(1.22 * 0.6, 9);
    expect(validate(WeaponSpec, small)).toEqual([]);
  });
});

describe('3D Halo Ball & Chain', () => {
  const halo = WEAPONS.halo_ball_chain();
  const h = halo[0].halo!;
  const mpt = preset.metres_per_texel;

  it('orbits once and precesses its tilt azimuth exactly one turn per loop, and closes', () => {
    expect(h.turns_per_loop).toBe(1);
    expect(h.precession_turns_per_loop).toBe(1);
    const a = haloOffset(h, 0), b = haloOffset(h, 1);
    for (let c = 0; c < 3; c++) expect(b[c]).toBeCloseTo(a[c], 12);
    // The ball always sits on the sphere of the chain length.
    for (let i = 0; i < 16; i++) {
      const p = haloOffset(h, i / 16);
      expect(Math.hypot(p[0], p[1], p[2])).toBeCloseTo(h.radius_m, 12);
    }
    // Height above the pivot goes through exactly one cycle per loop (one tilt-azimuth turn).
    const y = Array.from({ length: 64 }, (_, i) => haloOffset(h, i / 64)[1]);
    let crossings = 0;
    for (let i = 0; i < 64; i++) if (y[i] <= 0 && y[(i + 1) % 64] > 0) crossings++;
    expect(crossings).toBe(1);
    expect(Math.max(...y)).toBeCloseTo(h.radius_m * Math.sin((h.tilt_deg * Math.PI) / 180), 3);
  });

  it('never collapses to an edge-on line in any of the 8 cameras; NEGATIVE: without precession it does', () => {
    expect(haloPathThickness(h)).toBeGreaterThan(mpt);
    expect(haloPathThickness(h, 0)).toBeLessThan(mpt * 0.05);
  });

  it.each(['sword_manifest', 'idle_armed', 'walk_armed', 'run_armed', 'crystal_slash'] as GameplayState[])('clears the head by the gate margin through %s', (state) => {
    const clip = gameplayClip(state, { preset, weapon: 'halo_ball_chain' });
    const c = haloHeadClearance(preset, halo[0], poseTrack(preset, clip));
    expect(c.required_m).toBe(h.head_clearance_m);
    expect(c.ball_gap_m).toBeGreaterThanOrEqual(h.head_clearance_m);
    expect(c.chain_gap_m).toBeGreaterThanOrEqual(h.head_clearance_m);
    expect(c.pass).toBe(true);
  });

  it('NEGATIVE: a halo dropped to brow height fails the head-clearance gate', () => {
    const low = structuredClone(halo[0]);
    low.halo!.center_offset = [0, low.halo!.center_offset[1] - 0.2, 0];
    low.halo!.radius_m = 0.1;
    const clip = gameplayClip('idle_armed', { preset, weapon: 'halo_ball_chain' });
    const c = haloHeadClearance(preset, low, poseTrack(preset, clip));
    expect(c.pass).toBe(false);
    expect(Math.min(c.ball_gap_m, c.chain_gap_m)).toBeLessThan(low.halo!.head_clearance_m);
  });

  it('draws the chain as a dotted emissive stroke from the pivot to the ball, and marks the halo centre', () => {
    const clip = gameplayClip('idle_armed', { preset, weapon: 'halo_ball_chain' });
    const sc = scene(clip, 1, { weapons: halo });
    const dotted: number[] = [];
    for (let i = 0; i < sc.strokeFlags.length; i++) if (sc.strokeFlags[i] & STROKE_FLAG.dotted) dotted.push(i);
    expect(dotted).toHaveLength(1);
    const i = dotted[0];
    expect(sc.strokeFlags[i] & STROKE_FLAG.emissive).toBeTruthy();
    expect([sc.strokeDash[i * 2], sc.strokeDash[i * 2 + 1]]).toEqual([1, 1]);
    const len = Math.hypot(sc.strokeEnds[i * 6 + 3] - sc.strokeEnds[i * 6], sc.strokeEnds[i * 6 + 4] - sc.strokeEnds[i * 6 + 1], sc.strokeEnds[i * 6 + 5] - sc.strokeEnds[i * 6 + 2]);
    expect(len).toBeCloseTo(h.radius_m - h.ball_radius_m, 9);
    expect(Array.from(sc.anchorId)).toContain(ANCHOR.halo_center);
    // Ball glow and the lit chain.
    expect(sc.emissionKind.length).toBe(2);
  });

  it('leans the torso 3..8 degrees away from the lagging ball on a cone, with pelvis and foot-IK compensation', () => {
    for (const state of ['idle_armed', 'walk_armed', 'run_armed'] as GameplayState[]) {
      const leaned = gameplayClip(state, { preset, weapon: 'halo_ball_chain' });
      const plain = gameplayClip(state, { preset, weapon: 'halo_ball_chain', counterLean: false });
      const az: number[] = [];
      let slid = 0;
      leaned.keys.forEach((_, k) => {
        const p = poserFromKey(preset, leaned, k);
        const q = poserFromKey(preset, plain, k);
        const lean = torsoLeanDeg(p, q);
        expect(lean, `${state} key ${k}`).toBeGreaterThanOrEqual(3 - 1e-6);
        expect(lean, `${state} key ${k}`).toBeLessThanOrEqual(8 + 1e-6);
        // Foot IK: both ankles stay exactly where the un-leaned clip planted them.
        for (const side of ['Left', 'Right']) {
          const a = p.wpos(`${side}Foot`), b = q.wpos(`${side}Foot`);
          expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), `${state} key ${k} ${side} ankle`).toBeLessThan(0.004);
        }
        // Pelvis: slides against the lean by whole texels and tilts the other way.
        const rp = leaned.keys[k].root_texels, rq = plain.keys[k].root_texels;
        slid += Math.abs(rp[0] - rq[0]) + Math.abs(rp[2] - rq[2]);
        const hl = haloLean(h, k / leaned.keys.length, leaned.period_ms);
        expect((p.wpos('Hips')[0] - q.wpos('Hips')[0]) * hl.dir[0] + (p.wpos('Hips')[2] - q.wpos('Hips')[2]) * hl.dir[2]).toBeLessThanOrEqual(1e-9);
        az.push(Math.atan2(hl.dir[0], hl.dir[2]));
      });
      expect(slid, state).toBeGreaterThan(0);
      // Conical: the lean direction goes round with the ball (2 turns of azimuth per loop).
      let turned = 0;
      for (let k = 0; k < az.length; k++) {
        let d = az[(k + 1) % az.length] - az[k];
        while (d <= -Math.PI) d += TAU;
        while (d > Math.PI) d -= TAU;
        turned += Math.abs(d);
      }
      expect(turned / TAU, state).toBeGreaterThan(0.9);
    }
  });

  it('is damped: the lean lags the ball, grows with the orbit speed and saturates inside 3..8', () => {
    const slow = dampedResponse(1, 14, 0.7);
    const fast = dampedResponse(40, 14, 0.7);
    expect(slow.gain).toBeGreaterThan(0.95);
    expect(slow.lag).toBeGreaterThan(0);
    expect(fast.gain).toBeLessThan(slow.gain);
    expect(fast.lag).toBeGreaterThan(slow.lag);
    // A lazy whirl hardly pulls: the floor of the range. A fast one settles below the ceiling.
    expect(haloLean(h, 0.2, 100000).angle_deg).toBe(3);
    const periods = [100000, 1500, 800, 440, 200, 60];
    const angles = periods.map((T) => haloLean(h, 0.37, T).angle_deg);
    for (let i = 1; i < angles.length; i++) expect(angles[i]).toBeGreaterThanOrEqual(angles[i - 1]);
    for (const a of angles) {
      expect(a).toBeGreaterThanOrEqual(3);
      expect(a).toBeLessThanOrEqual(8);
    }
    expect(angles[angles.length - 1]).toBeCloseTo(8 * HALO_LEAN_SATURATION, 1);
    // The gameplay clips land in the working part of the range, not on a clamp.
    for (const T of [364, 432, 667, 762, 842]) {
      const a = haloLean(h, 0.1, T).angle_deg;
      expect(a).toBeGreaterThan(4);
      expect(a).toBeLessThan(7);
    }
  });

  it('NEGATIVE: an undamped torso at resonance would whip past the range; only the clamp holds it', () => {
    // Orbit azimuth speed equal to the torso's natural frequency (2 azimuth turns per loop).
    const T = (TAU * 2 * 1000) / 14;
    const damped = haloLean(h, 0.2, T, { wn: 14, zeta: 0.7 });
    const loose = haloLean(h, 0.2, T, { wn: 14, zeta: 0.05 });
    expect(dampedResponse(14, 14, 0.05).gain).toBeGreaterThan(9);
    expect(8 * HALO_LEAN_SATURATION * dampedResponse(14, 14, 0.05).gain).toBeGreaterThan(8);
    expect(loose.angle_deg).toBe(8);
    expect(damped.angle_deg).toBeLessThan(5);
    expect(damped.angle_deg).toBeGreaterThan(4);
  });
});

describe('halo reach: the manifest pays the chain out, the slash lashes it wide', () => {
  const halo = WEAPONS.halo_ball_chain();
  const h = halo[0].halo!;
  const reachAt = (track: ReturnType<typeof poseTrack>, scales: number[]) => (tick: number): number => {
    const kt = track.key_ticks;
    for (let k = 0; k + 1 < kt.length; k++) {
      if (tick >= kt[k] && tick <= kt[k + 1]) return scales[k] + ((scales[k + 1] - scales[k]) * (tick - kt[k])) / (kt[k + 1] - kt[k]);
    }
    return scales[scales.length - 1];
  };

  it('lashes out to its widest on the hit key and stays inside the reach limit', () => {
    const clip = gameplayClip('crystal_slash', { preset, weapon: 'halo_ball_chain' });
    const reach = clipWeaponScale('crystal_slash', 'halo_ball_chain')!;
    expect(reach).toHaveLength(clip.keys.length);
    const hit = clip.keys.findIndex((k) => k.flags.hit);
    expect(reach[hit]).toBe(Math.max(...reach));
    expect(reach[hit]).toBeGreaterThan(2);
    expect(Math.max(...reach)).toBeLessThanOrEqual(HALO_REACH_MAX);
    clip.keys.forEach((k, i) => {
      if (k.flags.smear) expect(reach[i], `smear key ${i}`).toBeGreaterThan(1.5);
    });
    // Other weapons are not rescaled by the slash, and other halo states keep the spec orbit.
    expect(clipWeaponScale('crystal_slash', 'moon_greatsword')).toBeUndefined();
    expect(clipWeaponScale('walk_armed', 'halo_ball_chain')).toBeUndefined();
  });

  it('keeps the head clearance through the lash and the manifest; NEGATIVE: a lash at brow height does not', () => {
    for (const state of ['crystal_slash', 'sword_manifest'] as GameplayState[]) {
      const clip = gameplayClip(state, { preset, weapon: 'halo_ball_chain' });
      const track = poseTrack(preset, clip);
      const c = haloHeadClearance(preset, halo[0], track, reachAt(track, clipWeaponScale(state, 'halo_ball_chain')!));
      expect(c.pass, state).toBe(true);
    }
    const clip = gameplayClip('crystal_slash', { preset, weapon: 'halo_ball_chain' });
    const track = poseTrack(preset, clip);
    const low = structuredClone(halo[0]);
    low.halo!.center_offset = [0, low.halo!.center_offset[1] - 0.22, 0];
    expect(haloHeadClearance(preset, low, track, reachAt(track, clipWeaponScale('crystal_slash', 'halo_ball_chain')!)).pass).toBe(false);
  });

  it('moves the ball out along the same orbit direction and swells it a little', () => {
    const clip = gameplayClip('crystal_slash', { preset, weapon: 'halo_ball_chain' });
    const track = poseTrack(preset, clip);
    const a = haloBallWorld(halo[0], track, 0, 0.3, 1);
    const b = haloBallWorld(halo[0], track, 0, 0.3, 2.5);
    for (let c = 0; c < 3; c++) expect(b.ball[c] - b.centre[c]).toBeCloseTo(2.5 * (a.ball[c] - a.centre[c]), 9);
    expect(haloBallRadius(h, 1)).toBe(h.ball_radius_m);
    expect(haloBallRadius(h, 2.6)).toBeGreaterThan(h.ball_radius_m);
    expect(haloBallRadius(h, 2.6)).toBeLessThanOrEqual(1.4 * h.ball_radius_m + 1e-12);
    expect(haloBallRadius(h, 0)).toBeCloseTo(0.6 * h.ball_radius_m, 12);
    // Beyond the limit the reach is clamped.
    const far = haloBallWorld(halo[0], track, 0, 0.3, 99);
    expect(Math.hypot(far.ball[0] - far.centre[0], far.ball[1] - far.centre[1], far.ball[2] - far.centre[2])).toBeCloseTo(HALO_REACH_MAX * h.radius_m, 9);
  });

  it('the manifest shows a bare ball of light first and the chain only once it has paid out', () => {
    const clip = gameplayClip('sword_manifest', { preset, weapon: 'halo_ball_chain' });
    const scales = clipWeaponScale('sword_manifest', 'halo_ball_chain')!;
    const dotted = (k: number): number => {
      const sc = scene(clip, k, { weapons: halo, weaponScale: scales[k] });
      let n = 0;
      for (let i = 0; i < sc.strokeFlags.length; i++) if (sc.strokeFlags[i] & STROKE_FLAG.dotted) n++;
      expect(sc.emissionKind.length, `key ${k}`).toBe(2);
      return n;
    };
    expect(dotted(0)).toBe(0);
    expect(dotted(clip.keys.length - 1)).toBe(1);
  });

  it('trails a K=8 crescent along the orbit on the smear keys, ending on the ball', () => {
    const clip = gameplayClip('crystal_slash', { preset, weapon: 'halo_ball_chain' });
    const scales = clipWeaponScale('crystal_slash', 'halo_ball_chain')!;
    const track = poseTrack(preset, clip);
    const hit = clip.keys.findIndex((k) => k.flags.hit);
    const xfs = smearSubframes(preset, clip, halo, hit, undefined, scales);
    expect(xfs[0]).toHaveLength(8);
    const phase = clip.keys[hit].t_ms / clip.period_ms;
    const { ball } = haloBallWorld(halo[0], track, track.key_ticks[hit], phase, scales[hit]);
    const end = toWorld(xfs[0][7], [0, h.radius_m, 0]);
    for (let c = 0; c < 3; c++) expect(end[c]).toBeCloseTo(ball[c], 6);
    // The trail sweeps a real arc: the ball moves between sub-frames and the reach grows into the hit.
    const pts = xfs[0].map((x) => toWorld(x, [0, h.radius_m, 0]));
    let path = 0;
    for (let j = 1; j < 8; j++) path += Math.hypot(pts[j][0] - pts[j - 1][0], pts[j][1] - pts[j - 1][1], pts[j][2] - pts[j - 1][2]);
    expect(path).toBeGreaterThan(0.5);
    const plain = scene(clip, hit, { weapons: halo, weaponScale: scales[hit] });
    const smeared = scene(clip, hit, { weapons: halo, weaponScale: scales[hit], smears: xfs, hit: true });
    expect(smeared.triPartId.length - plain.triPartId.length).toBe(2 * 7 * 2);
    expect(validateFrameScene(smeared)).toEqual([]);
    // The hitbox reaches the lashed-out ball.
    const i = Array.from(smeared.anchorId).indexOf(ANCHOR.hitbox);
    expect(i).toBeGreaterThanOrEqual(0);
    const lo = [smeared.anchorData[i * 6], smeared.anchorData[i * 6 + 1], smeared.anchorData[i * 6 + 2]];
    const hi = [smeared.anchorData[i * 6 + 3], smeared.anchorData[i * 6 + 4], smeared.anchorData[i * 6 + 5]];
    for (let c = 0; c < 3; c++) {
      expect(ball[c]).toBeGreaterThanOrEqual(lo[c] - 1e-9);
      expect(ball[c]).toBeLessThanOrEqual(hi[c] + 1e-9);
    }
  });
});

describe('carried weapons read from all 8 directions', () => {
  const projected = (a: number[], b: number[], dir: number): number => {
    const cam = standardCamera(96);
    const basis = cameraBasis(cam, dir);
    const p = projectPoint(cam, basis, a as [number, number, number], [0, 0, 0]);
    const q = projectPoint(cam, basis, b as [number, number, number], [0, 0, 0]);
    return Math.hypot(q[0] - p[0], q[1] - p[1]);
  };

  it.each(['moon_greatsword', 'war_javelin', 'twin_blades'] as const)('%s is never seen end-on at rest or walking', (id) => {
    for (const state of ['idle_armed', 'walk_armed'] as GameplayState[]) {
      const clip = gameplayClip(state, { preset, weapon: id });
      const track = poseTrack(preset, clip);
      for (const w of WEAPONS[id]()) {
        const full = Math.hypot(w.tip[0], w.tip[1], w.tip[2]) / preset.metres_per_texel;
        for (const tick of track.key_ticks) {
          const xf = weaponXf(w, track, tick);
          const tip = toWorld(xf, w.tip);
          for (let d = 0; d < 8; d++) expect(projected(xf.pos, tip, d), `${w.id} ${state} dir ${d}`).toBeGreaterThan(0.4 * full);
        }
      }
    }
  });

  it('NEGATIVE: a blade levelled along a camera axis collapses to a point in that camera', () => {
    // Straight ahead (+Z) is the s/n camera axis: the old greatsword and javelin carries.
    expect(projected([0, 1, 0], [0, 1, 1.22], 0)).toBeLessThan(0.5 * (1.22 / preset.metres_per_texel) * 0.4);
    expect(projected([0, 1, 0], [0, 1, 1.22], 2)).toBeCloseTo(1.22 / preset.metres_per_texel, 6);
  });
});

describe('K=8 sub-frame 3D crescent smears', () => {
  const clip = gameplayClip('crystal_slash', { preset, weapon: 'moon_greatsword' });
  const w = WEAPONS.moon_greatsword();
  const track = poseTrack(preset, clip);
  const hit = clip.keys.findIndex((k) => k.flags.hit);
  const area = (sc: FrameScene, dir: number): number => {
    const cam = standardCamera(160);
    const basis = cameraBasis(cam, dir);
    let a = 0;
    for (let t = 0; t < sc.triPartId.length; t++) {
      if (sc.triPartId[t] !== PART.smear) continue;
      const p = [0, 1, 2].map((c) => projectPoint(cam, basis, [sc.positions[sc.indices[t * 3 + c] * 3], sc.positions[sc.indices[t * 3 + c] * 3 + 1], sc.positions[sc.indices[t * 3 + c] * 3 + 2]], [0, 0, 0]));
      a += Math.abs((p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1])) / 2;
    }
    return a;
  };

  it('samples 8 sub-frames of the spline ending exactly on the key', () => {
    expect(SMEAR_SUBFRAMES).toBe(8);
    expect(w[0].smear!.subframes).toBe(8);
    const xfs = smearSubframes(preset, clip, w, hit);
    expect(xfs).toHaveLength(1);
    expect(xfs[0]).toHaveLength(8);
    const at = weaponXf(w[0], track, track.key_ticks[hit]);
    for (let c = 0; c < 3; c++) expect(xfs[0][7].pos[c]).toBeCloseTo(at.pos[c], 9);
    // The sub-frames are distinct positions along the swing, in order.
    const tips = xfs[0].map((x) => toWorld(x, w[0].tip));
    let path = 0;
    for (let j = 1; j < 8; j++) {
      const step = Math.hypot(tips[j][0] - tips[j - 1][0], tips[j][1] - tips[j - 1][1], tips[j][2] - tips[j - 1][2]);
      expect(step).toBeGreaterThan(0.01);
      path += step;
    }
    expect(path).toBeGreaterThan(0.8);
  });

  it('adds a crescent ribbon, its arc-bias fin, a stroke twin and light only on smear keys', () => {
    const plain = scene(clip, hit, { weapons: w });
    const smeared = scene(clip, hit, { weapons: w, smears: smearSubframes(preset, clip, w, hit) });
    // Two 7-span strips of two triangles each.
    expect(smeared.triPartId.length - plain.triPartId.length).toBe(2 * 7 * 2);
    expect(smeared.strokeFlags.length - plain.strokeFlags.length).toBe(7);
    expect(smeared.emissionKind.length - plain.emissionKind.length).toBe(3);
    expect(area(plain, 0)).toBe(0);
    expect(validateFrameScene(smeared)).toEqual([]);
  });

  it('shows a crescent from all 8 directions; NEGATIVE: without the arc bias a swing toward the camera collapses to a line', () => {
    const smears = smearSubframes(preset, clip, w, hit);
    const full = scene(clip, hit, { weapons: w, smears });
    const flat = structuredClone(w);
    flat[0].smear!.arc_bias_px = 0;
    const thin = scene(clip, hit, { weapons: flat, smears });
    const areas = Array.from({ length: 8 }, (_, d) => area(full, d));
    const bare = Array.from({ length: 8 }, (_, d) => area(thin, d));
    for (let d = 0; d < 8; d++) expect(areas[d], `direction ${d}`).toBeGreaterThan(20);
    // The slash plane contains the s/n camera axis: with no arc bias the ribbon is seen edge-on there.
    const worst = Math.min(...bare);
    expect(worst).toBeLessThan(0.35 * Math.min(...areas));
  });

  it('marks the hitbox over the swept blade on the hit key', () => {
    const smears = smearSubframes(preset, clip, w, hit);
    const sc = scene(clip, hit, { weapons: w, smears, hit: true });
    expect(Array.from(sc.anchorId)).toContain(ANCHOR.hitbox);
    expect(Array.from(scene(clip, 0, { weapons: w }).anchorId)).not.toContain(ANCHOR.hitbox);
  });
});
