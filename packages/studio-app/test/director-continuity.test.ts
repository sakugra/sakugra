import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { critiqueCutIntention } from '../src/director/intentionCritique.ts';
import { MIN_READABLE_INSERT_SEC, auditDirectorContinuity, type ContinuityShot } from '../src/director/restraintGuard.ts';

describe('director continuity & editing economy', () => {
  it('flags a face push-in where the neck/collar/torso silhouette vanishes but the head stays', () => {
    const shots: ContinuityShot[] = [
      { start: 0, end: 2, zoom: 1, headInFrame: true, torsoCoverage: 0.9 },
      { start: 2, end: 4, zoom: 2.4, headInFrame: true, torsoCoverage: 0.1 },
    ];
    const r = auditDirectorContinuity(shots);
    expect(r.flags.map((f) => [f.kind, f.shotIndex])).toEqual([['floating_head_push_in', 1]]);
    // A gradual push-in, a pull-out, or a cut that loses the head too are fine.
    expect(auditDirectorContinuity([shots[0], { ...shots[1], torsoCoverage: 0.6 }]).ok).toBe(true);
    expect(auditDirectorContinuity([shots[1], { ...shots[0], start: 4, end: 6 }]).ok).toBe(true);
    expect(auditDirectorContinuity([shots[0], { ...shots[1], headInFrame: false }]).ok).toBe(true);
  });

  it('flags VFX/particles over the head/face sockets', () => {
    const r = auditDirectorContinuity([{ start: 0, end: 2, faceVfxOcclusion: 0.4 }, { start: 2, end: 4, faceVfxOcclusion: 0.2 }]);
    expect(r.flags.map((f) => [f.kind, f.shotIndex])).toEqual([['vfx_face_occlusion', 0]]);
  });

  it('flags < 0.8s micro-inserts only in vertical short-form and reallocates them to the climax hold', () => {
    const shots: ContinuityShot[] = [
      { start: 0, end: 1.5 },
      { start: 1.5, end: 1.9 },
      { start: 1.9, end: 2.5 },
      { start: 2.5, end: 3.2, climaxHold: true },
      { start: 3.2, end: 5 },
    ];
    expect(MIN_READABLE_INSERT_SEC).toBe(0.8);
    expect(auditDirectorContinuity(shots).ok).toBe(true);
    const r = auditDirectorContinuity(shots, { verticalShortForm: true });
    expect(r.flags.filter((f) => f.kind === 'micro_insert_cut').map((f) => f.shotIndex)).toEqual([1, 2]);
    expect(r.climaxShotIndex).toBe(3);
    expect(r.reclaimableSec).toBeCloseTo(1.0, 9);
    expect(r.findings.at(-1)).toMatch(/climax vacuum-to-drop hold \(shot 3\)/);
  });

  it('feeds the cut intention critique and blocks an otherwise intentional cut', () => {
    const clean = critiqueCutIntention({ cartridgeId: 'any_hero' });
    expect(clean.continuity).toBeUndefined();
    const flagged = critiqueCutIntention({
      cartridgeId: 'any_hero',
      verticalShortForm: true,
      shots: [
        { start: 0, end: 1, zoom: 1, torsoCoverage: 1 },
        { start: 1, end: 1.3, zoom: 3, torsoCoverage: 0, faceVfxOcclusion: 0.5 },
        { start: 1.3, end: 4 },
      ],
    });
    expect(flagged.continuity?.flags.map((f) => f.kind).sort()).toEqual(['floating_head_push_in', 'micro_insert_cut', 'vfx_face_occlusion']);
    expect(flagged.score).toBe(clean.score - 30);
    expect(flagged.intentional).toBe(false);
    expect(flagged.findings.some((f) => f.includes('micro-insert'))).toBe(true);
  });

  it('carries no stale PORTALS UI tokens; zeus_bust survives only as the legacy subject alias', () => {
    for (const f of ['restraintGuard.ts', 'intentionCritique.ts']) {
      const src = readFileSync(new URL(`../src/director/${f}`, import.meta.url), 'utf8');
      expect(src).not.toMatch(/PORTALS|sakugra_compose_portal_scene/);
      expect(src.match(/zeus_bust/g)?.length ?? 0).toBeLessThanOrEqual(f === 'restraintGuard.ts' ? 1 : 0);
    }
  });
});
