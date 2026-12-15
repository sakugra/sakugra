import { describe, expect, it } from 'vitest';
import { MotionClip, validate, type RigPreset } from '@sakugra/contracts';
import { CAST_PRESETS, GAMEPLAY_STATES, STATE_SPECS, clipWeaponScale, frameMs, gameplayClip, poserFromKey, stateCell, type GameplayState } from '../src/index.ts';

const preset = CAST_PRESETS.hero_vagabond();
const clips = Object.fromEntries(GAMEPLAY_STATES.map((s) => [s, gameplayClip(s, { preset })])) as Record<GameplayState, MotionClip>;

/** Sakugra v2 state table: columns, fps, loop, armed. */
const TABLE: Record<GameplayState, [number, number, boolean, boolean]> = {
  prone_wake: [6, 8.5, false, false],
  idle_unarmed: [4, 5.5, true, false],
  hobble: [8, 8.5, true, false],
  crouch_idle: [4, 5.0, true, false],
  crouch_creep: [8, 8.0, true, false],
  walk_unarmed: [8, 10.0, true, false],
  sword_manifest: [8, 9.5, false, true],
  idle_armed: [4, 6.0, true, true],
  walk_armed: [8, 10.5, true, true],
  run_armed: [8, 18.5, true, true],
  crystal_slash: [8, 22.0, false, true],
};

describe('the 11 gameplay clips', () => {
  it('covers exactly the Sakugra state table', () => {
    expect([...GAMEPLAY_STATES].sort()).toEqual(Object.keys(TABLE).sort());
    for (const s of GAMEPLAY_STATES) {
      const [columns, fps, loop, armed] = TABLE[s];
      expect(STATE_SPECS[s], s).toMatchObject({ columns, fps, loop, armed });
    }
  });

  it.each(GAMEPLAY_STATES)('%s is a valid MotionClip with the table columns, fps and loop flag on the 5 ms tick', (s) => {
    const c = clips[s];
    const [columns, fps, loop] = TABLE[s];
    expect(validate(MotionClip, c)).toEqual([]);
    expect(c.id).toBe(s);
    expect(c.keys).toHaveLength(columns);
    expect(c.fps).toBe(fps);
    expect(c.periodic).toBe(loop);
    expect(c.period_ms).toBe(frameMs(fps) * columns);
    c.keys.forEach((k, i) => {
      expect(k.t_ms).toBe(i * frameMs(fps));
      expect(k.t_ms % 5).toBe(0);
      for (const v of k.root_texels) expect(Number.isInteger(v)).toBe(true);
    });
    // Every key drives every non-root bone.
    expect(c.bones).toHaveLength(preset.skeleton.bones.length - 1);
  });

  it('bakes locomotion on 96x96 and the overhead and wide attacks on 160x160', () => {
    for (const s of GAMEPLAY_STATES) {
      const wide = s === 'sword_manifest' || s === 'crystal_slash';
      expect(clips[s].cell, s).toEqual(wide ? [160, 160] : [96, 96]);
      expect(stateCell(preset, s)).toEqual(clips[s].cell);
    }
    const child = CAST_PRESETS.hero_child();
    expect(gameplayClip('walk_unarmed', { preset: child }).cell).toEqual([64, 64]);
  });

  it('snaps frame times to the base tick', () => {
    expect([8.5, 5.5, 5, 8, 10, 9.5, 6, 10.5, 18.5, 22].map(frameMs)).toEqual([120, 180, 200, 125, 100, 105, 165, 95, 55, 45]);
  });

  it('flags smear and hit only on the slash: three smear keys, the hit on one of them', () => {
    for (const s of GAMEPLAY_STATES) {
      const smear = clips[s].keys.filter((k) => k.flags.smear).length;
      const hit = clips[s].keys.filter((k) => k.flags.hit).length;
      if (s === 'crystal_slash') {
        expect(smear).toBe(3);
        expect(hit).toBe(1);
        expect(clips[s].keys.find((k) => k.flags.hit)!.flags.smear).toBe(true);
        // Anticipation first: no smear before the coil is done.
        expect(clips[s].keys.slice(0, 3).some((k) => k.flags.smear)).toBe(false);
      } else {
        expect(smear, s).toBe(0);
        expect(hit, s).toBe(0);
      }
    }
  });

  it('grows the weapon only in the manifest clip', () => {
    const g = clipWeaponScale('sword_manifest')!;
    expect(g).toHaveLength(8);
    expect(g[0]).toBeGreaterThan(0);
    expect(g[0]).toBeLessThan(0.15);
    for (let i = 1; i < g.length; i++) expect(g[i]).toBeGreaterThanOrEqual(g[i - 1]);
    expect(g[g.length - 1]).toBe(1);
    expect(clipWeaponScale('crystal_slash')).toBeUndefined();
  });
});

describe('foot contacts', () => {
  const ballY = (p: RigPreset, c: MotionClip, k: number, side: 'Left' | 'Right'): number => poserFromKey(p, c, k).wpos(`${side}Toes`)[1];
  const restBall = poserFromKey(preset, clips.idle_unarmed, 0).wpos('LeftToes')[1];
  const restAnkle = poserFromKey(preset, clips.idle_unarmed, 0).wpos('LeftFoot')[1];
  /** Height of the lower of heel and ball above where each rests on the ground. */
  const clearance = (p: RigPreset, c: MotionClip, k: number, side: 'Left' | 'Right'): number => {
    const q = poserFromKey(p, c, k);
    return Math.min(q.wpos(`${side}Toes`)[1] - restBall, q.wpos(`${side}Foot`)[1] - restAnkle);
  };
  const gaits: GameplayState[] = ['hobble', 'crouch_creep', 'walk_unarmed', 'walk_armed', 'run_armed'];

  it.each(gaits)('%s: both feet take turns on the ground, and a planted foot is on the ground', (s) => {
    const c = clips[s];
    expect(c.keys.some((k) => k.flags.contact_l)).toBe(true);
    expect(c.keys.some((k) => k.flags.contact_r)).toBe(true);
    expect(c.keys.some((k) => !k.flags.contact_l)).toBe(true);
    expect(c.keys.some((k) => !k.flags.contact_r)).toBe(true);
    c.keys.forEach((k, i) => {
      // In contact: the heel or the ball is on the ground. In the air: both are off it at some key.
      if (k.flags.contact_l) expect(Math.abs(clearance(preset, c, i, 'Left')), `key ${i} left`).toBeLessThan(0.005);
      if (k.flags.contact_r) expect(Math.abs(clearance(preset, c, i, 'Right')), `key ${i} right`).toBeLessThan(0.005);
    });
    const air = (side: 'Left' | 'Right'): number => Math.max(...c.keys.map((k, i) => ((side === 'Left' ? k.flags.contact_l : k.flags.contact_r) ? 0 : clearance(preset, c, i, side))));
    expect(air('Left')).toBeGreaterThan(0.01);
    expect(air('Right')).toBeGreaterThan(0.01);
  });

  it.each(gaits)('%s: a planted foot slides back at the clip\'s nominal speed (no skating)', (s) => {
    const c = clips[s];
    const v = c.nominal_velocity[2];
    expect(v).toBeGreaterThan(0.2);
    const dt = c.period_ms / c.keys.length / 1000;
    let checked = 0;
    // The left leg is the sound one in every gait (the hobble's right leg drags on purpose).
    for (let i = 0; i + 1 < c.keys.length; i++) {
      if (!c.keys[i].flags.contact_l || !c.keys[i + 1].flags.contact_l) continue;
      const a = poserFromKey(preset, c, i).wpos('LeftToes');
      const b = poserFromKey(preset, c, i + 1).wpos('LeftToes');
      // Both keys with the ball of the foot down (not the toe-up heel strike).
      if (a[1] > restBall + 0.004 || b[1] > restBall + 0.004) continue;
      expect(Math.abs(a[2] - b[2] - v * dt), `keys ${i} -> ${i + 1}`).toBeLessThan(preset.metres_per_texel);
      checked++;
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('standing clips keep both feet planted and the ankles at rest height', () => {
    for (const s of ['idle_unarmed', 'idle_armed', 'crouch_idle', 'sword_manifest', 'crystal_slash'] as GameplayState[]) {
      const c = clips[s];
      for (let i = 0; i < c.keys.length; i++) {
        expect(c.keys[i].flags.contact_l && c.keys[i].flags.contact_r, `${s} key ${i}`).toBe(true);
        expect(ballY(preset, c, i, 'Left'), `${s} key ${i}`).toBeLessThan(restBall + 0.012);
        expect(ballY(preset, c, i, 'Left'), `${s} key ${i}`).toBeGreaterThan(restBall - 0.012);
      }
    }
  });

  it('couples the clavicles in the slash coil', () => {
    const c = clips.crystal_slash;
    const i = c.bones.indexOf('RightShoulder');
    const lifted = c.keys.some((k) => Math.abs(k.rot[i][3]) < 0.9999);
    expect(lifted).toBe(true);
  });
});
